"""Iteration 13 backend tests — 3 production bug fixes.

New endpoints:
  - POST /api/live/{model_id}/heart (user)   → animation-only, WS fan-out (excludes sender)
  - POST /api/model/live/message   (model)   → host chat message, fan-out to model + viewers

Regressions:
  - POST /api/live/{model_id}/message still works for text/gifts
  - POST /api/calls/start (kind=private) still returns valid call + agora + fires incoming_call
  - GET  /api/model/incoming_calls returns the call with agora creds
  - GET  /api/live/{model_id}/check baseline shape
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
    return _login_user(*USER)


@pytest.fixture(scope="session")
def model_isil():
    return _login_model(*MODEL)


def _ensure_model_live(model_login):
    tok = model_login["token"]
    r = _get("/model/live/state", tok)
    if r.status_code == 200 and r.json().get("is_live"):
        return
    r = _post("/model/live/toggle", {}, tok)
    assert r.status_code == 200, r.text
    assert r.json().get("is_live") is True


def _ensure_model_offline(model_login):
    tok = model_login["token"]
    r = _get("/model/live/state", tok)
    if r.status_code == 200 and r.json().get("is_live"):
        _post("/model/live/toggle", {}, tok)


def _register_test_user(suffix):
    email = f"TEST_iter13_{suffix}_{int(time.time()*1000)}_{uuid.uuid4().hex[:4]}@example.com"
    r = _post("/auth/register", {"email": email, "password": "Pass@1234",
                                 "display_name": f"Iter13 {suffix}"})
    assert r.status_code == 200, r.text
    _db.users.update_one({"id": r.json()["user"]["id"]}, {"$inc": {"coins": 5000}})
    r2 = _post("/auth/login", {"email": email, "password": "Pass@1234"})
    assert r2.status_code == 200
    return r2.json()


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


# ==========================================================
# 1) NEW /live/{model_id}/heart
# ==========================================================
class TestLiveHeart:
    @pytest.mark.asyncio
    async def test_heart_fanout_excludes_sender(self, demo, model_isil):
        """Sender (user1) hits /heart → model WS + viewer2 WS receive live_heart,
        sender WS does NOT receive it."""
        model_id = model_isil["model"]["id"]
        model_tok = model_isil["token"]
        _ensure_model_live(model_isil)
        _db.users.update_one({"id": demo["user"]["id"]}, {"$set": {"coins": 5000}})

        u2 = _register_test_user("heart2")
        u1_tok, u1_id = demo["token"], demo["user"]["id"]
        u2_tok, u2_id = u2["token"], u2["user"]["id"]

        assert _post(f"/live/{model_id}/join", {}, u1_tok).status_code == 200
        assert _post(f"/live/{model_id}/join", {}, u2_tok).status_code == 200

        bag_u1, bag_u2, bag_m = {}, {}, {}
        s1, s2, sm = asyncio.Event(), asyncio.Event(), asyncio.Event()
        t1 = asyncio.create_task(_ws_reader(u1_tok, bag_u1, s1))
        t2 = asyncio.create_task(_ws_reader(u2_tok, bag_u2, s2))
        tm = asyncio.create_task(_ws_reader(model_tok, bag_m, sm))
        assert await _wait_connected([bag_u1, bag_u2, bag_m]), \
            f"WS didn't connect: u1={bag_u1} u2={bag_u2} m={bag_m}"

        # give a brief buffer, drain initial events
        await asyncio.sleep(0.5)
        # snapshot counts BEFORE calling heart, since presence/join events land here
        u1_before = len([e for e in bag_u1.get("events", []) if e.get("type") == "live_heart"])
        # Latency check inline
        t0 = time.time()
        r = _post(f"/live/{model_id}/heart", {}, u1_tok)
        latency_ms = (time.time() - t0) * 1000
        assert r.status_code == 200, r.text
        assert r.json() == {"sent": True}, r.json()
        print(f"[perf] /live/heart latency={latency_ms:.0f}ms")

        await asyncio.sleep(1.5)

        m_hearts = [e for e in bag_m.get("events", []) if e.get("type") == "live_heart"]
        u2_hearts = [e for e in bag_u2.get("events", []) if e.get("type") == "live_heart"]
        u1_hearts = [e for e in bag_u1.get("events", []) if e.get("type") == "live_heart"]

        assert m_hearts, f"model missed live_heart. events={bag_m.get('events')}"
        assert u2_hearts, f"viewer2 missed live_heart. events={bag_u2.get('events')}"
        # sender should not receive
        assert len(u1_hearts) == u1_before, \
            f"sender received echo of own heart. before={u1_before} after={len(u1_hearts)} events={bag_u1.get('events')}"

        # payload shape
        h = m_hearts[-1]
        assert h.get("model_id") == model_id
        assert h.get("user_id") == u1_id

        for s in (s1, s2, sm): s.set()
        for t in (t1, t2, tm):
            try: await asyncio.wait_for(t, timeout=2)
            except Exception: pass
        _db.users.delete_one({"id": u2_id})

    def test_heart_when_model_not_live_returns_sent_false(self, demo, model_isil):
        _ensure_model_offline(model_isil)
        r = _post(f"/live/{model_isil['model']['id']}/heart", {}, demo["token"])
        assert r.status_code == 200, r.text
        assert r.json() == {"sent": False}, r.json()

    def test_heart_requires_auth(self, model_isil):
        r = _post(f"/live/{model_isil['model']['id']}/heart", {})
        assert r.status_code == 401


# ==========================================================
# 2) NEW /model/live/message
# ==========================================================
class TestModelLiveMessage:
    @pytest.mark.asyncio
    async def test_host_message_fanout_with_is_host(self, demo, model_isil):
        model_id = model_isil["model"]["id"]
        model_tok = model_isil["token"]
        _ensure_model_live(model_isil)
        _db.users.update_one({"id": demo["user"]["id"]}, {"$set": {"coins": 5000}})

        # viewer joins
        assert _post(f"/live/{model_id}/join", {}, demo["token"]).status_code == 200

        bag_u, bag_m = {}, {}
        su, sm = asyncio.Event(), asyncio.Event()
        tu = asyncio.create_task(_ws_reader(demo["token"], bag_u, su))
        tm = asyncio.create_task(_ws_reader(model_tok, bag_m, sm))
        assert await _wait_connected([bag_u, bag_m]), f"u={bag_u} m={bag_m}"
        await asyncio.sleep(0.3)

        text = f"iter13-host-{uuid.uuid4().hex[:6]}"
        t0 = time.time()
        r = _post("/model/live/message", {"text": text}, model_tok)
        latency_ms = (time.time() - t0) * 1000
        assert r.status_code == 200, r.text
        assert r.json() == {"sent": True}, r.json()
        print(f"[perf] /model/live/message latency={latency_ms:.0f}ms")

        await asyncio.sleep(1.5)

        def _find(bag):
            for e in bag.get("events", []):
                if e.get("type") == "live_message" and e.get("text") == text:
                    return e
            return None

        e_m = _find(bag_m)
        e_u = _find(bag_u)
        assert e_m, f"model WS missing host message. events={bag_m.get('events')}"
        assert e_u, f"viewer WS missing host message. events={bag_u.get('events')}"
        for e in (e_m, e_u):
            assert e.get("is_host") is True, f"is_host not true: {e}"
            assert e.get("user_id") == model_id, f"user_id should be model id: {e}"
            assert e.get("model_id") == model_id

        for s in (su, sm): s.set()
        for t in (tu, tm):
            try: await asyncio.wait_for(t, timeout=2)
            except Exception: pass

    def test_host_empty_text_returns_400(self, model_isil):
        _ensure_model_live(model_isil)
        r = _post("/model/live/message", {"text": "   "}, model_isil["token"])
        assert r.status_code == 400, r.text
        r2 = _post("/model/live/message", {"text": ""}, model_isil["token"])
        assert r2.status_code == 400, r2.text

    def test_host_when_not_live_returns_400(self, model_isil):
        _ensure_model_offline(model_isil)
        r = _post("/model/live/message", {"text": "hi"}, model_isil["token"])
        assert r.status_code == 400, r.text

    def test_host_requires_model_auth(self, demo):
        # user token must NOT be accepted
        r = _post("/model/live/message", {"text": "hi"}, demo["token"])
        assert r.status_code in (401, 403), r.text


# ==========================================================
# 3) Regression: /live/{model_id}/message still works with user token
# ==========================================================
class TestLiveMessageRegression:
    @pytest.mark.asyncio
    async def test_user_live_message_still_fans_out(self, demo, model_isil):
        model_id = model_isil["model"]["id"]
        _ensure_model_live(model_isil)
        _db.users.update_one({"id": demo["user"]["id"]}, {"$set": {"coins": 5000}})
        assert _post(f"/live/{model_id}/join", {}, demo["token"]).status_code == 200

        u2 = _register_test_user("regmsg")
        assert _post(f"/live/{model_id}/join", {}, u2["token"]).status_code == 200

        bag_m, bag_u2 = {}, {}
        sm, s2 = asyncio.Event(), asyncio.Event()
        tm = asyncio.create_task(_ws_reader(model_isil["token"], bag_m, sm))
        t2 = asyncio.create_task(_ws_reader(u2["token"], bag_u2, s2))
        assert await _wait_connected([bag_m, bag_u2])
        await asyncio.sleep(0.3)

        text = f"iter13-user-live-{uuid.uuid4().hex[:6]}"
        r = _post(f"/live/{model_id}/message", {"text": text}, demo["token"])
        assert r.status_code == 200, r.text

        await asyncio.sleep(1.5)
        assert any(e.get("type") == "live_message" and e.get("text") == text for e in bag_m.get("events", [])), \
            f"model missed. events={bag_m.get('events')}"
        assert any(e.get("type") == "live_message" and e.get("text") == text for e in bag_u2.get("events", [])), \
            f"viewer2 missed. events={bag_u2.get('events')}"

        for s in (sm, s2): s.set()
        for t in (tm, t2):
            try: await asyncio.wait_for(t, timeout=2)
            except Exception: pass
        _db.users.delete_one({"id": u2["user"]["id"]})


# ==========================================================
# 4) Regression: private call — /calls/start + /model/incoming_calls
# ==========================================================
class TestPrivateCallContract:
    def test_private_call_start_and_incoming(self, demo, model_isil):
        """Model must be online + not busy + not live."""
        _ensure_model_offline(model_isil)
        model_id = model_isil["model"]["id"]
        # Force model online / not busy in db (mirrors iter tests upstream)
        _db.models.update_one({"id": model_id}, {"$set": {"is_online": True, "is_busy": False}})
        _db.users.update_one({"id": demo["user"]["id"]}, {"$set": {"coins": 20000}})

        r = _post("/calls/start", {"model_id": model_id, "kind": "private"}, demo["token"])
        assert r.status_code == 200, r.text
        call = r.json()
        try:
            assert call.get("id") and isinstance(call["id"], str)
            assert call.get("kind") == "private"
            assert call.get("status") == "live"
            assert call.get("channel", "").startswith("gm-")
            assert "_id" not in call
            agora = call.get("agora") or {}
            assert agora.get("channel") == call["channel"]
            assert isinstance(agora.get("uid"), int)
            assert "app_id" in agora and "token" in agora
            assert isinstance(agora["token"], str) and len(agora["token"]) > 0

            # calls collection has it
            doc = _db.calls.find_one({"id": call["id"]})
            assert doc is not None and doc.get("kind") == "private"

            # model sees it via /model/incoming_calls with agora creds
            r2 = _get("/model/incoming_calls", model_isil["token"])
            assert r2.status_code == 200, r2.text
            incoming = r2.json()
            match = next((c for c in incoming if c.get("id") == call["id"]), None)
            assert match, f"call not returned in incoming_calls. got={[c.get('id') for c in incoming]}"
            a2 = match.get("agora") or {}
            assert a2.get("channel") == call["channel"]
            assert isinstance(a2.get("uid"), int)
            assert isinstance(a2.get("token"), str) and len(a2["token"]) > 0
        finally:
            # Cleanup: end the call so model isn't left busy
            try:
                _post(f"/calls/{call['id']}/end", {}, demo["token"])
            except Exception:
                pass
            _db.models.update_one({"id": model_id}, {"$set": {"is_busy": False}})


# ==========================================================
# 5) Regression: /live/{model_id}/check baseline
# ==========================================================
class TestLiveCheckBaseline:
    def test_check_shape_when_offline(self, demo, model_isil):
        _ensure_model_offline(model_isil)
        r = _get(f"/live/{model_isil['model']['id']}/check", demo["token"])
        assert r.status_code == 200, r.text
        body = r.json()
        assert set(body.keys()) >= {"allowed", "banned", "active"}, body
        assert body["active"] is False
