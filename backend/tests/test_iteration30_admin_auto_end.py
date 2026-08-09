"""Iter-30: mb-admin leave AUTO-ENDS the entire room.

Covers:
  T1: mally (admin) + isil (model slot) seated → mally POST /leave?kind=admin →
      {released:1, room_ended:true}, DB slots for room1 EMPTY, pending req expired.
  T2: mally can immediately re-claim admin (no 409).
  T3: When a NON-admin (isil) posts /leave?kind=model, only her own slot is deleted;
      mally's admin slot untouched (strict-mode-safe path).
  T4: When a USER (demo) with a host slot posts /leave?kind=host, only her host slot
      goes, admin slot untouched, room_ended=false.
  T5: GET /multi_beam/rooms visibility — with mally seated returns room1 has_admin=true
      to non-admin; after mally's /leave returns [] to demo.
"""
import os
import asyncio
import pytest
import requests
from motor.motor_asyncio import AsyncIOMotorClient
from dotenv import load_dotenv

load_dotenv("/app/backend/.env")
load_dotenv("/app/frontend/.env")

BASE_URL = os.environ["REACT_APP_BACKEND_URL"].rstrip("/")
ROOM_ID = "multi-beam-1"

USER_EMAIL = "demo@gomeet.com";   USER_PASS  = "Demo@123"
MALLY_EMAIL = "mally@gomeet.com"; MALLY_PASS = "Model@123"
ISIL_EMAIL = "isil@gomeet.com";   ISIL_PASS  = "Model@123"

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
        await db.models.update_one(
            {"login_email": MALLY_EMAIL},
            {"$set": {"mb_admin_status": "approved", "mb_admin_earnings_coins": 0}},
        )
        await db.models.update_one(
            {"login_email": ISIL_EMAIL}, {"$set": {"mb_admin_status": None}},
        )
    _run(_r())
    yield
    async def _t():
        await db.multi_beam_slots.delete_many({})
        await db.mb_slot_requests.delete_many({})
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


# ---------------- PHASE A: admin-leave auto-ends room ----------------
class TestAdminLeaveAutoEnd:
    def test_01_mally_claims_admin(self, mally_token):
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/claim",
                          json={"kind": "admin"}, headers=_hdr(mally_token), timeout=20)
        assert r.status_code == 200, r.text

    def test_02_isil_requests_slot_seated(self, isil_token, mally_token, db):
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/request_slot",
                          headers=_hdr(isil_token), timeout=20)
        assert r.status_code == 200, r.text
        body = r.json()
        if not body.get("seated"):
            ar = requests.post(
                f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/slot_requests/{body['request_id']}/approve",
                headers=_hdr(mally_token), timeout=20)
            assert ar.status_code == 200, ar.text
        async def _c():
            return await db.multi_beam_slots.count_documents({"room_id": ROOM_ID})
        assert _run(_c()) == 2, "expected admin + model slots"

    def test_03_room_visible_to_user(self, user_token):
        r = requests.get(f"{BASE_URL}/api/multi_beam/rooms",
                         headers=_hdr(user_token), timeout=20)
        assert r.status_code == 200
        rooms = r.json()
        assert len(rooms) == 1 and rooms[0]["id"] == ROOM_ID
        assert rooms[0].get("has_admin") is True

    def test_04_mally_leave_admin_ends_room(self, mally_token, db):
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/leave?kind=admin",
                          headers=_hdr(mally_token), timeout=20)
        assert r.status_code == 200, r.text
        body = r.json()
        assert body.get("room_ended") is True, body
        assert body.get("released") == 1, body

        async def _f():
            slots = await db.multi_beam_slots.count_documents({"room_id": ROOM_ID})
            pending = await db.mb_slot_requests.count_documents(
                {"room_id": ROOM_ID, "status": "pending"})
            return slots, pending
        slots, pending = _run(_f())
        assert slots == 0, f"expected 0 slots after admin-leave, got {slots}"
        assert pending == 0, f"expected 0 pending, got {pending}"

    def test_05_room_hidden_to_user_again(self, user_token):
        r = requests.get(f"{BASE_URL}/api/multi_beam/rooms",
                         headers=_hdr(user_token), timeout=20)
        assert r.status_code == 200
        assert r.json() == []

    def test_06_mally_can_reclaim_admin_no_409(self, mally_token):
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/claim",
                          json={"kind": "admin"}, headers=_hdr(mally_token), timeout=20)
        assert r.status_code == 200, f"expected 200, got {r.status_code}: {r.text}"


# ---------------- PHASE B: non-admin leave leaves admin untouched -----
class TestNonAdminLeaveSafe:
    def test_10_isil_reseats(self, isil_token, mally_token, db):
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/request_slot",
                          headers=_hdr(isil_token), timeout=20)
        assert r.status_code == 200, r.text
        body = r.json()
        if not body.get("seated"):
            ar = requests.post(
                f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/slot_requests/{body['request_id']}/approve",
                headers=_hdr(mally_token), timeout=20)
            assert ar.status_code == 200, ar.text
        async def _c():
            return await db.multi_beam_slots.count_documents({"room_id": ROOM_ID})
        assert _run(_c()) == 2

    def test_11_isil_leave_kind_model(self, isil_token, db):
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/leave?kind=model",
                          headers=_hdr(isil_token), timeout=20)
        assert r.status_code == 200, r.text
        body = r.json()
        assert body.get("room_ended") in (None, False), body
        assert body.get("released") == 1

        async def _f():
            admin = await db.multi_beam_slots.find_one({"room_id": ROOM_ID, "kind": "admin"})
            model = await db.multi_beam_slots.find_one({"room_id": ROOM_ID, "kind": "model"})
            return admin is not None, model is None
        admin_ok, model_gone = _run(_f())
        assert admin_ok, "admin slot must remain after non-admin leaves"
        assert model_gone, "isil's model slot should be gone"


# ---------------- PHASE C: user host-leave doesn't touch admin --------
class TestUserHostLeave:
    def test_20_user_claims_host(self, user_token, db):
        # Ensure user has enough coins (top-up if needed by direct DB)
        async def _topup():
            u = await db.users.find_one({"email": USER_EMAIL})
            if (u or {}).get("coins", 0) < 500:
                await db.users.update_one({"id": u["id"]}, {"$set": {"coins": 10000}})
        _run(_topup())
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/claim",
                          json={"kind": "host"}, headers=_hdr(user_token), timeout=20)
        assert r.status_code == 200, r.text

    def test_21_user_leaves_host(self, user_token, db):
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/leave?kind=host",
                          headers=_hdr(user_token), timeout=20)
        assert r.status_code == 200, r.text
        body = r.json()
        assert body.get("room_ended") in (None, False)
        async def _f():
            admin = await db.multi_beam_slots.find_one({"room_id": ROOM_ID, "kind": "admin"})
            host = await db.multi_beam_slots.find_one({"room_id": ROOM_ID, "kind": "host"})
            return admin is not None, host is None
        admin_ok, host_gone = _run(_f())
        assert admin_ok, "admin slot must remain after user's host-leave"
        assert host_gone, "user's host slot should be gone"
