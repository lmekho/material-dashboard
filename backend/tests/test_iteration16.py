"""Iteration 16 backend tests - viewer count fan-out fix.

Bug: When viewers joined/left a live broadcast, only the MODEL received the
event.  Existing viewers already in the room didn't get updates, so their
ticker was stuck.

Fix:
  POST /api/live/{model_id}/join now fans out live_viewer_joined to the model
  AND every OTHER viewer already in the room (excluding the joiner), with an
  authoritative viewer_count field.
  POST /api/live/{model_id}/leave similarly fans out live_viewer_left.
"""
import os
import time
import json
import uuid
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


def _login_model(email, pw):
    r = _post("/model/auth/login", {"email": email, "password": pw})
    assert r.status_code == 200, r.text
    return r.json()


def _register_user(prefix="iter16"):
    """Register a fresh user, top up coins to 5000 via pymongo."""
    email = f"TEST_{prefix}_{uuid.uuid4().hex[:8]}@gomeet.com"
    r = _post("/auth/register", {
        "email": email,
        "password": "Test@1234",
        "display_name": f"{prefix}_{email[:6]}",
    })
    assert r.status_code == 200, r.text
    j = r.json()
    _db.users.update_one({"id": j["user"]["id"]}, {"$set": {"coins": 5000}})
    return j


