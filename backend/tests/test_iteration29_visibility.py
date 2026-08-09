"""Iter-29 backend tests: Multi-beam room visibility filtering and end_stream endpoint.

Covers:
  (a) rooms hidden without admin (anon + demo user + non-mb-admin model)
  (b) approved mb-admin sees ALL rooms (even without seated admin)
  (c) end_stream endpoint permissions (seated mb-admin only) and effects
      (all slots deleted, pending requests expired, room hidden again)

Runs SERIALLY (do not use xdist). Uses module-scoped autouse reset fixture.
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
ROOM_ID_1 = "multi-beam-1"
ROOM_ID_2 = "multi-beam-2"

USER_EMAIL = "demo@gomeet.com";   USER_PASS  = "Demo@123"
MALLY_EMAIL = "mally@gomeet.com"; MALLY_PASS = "Model@123"
ISIL_EMAIL = "isil@gomeet.com";   ISIL_PASS  = "Model@123"
BEBEL_EMAIL = "bebel@gomeet.com"; BEBEL_PASS = "Model@123"


def _hdr(t): return {"Authorization": f"Bearer {t}"}


_LOOP = asyncio.new_event_loop()
def _run(coro): return _LOOP.run_until_complete(coro)


@pytest.fixture(scope="module")
def db():
    return AsyncIOMotorClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]


@pytest.fixture(scope="module", autouse=True)
def reset_state(db):
    async def _reset():
        await db.multi_beam_slots.delete_many({})
        await db.mb_slot_requests.delete_many({})
        await db.mb_room_bans.delete_many({})
        await db.mb_room_mutes.delete_many({})
        await db.models.update_one(
            {"login_email": MALLY_EMAIL},
            {"$set": {"mb_admin_status": "approved", "mb_admin_earnings_coins": 0}},
        )
        for e in (ISIL_EMAIL, BEBEL_EMAIL):
            await db.models.update_one(
                {"login_email": e},
                {"$set": {"mb_admin_status": None}},
            )
    _run(_reset())
    yield
    async def _teardown():
        await db.multi_beam_slots.delete_many({})
        await db.mb_slot_requests.delete_many({})
    _run(_teardown())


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


def _mid(db, email):
    async def _f():
        m = await db.models.find_one({"login_email": email}, {"id": 1})
        return m["id"]
    return _run(_f())


@pytest.fixture(scope="module")
def mally_id(db): return _mid(db, MALLY_EMAIL)


# ============================================================
# PHASE 1 — Visibility when NO mb-admin seated
# ============================================================
class TestVisibilityEmpty:
    def test_01_anon_sees_no_rooms(self):
        r = requests.get(f"{BASE_URL}/api/multi_beam/rooms", timeout=20)
        assert r.status_code == 200, r.text
        assert r.json() == [], f"anon should see zero rooms with no seated admin, got {r.json()}"

    def test_02_demo_user_sees_no_rooms(self, user_token):
        r = requests.get(f"{BASE_URL}/api/multi_beam/rooms", headers=_hdr(user_token), timeout=20)
        assert r.status_code == 200
        assert r.json() == [], f"user should see zero rooms, got {r.json()}"

    def test_03_non_mb_admin_model_sees_no_rooms(self, isil_token):
        r = requests.get(f"{BASE_URL}/api/multi_beam/rooms", headers=_hdr(isil_token), timeout=20)
        assert r.status_code == 200
        assert r.json() == [], f"non-mb-admin model should see zero rooms, got {r.json()}"

    def test_04_approved_mb_admin_sees_all_rooms(self, mally_token):
        r = requests.get(f"{BASE_URL}/api/multi_beam/rooms", headers=_hdr(mally_token), timeout=20)
        assert r.status_code == 200
        rooms = r.json()
        ids = sorted(x["id"] for x in rooms)
        assert ROOM_ID_1 in ids and ROOM_ID_2 in ids, f"mb-admin must see both rooms, got {ids}"
        assert len(ids) >= 2


# ============================================================
# PHASE 2 — Visibility filtering after admin seats
# ============================================================
class TestVisibilityWithSeatedAdmin:
    def test_10_mally_claims_admin_room1(self, mally_token):
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID_1}/claim",
                          json={"kind": "admin"}, headers=_hdr(mally_token), timeout=20)
        assert r.status_code == 200, r.text

    def test_11_user_sees_only_room1(self, user_token):
        r = requests.get(f"{BASE_URL}/api/multi_beam/rooms", headers=_hdr(user_token), timeout=20)
        assert r.status_code == 200
        rooms = r.json()
        assert len(rooms) == 1, f"user should see only 1 room, got {rooms}"
        assert rooms[0]["id"] == ROOM_ID_1
        assert rooms[0].get("has_admin") is True

    def test_12_anon_sees_only_room1(self):
        r = requests.get(f"{BASE_URL}/api/multi_beam/rooms", timeout=20)
        assert r.status_code == 200
        rooms = r.json()
        assert len(rooms) == 1
        assert rooms[0]["id"] == ROOM_ID_1
        assert rooms[0].get("has_admin") is True

    def test_13_non_mb_admin_model_sees_only_room1(self, isil_token):
        r = requests.get(f"{BASE_URL}/api/multi_beam/rooms", headers=_hdr(isil_token), timeout=20)
        assert r.status_code == 200
        rooms = r.json()
        assert len(rooms) == 1
        assert rooms[0]["id"] == ROOM_ID_1

    def test_14_mb_admin_still_sees_all(self, mally_token):
        r = requests.get(f"{BASE_URL}/api/multi_beam/rooms", headers=_hdr(mally_token), timeout=20)
        assert r.status_code == 200
        assert len(r.json()) >= 2


# ============================================================
# PHASE 3 — end_stream: permissions
# ============================================================
class TestEndStreamPermissions:
    def test_20_user_forbidden(self, user_token):
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID_1}/mod/end_stream",
                          headers=_hdr(user_token), timeout=20)
        # user hitting a model-only route should be 401/403
        assert r.status_code in (401, 403), r.text

    def test_21_non_mb_admin_model_forbidden(self, isil_token):
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID_1}/mod/end_stream",
                          headers=_hdr(isil_token), timeout=20)
        assert r.status_code == 403, r.text

    def test_22_mb_admin_not_seated_in_room2_forbidden(self, mally_token):
        # mally is seated in room1, not room2
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID_2}/mod/end_stream",
                          headers=_hdr(mally_token), timeout=20)
        assert r.status_code == 403, r.text


# ============================================================
# PHASE 4 — end_stream: effects
# ============================================================
class TestEndStreamEffects:
    def test_30_seat_isil_and_create_pending_request(self, isil_token, mally_token, db):
        # Seat isil into a model slot (mally approves)
        rq = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID_1}/request_slot",
                           headers=_hdr(isil_token), timeout=20)
        assert rq.status_code == 200, rq.text
        body = rq.json()
        if not body.get("seated"):
            ar = requests.post(
                f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID_1}/slot_requests/{body['request_id']}/approve",
                headers=_hdr(mally_token), timeout=20)
            assert ar.status_code == 200, ar.text

        # bebel_token → create a pending request
        bebel_token = _login(BEBEL_EMAIL, BEBEL_PASS, "/api/model/auth/login")
        rq2 = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID_1}/request_slot",
                            headers=_hdr(bebel_token), timeout=20)
        assert rq2.status_code == 200, rq2.text
        # Might auto-seat if room has open slots — check DB after
        async def _count():
            slots = await db.multi_beam_slots.count_documents({"room_id": ROOM_ID_1})
            return slots
        assert _run(_count()) >= 2  # admin + isil (bebel may or may not be seated)

    def test_31_mally_ends_stream(self, mally_token, db):
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID_1}/mod/end_stream",
                          headers=_hdr(mally_token), timeout=20)
        assert r.status_code == 200, r.text
        assert r.json().get("ended") is True

        # Verify DB: slots wiped for room1
        async def _fetch():
            slots = await db.multi_beam_slots.count_documents({"room_id": ROOM_ID_1})
            pending = await db.mb_slot_requests.count_documents(
                {"room_id": ROOM_ID_1, "status": "pending"}
            )
            return slots, pending
        slots, pending = _run(_fetch())
        assert slots == 0, f"expected 0 slots in room1 after end_stream, got {slots}"
        assert pending == 0, f"expected 0 pending requests, got {pending}"

    def test_32_room_hidden_from_users_again(self, user_token):
        r = requests.get(f"{BASE_URL}/api/multi_beam/rooms", headers=_hdr(user_token), timeout=20)
        assert r.status_code == 200
        assert r.json() == [], f"user should see no rooms after end_stream, got {r.json()}"

    def test_33_mb_admin_still_sees_all_after_end(self, mally_token):
        r = requests.get(f"{BASE_URL}/api/multi_beam/rooms", headers=_hdr(mally_token), timeout=20)
        assert r.status_code == 200
        assert len(r.json()) >= 2

    def test_34_end_stream_when_not_seated_forbidden(self, mally_token):
        # After end_stream, mally is no longer seated in room1
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID_1}/mod/end_stream",
                          headers=_hdr(mally_token), timeout=20)
        assert r.status_code == 403, r.text
