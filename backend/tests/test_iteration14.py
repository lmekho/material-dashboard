"""Iteration 14 backend tests — private_request WS incoming_call fix.

Primary bug: POST /api/live/{model_id}/private_request created the call + agora channel
and marked the model busy, but never fired an incoming_call WS event to the model.
Result: user's Agora session sat alone in the priv-* channel → BLACK SCREEN.

Fix under test: private_request now:
  (a) creates the call in db.calls with kind='private'
  (b) marks model busy
  (c) charges the user
  (d) sends incoming_call WS event to the model with kind='private', call_id,
      channel, caller, rate_per_min

Regressions:
  - GET /api/model/incoming_calls returns the private call with valid agora creds
  - iter13: /live/{model_id}/heart, /model/live/message still work
  - iter12: /live/{model_id}/check + user_presence broadcast still work
  - standard call flow — POST /api/calls/start (kind='standard') still fires incoming_call
"""
import os
import time
import uuid
import json
import asyncio
import pytest
import requests
import websockets
from pymongo import MongoClient

if "REACT_APP_BACKEND_URL" not in os.environ:
    with open("/app/frontend/.env") as _f:
        for _line in _f:
            if _line.startswith("REACT_APP_BACKEND_URL="):
                os.environ["REACT_APP_BACKEND_URL"] = _line.split("=", 1)[1].strip()

BASE = os.environ["REACT_APP_BACKEND_URL"].rstrip("/")
API = f"{BASE}/api"
WS_URL = BASE.replace("https://", "wss://").replace("http://", "ws://") + "/api/ws"

_mongo = MongoClient("mongodb://localhost:27017")
_db = _mongo["test_database"]

USER = ("demo@gomeet.com", "Demo@123")
MODEL = ("isil@gomeet.com", "Model@123")
TIMEOUT = 20


def _post(path, payload, token=None):
    h = {"Content-Type": "application/json"}
    if token:
        h["Authorization"] = f"Bearer {token}"
    return requests.post(f"{API}{path}", json=payload, headers=h, timeout=TIMEOUT)


def _get(path, token=None):
    h = {}
    if token:
        h["Authorization"] = f"Bearer {token}"
    return requests.get(f"{API}{path}", headers=h, timeout=TIMEOUT)


def _login_user(email, pw):
    r = _post("/auth/login", {"email": email, "password": pw})
    assert r.status_code == 200, r.text
    return r.json()


def _login_model(email, pw):
    r = _post("/model/auth/login", {"email": email, "password": pw})
    assert r.status_code == 200, r.text
    return r.json()


@pytest.fixture(scope="session")
def demo():
    j = _login_user(*USER)
    # ensure enough coins for private (>=240)
    _db.users.update_one({"id": j["user"]["id"]}, {"$set": {"coins": 10000}})
    return j


@pytest.fixture(scope="session")
def model_isil():
    return _login_model(*MODEL)


def _reset_model_state(model_id, is_online=True, is_live=False):
    _db.models.update_one(
        {"id": model_id},
        {"$set": {"is_online": is_online, "is_busy": False, "is_live": is_live}},
    )
    # end any leftover live calls
    _db.calls.update_many(
        {"model_id": model_id, "status": "live"},
        {"$set": {"status": "ended", "ended_reason": "test-cleanup"}},
    )


async def _ws_reader(token, bag, stop):
    try:
        async with websockets.connect(f"{WS_URL}?token={token}", open_timeout=10) as ws:
            bag["connected"] = True
            while not stop.is_set():
                try:
                    msg = await asyncio.wait_for(ws.recv(), timeout=0.3)
                except asyncio.TimeoutError:
                    continue
                except websockets.ConnectionClosed as e:
                    bag["close_code"] = e.code
                    break
                try:
                    obj = json.loads(msg)
                except Exception:
                    continue
                bag.setdefault("events", []).append(obj)
    except Exception as e:
        bag["error"] = str(e)