def _reset_model(model_id):
    # End any prior live session cleanly first (so viewers list is fresh)
    _db.models.update_one(
        {"id": model_id},
        {"$set": {"is_online": True, "is_busy": False, "is_live": False,
                  "live_session_id": None, "live_channel": None}},
    )
    _db.live_sessions.update_many(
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
                except websockets.ConnectionClosed:
                    break
                try:
                    bag.setdefault("events", []).append(json.loads(msg))
                except Exception:
                    pass
    except Exception as e:
        bag["error"] = str(e)


async def _wait_connected(bags, timeout_s=3.0):
    for _ in range(int(timeout_s / 0.1)):
        if all(b.get("connected") for b in bags):
            return True
        await asyncio.sleep(0.1)
    return all(b.get("connected") for b in bags)


def _events_of(bag, typ):
    return [e for e in bag.get("events", []) if e.get("type") == typ]


@pytest.fixture(scope="module")
def model_isil():
    return _login_model(*MODEL)


@pytest.fixture(scope="module")
def live_session(model_isil):
    """Ensure model is live, return session info. Toggle off after tests."""
    model_id = model_isil["model"]["id"]
    _reset_model(model_id)
    r = _post("/model/live/toggle", {}, model_isil["token"])
    assert r.status_code == 200, r.text
    j = r.json()
    assert j.get("is_live") is True
    yield {"model_id": model_id, "session_id": j["session_id"], "entry_price": j["entry_price"]}
    # Teardown: toggle live off
    try:
        _post("/model/live/toggle", {}, model_isil["token"])
    except Exception:
        pass
    _reset_model(model_id)


class TestJoinFanout:
    """PRIMARY: join fans out live_viewer_joined to model + existing viewers."""

    @pytest.mark.asyncio
    async def test_join_fans_out_to_model_and_existing_viewers(self, model_isil, live_session):
        model_id = live_session["model_id"]
        model_tok = model_isil["token"]

        # Register 3 fresh users
        u1 = _register_user("u1")
        u2 = _register_user("u2")
        u3 = _register_user("u3")

        # WS clients for model + 3 users
        bag_m, bag_1, bag_2, bag_3 = {}, {}, {}, {}
        sm, s1, s2, s3 = (asyncio.Event() for _ in range(4))
        tm = asyncio.create_task(_ws_reader(model_tok, bag_m, sm))
        t1 = asyncio.create_task(_ws_reader(u1["token"], bag_1, s1))
        t2 = asyncio.create_task(_ws_reader(u2["token"], bag_2, s2))
        t3 = asyncio.create_task(_ws_reader(u3["token"], bag_3, s3))
        try:
            assert await _wait_connected([bag_m, bag_1, bag_2, bag_3]), (
                f"WS didn't connect m={bag_m} 1={bag_1} 2={bag_2} 3={bag_3}"
            )
            await asyncio.sleep(0.3)

            # ---- (b) User1 joins ----
            r = _post(f"/live/{model_id}/join", {}, u1["token"])
            assert r.status_code == 200, r.text
            body = r.json()
            assert body["viewer_count"] == 1, body
            await asyncio.sleep(1.0)

            m_evs = _events_of(bag_m, "live_viewer_joined")
            assert m_evs, f"model did not receive live_viewer_joined. events={bag_m.get('events')}"
            assert m_evs[-1]["viewer_count"] == 1
            assert m_evs[-1]["user_id"] == u1["user"]["id"]
            # u1 (joiner) must NOT receive echo
            assert not _events_of(bag_1, "live_viewer_joined"), (
                f"joiner u1 should NOT get echo. got={_events_of(bag_1,'live_viewer_joined')}"
            )
            # u2/u3 aren't in room yet -> no event
            assert not _events_of(bag_2, "live_viewer_joined")
            assert not _events_of(bag_3, "live_viewer_joined")

            # ---- (c) User2 joins ----
            r = _post(f"/live/{model_id}/join", {}, u2["token"])
            assert r.status_code == 200, r.text
            assert r.json()["viewer_count"] == 2
            await asyncio.sleep(1.0)

            m_evs = _events_of(bag_m, "live_viewer_joined")
            assert len(m_evs) >= 2, f"model should have 2 events, got {len(m_evs)}"
            assert m_evs[-1]["viewer_count"] == 2
            assert m_evs[-1]["user_id"] == u2["user"]["id"]

            # u1 (existing viewer) MUST now receive the event
            e1 = _events_of(bag_1, "live_viewer_joined")
            assert e1, (
                f"BUG: existing viewer u1 did not receive live_viewer_joined for u2. "
                f"events={bag_1.get('events')}"
            )
            assert e1[-1]["viewer_count"] == 2
            assert e1[-1]["user_id"] == u2["user"]["id"]

            # u2 (joiner) NO echo
            assert not _events_of(bag_2, "live_viewer_joined"), (
                f"u2 should NOT get echo. got={_events_of(bag_2,'live_viewer_joined')}"
            )
            # u3 not in room
            assert not _events_of(bag_3, "live_viewer_joined")

            # ---- (d) User3 joins ----
            r = _post(f"/live/{model_id}/join", {}, u3["token"])
            assert r.status_code == 200, r.text
            assert r.json()["viewer_count"] == 3
            await asyncio.sleep(1.0)

            m_evs = _events_of(bag_m, "live_viewer_joined")
            assert len(m_evs) >= 3
            assert m_evs[-1]["viewer_count"] == 3
            assert m_evs[-1]["user_id"] == u3["user"]["id"]

            e1 = _events_of(bag_1, "live_viewer_joined")
            assert len(e1) >= 2, f"u1 should have received 2 joins (u2,u3). got {len(e1)}"
            assert e1[-1]["viewer_count"] == 3

            e2 = _events_of(bag_2, "live_viewer_joined")
            assert e2, f"u2 should have received u3's join. got {bag_2.get('events')}"
            assert e2[-1]["viewer_count"] == 3
            assert e2[-1]["user_id"] == u3["user"]["id"]

            # u3 no echo
            assert not _events_of(bag_3, "live_viewer_joined"), (
                f"u3 should NOT get echo. got={_events_of(bag_3,'live_viewer_joined')}"
            )
        finally:
            # Cleanup: have users leave
            for u in (u1, u2, u3):
                try:
                    _post(f"/live/{model_id}/leave", {}, u["token"])
                except Exception:
                    pass
            for s in (sm, s1, s2, s3):
                s.set()
            for t in (tm, t1, t2, t3):
                try:
                    await asyncio.wait_for(t, timeout=2)
                except Exception:
                    pass


class TestLeaveFanout:
    """SECONDARY: leave fans out live_viewer_left to model + remaining viewers."""

    @pytest.mark.asyncio
    async def test_leave_fans_out_to_model_and_remaining(self, model_isil, live_session):
        model_id = live_session["model_id"]
        model_tok = model_isil["token"]

        u1 = _register_user("lv1")
        u2 = _register_user("lv2")

        # First join both (no WS yet — just to populate)
        r = _post(f"/live/{model_id}/join", {}, u1["token"])
        assert r.status_code == 200, r.text
        r = _post(f"/live/{model_id}/join", {}, u2["token"])
        assert r.status_code == 200, r.text

        # Now start WS listeners
        bag_m, bag_1, bag_2 = {}, {}, {}
        sm, s1, s2 = asyncio.Event(), asyncio.Event(), asyncio.Event()
        tm = asyncio.create_task(_ws_reader(model_tok, bag_m, sm))
        t1 = asyncio.create_task(_ws_reader(u1["token"], bag_1, s1))
        t2 = asyncio.create_task(_ws_reader(u2["token"], bag_2, s2))
        try:
            assert await _wait_connected([bag_m, bag_1, bag_2])
            await asyncio.sleep(0.3)

            # u1 leaves
            r = _post(f"/live/{model_id}/leave", {}, u1["token"])
            assert r.status_code == 200, r.text
            await asyncio.sleep(1.0)

            m_evs = _events_of(bag_m, "live_viewer_left")
            assert m_evs, f"model didn't receive live_viewer_left. events={bag_m.get('events')}"
            assert m_evs[-1]["viewer_count"] == 1
            assert m_evs[-1]["user_id"] == u1["user"]["id"]

            e2 = _events_of(bag_2, "live_viewer_left")
            assert e2, (
                f"BUG: remaining viewer u2 did not get live_viewer_left. "
                f"events={bag_2.get('events')}"
            )
            assert e2[-1]["viewer_count"] == 1
            assert e2[-1]["user_id"] == u1["user"]["id"]

            # u1 who left should NOT receive echo
            assert not _events_of(bag_1, "live_viewer_left"), (
                f"leaver u1 should NOT get echo. got={_events_of(bag_1,'live_viewer_left')}"
            )
        finally:
            try:
                _post(f"/live/{model_id}/leave", {}, u2["token"])
            except Exception:
                pass
            for s in (sm, s1, s2):
                s.set()
            for t in (tm, t1, t2):
                try:
                    await asyncio.wait_for(t, timeout=2)
                except Exception:
                    pass


class TestJoinRegression:
    """Regression: entry fee only on first entry, valid agora token."""

    def test_join_charges_first_time_only(self, model_isil, live_session):
        model_id = live_session["model_id"]
        u = _register_user("rjoin")
        user_id = u["user"]["id"]
        coins_before = _db.users.find_one({"id": user_id})["coins"]

        # First join
        r = _post(f"/live/{model_id}/join", {}, u["token"])
        assert r.status_code == 200, r.text
        j = r.json()
        price = j["entry_price"]
        assert j["charged"] == price
        assert isinstance(j["agora"], dict)
        assert j["agora"].get("token") and j["agora"].get("app_id") is not None
        assert isinstance(j["agora"].get("uid"), int)
        assert j["agora"].get("channel") == j["channel"]

        coins_after1 = _db.users.find_one({"id": user_id})["coins"]
        assert coins_after1 == coins_before - price

        # Re-join (should not double charge)
        r2 = _post(f"/live/{model_id}/join", {}, u["token"])
        assert r2.status_code == 200, r2.text
        j2 = r2.json()
        assert j2.get("charged") == 0
        coins_after2 = _db.users.find_one({"id": user_id})["coins"]
        assert coins_after2 == coins_after1, "rejoin double-charged!"

        _post(f"/live/{model_id}/leave", {}, u["token"])


class TestLiveMessageRegression:
    """Regression: /live/{model_id}/message still fans out live_message."""

    @pytest.mark.asyncio
    async def test_live_message_fanout(self, model_isil, live_session):
        model_id = live_session["model_id"]
        model_tok = model_isil["token"]
        u1 = _register_user("msg1")
        u2 = _register_user("msg2")
        _post(f"/live/{model_id}/join", {}, u1["token"])
        _post(f"/live/{model_id}/join", {}, u2["token"])

        bag_m, bag_2 = {}, {}
        sm, s2 = asyncio.Event(), asyncio.Event()
        tm = asyncio.create_task(_ws_reader(model_tok, bag_m, sm))
        t2 = asyncio.create_task(_ws_reader(u2["token"], bag_2, s2))
        try:
            assert await _wait_connected([bag_m, bag_2])
            await asyncio.sleep(0.3)

            r = _post(f"/live/{model_id}/message",
                      {"kind": "text", "text": "hello iter16"}, u1["token"])
            assert r.status_code == 200, r.text
            await asyncio.sleep(1.0)

            m_evs = _events_of(bag_m, "live_message")
            assert m_evs, f"model didn't get live_message. events={bag_m.get('events')}"
            assert any("hello iter16" in (e.get("text") or "") for e in m_evs)

            v_evs = _events_of(bag_2, "live_message")
            assert v_evs, f"viewer didn't get live_message. events={bag_2.get('events')}"
        finally:
            for u in (u1, u2):
                try:
                    _post(f"/live/{model_id}/leave", {}, u["token"])
                except Exception:
                    pass
            for s in (sm, s2):
                s.set()
            for t in (tm, t2):
                try:
                    await asyncio.wait_for(t, timeout=2)
                except Exception:
                    pass
