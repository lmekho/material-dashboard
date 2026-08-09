"""Iter-31: Multi-beam live-event broadcasts to BOTH users AND models.

Verifies the 3 bug fixes:
  Bug-1: viewer_count is broadcast live via `mb_viewer_count` when a fresh
         session joins /heartbeat, and again when /leave_viewer removes a row.
         Refresh of an EXISTING session (same session_id) must NOT re-broadcast.
  Bug-2: /invite_private/<model_id> now uses `broadcast_all` for the
         mb_slot_released event so that MODELS in the room (not only users)
         see the model's tile disappear.
  Bug-3: mod/end_stream (mb-admin ends the room) uses broadcast_all for
         `mb_room_ended` so seated & viewing MODELS are also kicked, not
         only user viewers.

Each test opens its own websocket clients (as user and as model) to capture
the broadcast events. A per-module DB reset makes the suite runnable in
isolation.
"""
import os
import json
import asyncio
import pytest
import requests
import websockets
from motor.motor_asyncio import AsyncIOMotorClient
from dotenv import load_dotenv

load_dotenv("/app/backend/.env")
load_dotenv("/app/frontend/.env")

BASE_URL = os.environ["REACT_APP_BACKEND_URL"].rstrip("/")
WS_URL = BASE_URL.replace("https://", "wss://").replace("http://", "ws://") + "/api/ws"

ROOM_ID = "multi-beam-1"

USER_EMAIL = "demo@gomeet.com";   USER_PASS  = "Demo@123"
MALLY_EMAIL = "mally@gomeet.com"; MALLY_PASS = "Model@123"
ISIL_EMAIL = "isil@gomeet.com";   ISIL_PASS  = "Model@123"
BEBEL_EMAIL = "bebel@gomeet.com"; BEBEL_PASS = "Model@123"

_LOOP = asyncio.new_event_loop()
def _run(c): return _LOOP.run_until_complete(c)
def _hdr(t): return {"Authorization": f"Bearer {t}"}


@pytest.fixture(scope="module")
def db():
    return AsyncIOMotorClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]


@pytest.fixture(scope="module", autouse=True)
def reset_state(db):
    async def _r():
        await db.multi_beam_slots.delete_many({})
        await db.mb_slot_requests.delete_many({})
        await db.mb_room_bans.delete_many({})
        await db.mb_room_mutes.delete_many({})
        await db.mb_presence.delete_many({})
        await db.models.update_one(
            {"login_email": MALLY_EMAIL},
            {"$set": {"mb_admin_status": "approved", "mb_admin_earnings_coins": 0}},
        )
        await db.models.update_one(
            {"login_email": ISIL_EMAIL}, {"$set": {"mb_admin_status": None}}
        )
        await db.models.update_one(
            {"login_email": BEBEL_EMAIL}, {"$set": {"mb_admin_status": None}}
        )
        u = await db.users.find_one({"email": USER_EMAIL})
        if u and (u.get("coins") or 0) < 500:
            await db.users.update_one({"id": u["id"]}, {"$set": {"coins": 10000}})
    _run(_r())
    yield
    async def _t():
        await db.multi_beam_slots.delete_many({})
        await db.mb_slot_requests.delete_many({})
        await db.mb_presence.delete_many({})
    _run(_t())


def _login(email, pw, path="/api/auth/login"):
    r = requests.post(f"{BASE_URL}{path}", json={"email": email, "password": pw}, timeout=20)
    assert r.status_code == 200, r.text
    return r.json()["token"]


@pytest.fixture(scope="module")
def user_token(): return _login(USER_EMAIL, USER_PASS)
@pytest.fixture(scope="module")
def mally_token(): return _login(MALLY_EMAIL, MALLY_PASS, "/api/model/auth/login")
@pytest.fixture(scope="module")
def isil_token(): return _login(ISIL_EMAIL, ISIL_PASS, "/api/model/auth/login")
@pytest.fixture(scope="module")
def bebel_token(): return _login(BEBEL_EMAIL, BEBEL_PASS, "/api/model/auth/login")


# ---- WS collector helpers -----------------------------------------------
async def _open_ws(token: str):
    return await websockets.connect(f"{WS_URL}?token={token}", open_timeout=10)


async def _drain_hello(ws):
    """Read the initial hello frame so subsequent recv only sees broadcasts."""
    try:
        msg = await asyncio.wait_for(ws.recv(), timeout=3)
        return json.loads(msg)
    except Exception:
        return None