async def _wait_connected(bags, timeout_s=3.0):
    for _ in range(int(timeout_s / 0.1)):
        if all(b.get("connected") for b in bags):
            return True
        await asyncio.sleep(0.1)
    return all(b.get("connected") for b in bags)


async def _stop(events, tasks):
    for e in events:
        e.set()
    for t in tasks:
        try:
            await asyncio.wait_for(t, timeout=2)
        except Exception:
            pass


# ==========================================================
# PRIMARY FIX — /live/{model_id}/private_request now fires WS incoming_call
# ==========================================================
class TestPrivateRequestIncomingCall:
    @pytest.mark.asyncio
    async def test_private_request_fires_incoming_call_ws(self, demo, model_isil):
        model_id = model_isil["model"]["id"]
        model_tok = model_isil["token"]
        user_id = demo["user"]["id"]
        _reset_model_state(model_id, is_online=True, is_live=False)
        _db.users.update_one({"id": user_id}, {"$set": {"coins": 10000}})

        # Connect both WSs BEFORE POST so model doesn't miss the event
        bag_m, bag_u = {}, {}
        sm, su = asyncio.Event(), asyncio.Event()
        tm = asyncio.create_task(_ws_reader(model_tok, bag_m, sm))
        tu = asyncio.create_task(_ws_reader(demo["token"], bag_u, su))
        assert await _wait_connected([bag_m, bag_u]), f"WS didn't connect m={bag_m} u={bag_u}"
        await asyncio.sleep(0.3)

        call_id = None
        try:
            t0 = time.time()
            r = _post(f"/live/{model_id}/private_request", {}, demo["token"])
            latency_ms = (time.time() - t0) * 1000
            assert r.status_code == 200, r.text
            call = r.json()
            call_id = call["id"]
            print(f"[perf] /live/{{id}}/private_request latency={latency_ms:.0f}ms")

            # response shape assertions (a) + (d): call created with kind='private'
            assert call.get("kind") == "private", call
            assert call.get("status") == "live", call
            assert call.get("channel", "").startswith("priv-"), call
            assert "_id" not in call
            price = call.get("rate_per_min")
            assert isinstance(price, int) and price >= 1
            # agora creds
            ag = call.get("agora") or {}
            assert ag.get("channel") == call["channel"]
            assert isinstance(ag.get("uid"), int)
            assert isinstance(ag.get("token"), str) and len(ag["token"]) > 0
            assert ag.get("app_id") is not None

            # (b) model is busy in DB
            m_doc = _db.models.find_one({"id": model_id})
            assert m_doc.get("is_busy") is True, m_doc

            # (c) user was charged
            u_doc = _db.users.find_one({"id": user_id})
            assert u_doc.get("coins") == 10000 - price, u_doc.get("coins")

            # (a) call persisted with kind='private'
            call_doc = _db.calls.find_one({"id": call_id})
            assert call_doc is not None
            assert call_doc.get("kind") == "private"
            assert call_doc.get("channel") == call["channel"]

            # (d) WS incoming_call event fired to model
            await asyncio.sleep(1.5)
            evs = [e for e in bag_m.get("events", []) if e.get("type") == "incoming_call"]
            assert evs, (
                "Model WS did not receive incoming_call — BLACK SCREEN BUG NOT FIXED. "
                f"events={bag_m.get('events')}"
            )
            ev = evs[-1]
            assert ev.get("kind") == "private", ev
            assert ev.get("call_id") == call_id, ev
            assert ev.get("channel") == call["channel"], ev
            assert ev.get("rate_per_min") == price, ev
            caller = ev.get("caller") or {}
            assert caller.get("id") == user_id, ev
            assert "display_name" in caller
            assert "avatar_url" in caller
        finally:
            await _stop([sm, su], [tm, tu])
            if call_id:
                try:
                    _post(f"/calls/{call_id}/end", {}, demo["token"])
                except Exception:
                    pass
            _reset_model_state(model_id)

    def test_private_request_returned_call_visible_in_model_incoming_calls(self, demo, model_isil):
        """Regression: model's /incoming_calls list should include the private call
        with valid agora creds so ModelCallRoom can join the priv-* channel."""
        model_id = model_isil["model"]["id"]
        _reset_model_state(model_id, is_online=True, is_live=False)
        _db.users.update_one({"id": demo["user"]["id"]}, {"$set": {"coins": 10000}})

        r = _post(f"/live/{model_id}/private_request", {}, demo["token"])
        assert r.status_code == 200, r.text
        call = r.json()
        call_id = call["id"]
        try:
            r2 = _get("/model/incoming_calls", model_isil["token"])
            assert r2.status_code == 200, r2.text
            incoming = r2.json()
            match = next((c for c in incoming if c.get("id") == call_id), None)
            assert match is not None, f"private call missing from incoming_calls. ids={[c.get('id') for c in incoming]}"
            assert match.get("kind") == "private", match
            assert match.get("channel", "").startswith("priv-"), match
            a = match.get("agora") or {}
            assert a.get("channel") == call["channel"], a
            assert isinstance(a.get("uid"), int) and a.get("uid") > 0
            assert isinstance(a.get("token"), str) and len(a["token"]) > 0
            assert a.get("app_id") is not None
            caller = match.get("caller") or {}
            assert caller.get("id") == demo["user"]["id"]
        finally:
            try:
                _post(f"/calls/{call_id}/end", {}, demo["token"])
            except Exception:
                pass
            _reset_model_state(model_id)

    def test_private_request_insufficient_coins_402(self, demo, model_isil):
        model_id = model_isil["model"]["id"]
        _reset_model_state(model_id, is_online=True)
        _db.users.update_one({"id": demo["user"]["id"]}, {"$set": {"coins": 5}})
        try:
            r = _post(f"/live/{model_id}/private_request", {}, demo["token"])
            assert r.status_code == 402, r.text
        finally:
            _db.users.update_one({"id": demo["user"]["id"]}, {"$set": {"coins": 10000}})
            _reset_model_state(model_id)

    def test_private_request_busy_returns_409(self, demo, model_isil):
        model_id = model_isil["model"]["id"]
        _reset_model_state(model_id, is_online=True)
        _db.users.update_one({"id": demo["user"]["id"]}, {"$set": {"coins": 10000}})
        _db.models.update_one({"id": model_id}, {"$set": {"is_busy": True}})
        try:
            r = _post(f"/live/{model_id}/private_request", {}, demo["token"])
            assert r.status_code == 409, r.text
        finally:
            _reset_model_state(model_id)

    def test_private_request_requires_auth(self, model_isil):
        r = _post(f"/live/{model_isil['model']['id']}/private_request", {})
        assert r.status_code == 401