async def _collect(ws, seconds: float = 2.5):
    """Collect all WS frames received within `seconds` window."""
    out = []
    end = _LOOP.time() + seconds
    while True:
        remaining = end - _LOOP.time()
        if remaining <= 0:
            break
        try:
            raw = await asyncio.wait_for(ws.recv(), timeout=remaining)
            try:
                out.append(json.loads(raw))
            except Exception:
                pass
        except asyncio.TimeoutError:
            break
        except Exception:
            break
    return out


# =============  PHASE A — Bug-1: viewer_count broadcast  =================
class TestViewerCountBroadcast:
    def test_01_fresh_heartbeat_broadcasts_count_1(self, mally_token, user_token, db):
        async def _flow():
            # user WS and model WS should BOTH receive the mb_viewer_count.
            u_ws = await _open_ws(user_token)
            m_ws = await _open_ws(mally_token)
            await _drain_hello(u_ws); await _drain_hello(m_ws)

            # Fresh session — mally posts /heartbeat.
            r = requests.post(
                f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/heartbeat",
                json={"session_id": "mally-1"},
                headers=_hdr(mally_token), timeout=20,
            )
            assert r.status_code == 200 and r.json().get("ok") is True

            u_evts = await _collect(u_ws, 3.0)
            m_evts = await _collect(m_ws, 0.2)
            await u_ws.close(); await m_ws.close()
            return u_evts, m_evts
        u_evts, m_evts = _run(_flow())

        vc_user = [e for e in u_evts if e.get("type") == "mb_viewer_count" and e.get("room_id") == ROOM_ID]
        vc_model = [e for e in m_evts if e.get("type") == "mb_viewer_count" and e.get("room_id") == ROOM_ID]
        assert vc_user, f"User WS did NOT receive mb_viewer_count. got={u_evts}"
        assert vc_model, f"Model WS did NOT receive mb_viewer_count. got={m_evts}"
        assert vc_user[-1]["viewer_count"] == 1, vc_user
        assert vc_model[-1]["viewer_count"] == 1, vc_model

    def test_02_same_session_refresh_does_NOT_rebroadcast(self, mally_token, user_token):
        async def _flow():
            u_ws = await _open_ws(user_token)
            await _drain_hello(u_ws)
            r = requests.post(
                f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/heartbeat",
                json={"session_id": "mally-1"},  # SAME session_id
                headers=_hdr(mally_token), timeout=20,
            )
            assert r.status_code == 200
            evts = await _collect(u_ws, 1.5)
            await u_ws.close()
            return evts
        evts = _run(_flow())
        vc = [e for e in evts if e.get("type") == "mb_viewer_count"]
        assert not vc, f"Refresh of existing session must NOT broadcast, got: {vc}"

    def test_03_second_fresh_session_broadcasts_count_2(self, user_token, mally_token):
        async def _flow():
            u_ws = await _open_ws(user_token)
            await _drain_hello(u_ws)
            r = requests.post(
                f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/heartbeat",
                json={"session_id": "demo-1"},
                headers=_hdr(user_token), timeout=20,
            )
            assert r.status_code == 200
            evts = await _collect(u_ws, 3.0)
            await u_ws.close()
            return evts
        evts = _run(_flow())
        vc = [e for e in evts if e.get("type") == "mb_viewer_count" and e.get("room_id") == ROOM_ID]
        assert vc, f"expected mb_viewer_count broadcast on fresh session, got: {evts}"
        assert vc[-1]["viewer_count"] == 2, vc

    def test_04_leave_viewer_broadcasts_count_1(self, user_token):
        async def _flow():
            u_ws = await _open_ws(user_token)
            await _drain_hello(u_ws)
            r = requests.post(
                f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/leave_viewer",
                json={"session_id": "demo-1"},
                headers=_hdr(user_token), timeout=20,
            )
            assert r.status_code == 200
            evts = await _collect(u_ws, 3.0)
            await u_ws.close()
            return evts
        evts = _run(_flow())
        vc = [e for e in evts if e.get("type") == "mb_viewer_count" and e.get("room_id") == ROOM_ID]
        assert vc, f"expected mb_viewer_count broadcast on leave_viewer, got: {evts}"
        assert vc[-1]["viewer_count"] == 1, vc