# ==========================================================
# REGRESSION: standard call flow via /calls/start still fires incoming_call
# ==========================================================
class TestStandardCallStartRegression:
    @pytest.mark.asyncio
    async def test_standard_calls_start_fires_incoming_call(self, demo, model_isil):
        model_id = model_isil["model"]["id"]
        model_tok = model_isil["token"]
        _reset_model_state(model_id, is_online=True, is_live=False)
        _db.users.update_one({"id": demo["user"]["id"]}, {"$set": {"coins": 10000}})

        bag_m = {}
        sm = asyncio.Event()
        tm = asyncio.create_task(_ws_reader(model_tok, bag_m, sm))
        assert await _wait_connected([bag_m])
        await asyncio.sleep(0.3)

        call_id = None
        try:
            r = _post("/calls/start", {"model_id": model_id, "kind": "standard"}, demo["token"])
            assert r.status_code == 200, r.text
            call = r.json()
            call_id = call["id"]
            assert call.get("kind") == "standard"
            assert call.get("channel", "").startswith("gm-")

            await asyncio.sleep(1.5)
            evs = [e for e in bag_m.get("events", []) if e.get("type") == "incoming_call"]
            assert evs, f"standard call did not fire incoming_call. events={bag_m.get('events')}"
            ev = evs[-1]
            assert ev.get("kind") == "standard", ev
            assert ev.get("call_id") == call_id, ev
            assert ev.get("channel") == call["channel"], ev
        finally:
            await _stop([sm], [tm])
            if call_id:
                try:
                    _post(f"/calls/{call_id}/end", {}, demo["token"])
                except Exception:
                    pass
            _reset_model_state(model_id)


# ==========================================================
# REGRESSION: iter13 — /live/{id}/heart still WS-fans-out
# ==========================================================
class TestIter13HeartRegression:
    @pytest.mark.asyncio
    async def test_heart_still_fans_out_to_model(self, demo, model_isil):
        model_id = model_isil["model"]["id"]
        model_tok = model_isil["token"]
        # ensure model live
        _reset_model_state(model_id, is_online=True, is_live=False)
        st = _get("/model/live/state", model_tok).json()
        if not st.get("is_live"):
            _post("/model/live/toggle", {}, model_tok)

        _db.users.update_one({"id": demo["user"]["id"]}, {"$set": {"coins": 5000}})
        assert _post(f"/live/{model_id}/join", {}, demo["token"]).status_code == 200

        bag_m = {}
        sm = asyncio.Event()
        tm = asyncio.create_task(_ws_reader(model_tok, bag_m, sm))
        assert await _wait_connected([bag_m])
        await asyncio.sleep(0.3)

        try:
            r = _post(f"/live/{model_id}/heart", {}, demo["token"])
            assert r.status_code == 200, r.text
            assert r.json() == {"sent": True}
            await asyncio.sleep(1.2)
            hearts = [e for e in bag_m.get("events", []) if e.get("type") == "live_heart"]
            assert hearts, f"model missed live_heart. events={bag_m.get('events')}"
            assert hearts[-1].get("model_id") == model_id
        finally:
            await _stop([sm], [tm])
            # take model offline live
            st = _get("/model/live/state", model_tok).json()
            if st.get("is_live"):
                _post("/model/live/toggle", {}, model_tok)


# ==========================================================
# REGRESSION: iter13 — /model/live/message
# ==========================================================
class TestIter13HostMessageRegression:
    @pytest.mark.asyncio
    async def test_host_message_still_broadcasts(self, demo, model_isil):
        model_id = model_isil["model"]["id"]
        model_tok = model_isil["token"]
        _reset_model_state(model_id, is_online=True, is_live=False)
        st = _get("/model/live/state", model_tok).json()
        if not st.get("is_live"):
            _post("/model/live/toggle", {}, model_tok)

        assert _post(f"/live/{model_id}/join", {}, demo["token"]).status_code == 200

        bag_u = {}
        su = asyncio.Event()
        tu = asyncio.create_task(_ws_reader(demo["token"], bag_u, su))
        assert await _wait_connected([bag_u])
        await asyncio.sleep(0.3)

        try:
            text = f"iter14-host-{uuid.uuid4().hex[:6]}"
            r = _post("/model/live/message", {"text": text}, model_tok)
            assert r.status_code == 200, r.text
            await asyncio.sleep(1.5)
            found = [
                e for e in bag_u.get("events", [])
                if e.get("type") == "live_message" and e.get("text") == text
            ]
            assert found, f"viewer missed host message. events={bag_u.get('events')}"
            assert found[-1].get("is_host") is True
            assert found[-1].get("user_id") == model_id
        finally:
            await _stop([su], [tu])
            st = _get("/model/live/state", model_tok).json()
            if st.get("is_live"):
                _post("/model/live/toggle", {}, model_tok)


# ==========================================================
# REGRESSION: iter12 — /live/{id}/check baseline
# ==========================================================
class TestIter12LiveCheckRegression:
    def test_live_check_shape(self, demo, model_isil):
        model_id = model_isil["model"]["id"]
        _reset_model_state(model_id, is_online=True, is_live=False)
        r = _get(f"/live/{model_id}/check", demo["token"])
        assert r.status_code == 200, r.text
        body = r.json()
        assert set(body.keys()) >= {"allowed", "banned", "active"}, body
        assert body["active"] is False