# =============  PHASE B — Bug-2: invite_private broadcast_all  ===========
class TestInvitePrivateBroadcastAll:
    def test_10_setup_mally_admin_isil_stage(self, mally_token, isil_token, db):
        # Clean slot state before seating (bug-1 phase left mally as viewer only)
        async def _clean():
            await db.multi_beam_slots.delete_many({})
            await db.mb_slot_requests.delete_many({})
        _run(_clean())

        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/claim",
                          json={"kind": "admin"}, headers=_hdr(mally_token), timeout=20)
        assert r.status_code == 200, r.text

        rr = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/request_slot",
                           headers=_hdr(isil_token), timeout=20)
        assert rr.status_code == 200, rr.text
        body = rr.json()
        if not body.get("seated"):
            ar = requests.post(
                f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/slot_requests/{body['request_id']}/approve",
                headers=_hdr(mally_token), timeout=20)
            assert ar.status_code == 200, ar.text

        async def _c():
            return await db.multi_beam_slots.count_documents({"room_id": ROOM_ID})
        assert _run(_c()) == 2

    def test_11_invite_private_broadcasts_slot_released_to_models(self, user_token, mally_token, isil_token, bebel_token, db):
        async def _flow():
            # A user WS AND a model WS — must both receive mb_slot_released.
            u_ws = await _open_ws(user_token)
            m_ws = await _open_ws(bebel_token)  # a model who is a viewer
            await _drain_hello(u_ws); await _drain_hello(m_ws)

            # Fetch isil's model id
            isil = await db.models.find_one({"login_email": ISIL_EMAIL})
            isil_id = isil["id"]

            r = requests.post(
                f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/invite_private/{isil_id}",
                headers=_hdr(user_token), timeout=20,
            )
            assert r.status_code == 200, r.text
            assert "call_id" in r.json(), r.text

            u_evts = await _collect(u_ws, 3.0)
            m_evts = await _collect(m_ws, 0.2)
            await u_ws.close(); await m_ws.close()

            # DB: isil's model slot must be gone
            slot = await db.multi_beam_slots.find_one({"room_id": ROOM_ID, "occupant_id": isil_id, "kind": "model"})
            return u_evts, m_evts, slot
        u_evts, m_evts, slot = _run(_flow())
        assert slot is None, "isil's model slot must be deleted after private invite"

        sr_user = [e for e in u_evts if e.get("type") == "mb_slot_released" and e.get("room_id") == ROOM_ID]
        sr_model = [e for e in m_evts if e.get("type") == "mb_slot_released" and e.get("room_id") == ROOM_ID]
        assert sr_user, f"User WS did NOT receive mb_slot_released. got={u_evts}"
        assert sr_model, f"Model WS did NOT receive mb_slot_released — bug not fixed. got={m_evts}"


# =============  PHASE C — Bug-3: mod/end_stream broadcast_all  ===========
class TestEndStreamBroadcastAll:
    def test_20_setup_mally_admin_isil_stage(self, mally_token, isil_token, db):
        async def _clean():
            await db.multi_beam_slots.delete_many({})
            await db.mb_slot_requests.delete_many({})
        _run(_clean())

        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/claim",
                          json={"kind": "admin"}, headers=_hdr(mally_token), timeout=20)
        assert r.status_code == 200, r.text
        rr = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/request_slot",
                           headers=_hdr(isil_token), timeout=20)
        assert rr.status_code == 200
        body = rr.json()
        if not body.get("seated"):
            ar = requests.post(
                f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/slot_requests/{body['request_id']}/approve",
                headers=_hdr(mally_token), timeout=20)
            assert ar.status_code == 200

    def test_21_end_stream_broadcasts_room_ended_to_models_and_users(self, user_token, mally_token, bebel_token, db):
        async def _flow():
            u_ws = await _open_ws(user_token)
            m_ws = await _open_ws(bebel_token)  # model-as-viewer
            await _drain_hello(u_ws); await _drain_hello(m_ws)

            r = requests.post(
                f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/mod/end_stream",
                headers=_hdr(mally_token), timeout=20,
            )
            assert r.status_code == 200, r.text

            u_evts = await _collect(u_ws, 3.0)
            m_evts = await _collect(m_ws, 0.2)
            await u_ws.close(); await m_ws.close()

            slots = await db.multi_beam_slots.count_documents({"room_id": ROOM_ID})
            return u_evts, m_evts, slots
        u_evts, m_evts, slots = _run(_flow())
        assert slots == 0, "all slots must be deleted after mod/end_stream"

        re_user = [e for e in u_evts if e.get("type") == "mb_room_ended" and e.get("room_id") == ROOM_ID]
        re_model = [e for e in m_evts if e.get("type") == "mb_room_ended" and e.get("room_id") == ROOM_ID]
        assert re_user, f"User WS did NOT receive mb_room_ended. got={u_evts}"
        assert re_model, f"Model WS did NOT receive mb_room_ended — bug not fixed. got={m_evts}"
