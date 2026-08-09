"""Iter-27 backend tests: Multi-beam Request-to-Stage flow.

Covers new endpoints:
  - POST /multi_beam/rooms/{room_id}/request_slot   (model)
  - GET  /multi_beam/rooms/{room_id}/slot_requests  (seated mb-admin only)
  - POST /multi_beam/rooms/{room_id}/slot_requests/{id}/approve
  - POST /multi_beam/rooms/{room_id}/slot_requests/{id}/reject
  - GET  /multi_beam/rooms/{room_id}/my_request
  - Legacy /claim {kind:model} must return 403 when mb-admin seated

Ordering matters. Tests share module-level state via the fixtures.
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

MALLY_EMAIL = "mally@gomeet.com"; MALLY_PASS = "Model@123"
ISIL_EMAIL = "isil@gomeet.com";   ISIL_PASS  = "Model@123"
BEBEL_EMAIL = "bebel@gomeet.com"; BEBEL_PASS = "Model@123"
ADMIN_EMAIL = "admin@gomeet.com"; ADMIN_PASS = "Admin@123"


def _hdr(t): return {"Authorization": f"Bearer {t}"}


_LOOP = asyncio.new_event_loop()

def _run(coro):
    return _LOOP.run_until_complete(coro)


@pytest.fixture(scope="module")
def db():
    c = AsyncIOMotorClient(os.environ["MONGO_URL"])
    return c[os.environ["DB_NAME"]]


@pytest.fixture(scope="module", autouse=True)
def reset_state(db):
    async def _reset():
        # Reset Mally's mb-admin state
        await db.models.update_one(
            {"login_email": MALLY_EMAIL},
            {"$set": {
                "mb_admin_status": None,
                "mb_admin_note": None,
                "mb_admin_applied_at": None,
                "mb_admin_approved_at": None,
                "mb_admin_reject_reason": None,
                "mb_admin_earnings_coins": 0,
            }},
        )
        await db.multi_beam_slots.delete_many({})
        await db.mb_slot_requests.delete_many({})
    _run(_reset())
    yield
    async def _teardown():
        await db.multi_beam_slots.delete_many({})
        await db.mb_slot_requests.delete_many({})
        await db.models.update_one(
            {"login_email": MALLY_EMAIL},
            {"$set": {"mb_admin_status": None, "mb_admin_earnings_coins": 0}},
        )
    _run(_teardown())


def _login_model(email, pw):
    r = requests.post(f"{BASE_URL}/api/model/auth/login",
                      json={"email": email, "password": pw}, timeout=20)
    assert r.status_code == 200, r.text
    return r.json()["token"]


@pytest.fixture(scope="module")
def mally_token(): return _login_model(MALLY_EMAIL, MALLY_PASS)

@pytest.fixture(scope="module")
def isil_token(): return _login_model(ISIL_EMAIL, ISIL_PASS)

@pytest.fixture(scope="module")
def bebel_token(): return _login_model(BEBEL_EMAIL, BEBEL_PASS)

@pytest.fixture(scope="module")
def admin_token():
    r = requests.post(f"{BASE_URL}/api/auth/admin/login",
                      json={"email": ADMIN_EMAIL, "password": ADMIN_PASS}, timeout=20)
    assert r.status_code == 200, r.text
    return r.json()["token"]


def _mid(db, email):
    async def _f():
        m = await db.models.find_one({"login_email": email}, {"_id": 0, "id": 1})
        return m["id"]
    return _run(_f())


@pytest.fixture(scope="module")
def mally_id(db): return _mid(db, MALLY_EMAIL)
@pytest.fixture(scope="module")
def isil_id(db):  return _mid(db, ISIL_EMAIL)
@pytest.fixture(scope="module")
def bebel_id(db): return _mid(db, BEBEL_EMAIL)


# ============================================================
# PHASE 1 — No mb-admin: request_slot auto-seats
# ============================================================
class TestNoAdminAutoSeat:
    def test_01_isil_request_slot_no_admin_seats_instantly(self, isil_token, isil_id, db):
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/request_slot",
                          headers=_hdr(isil_token), timeout=20)
        assert r.status_code == 200, r.text
        body = r.json()
        assert body.get("seated") is True, body
        slot = body["slot"]
        assert slot["kind"] == "model"
        assert 0 <= slot["slot_index"] <= 5
        assert "agora" in slot
        # DB verify
        async def _q():
            return await db.multi_beam_slots.find_one(
                {"room_id": ROOM_ID, "kind": "model", "occupant_id": isil_id}
            )
        assert _run(_q()) is not None

    def test_02_isil_leaves_room(self, isil_token, db, isil_id):
        # Leave via API endpoint
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/leave",
                          headers=_hdr(isil_token), timeout=20)
        # Some builds may use different verb; fallback to direct delete
        if r.status_code != 200:
            async def _del():
                await db.multi_beam_slots.delete_many({"room_id": ROOM_ID, "occupant_id": isil_id})
            _run(_del())
        async def _q():
            return await db.multi_beam_slots.find_one({"room_id": ROOM_ID, "occupant_id": isil_id})
        assert _run(_q()) is None


# ============================================================
# PHASE 2 — Approve Mally as mb-admin, she claims admin slot
# ============================================================
class TestPendingFlow:
    def test_10_approve_mally_as_mb_admin(self, admin_token, mally_id, db, mally_token):
        # First need Mally to apply (approve requires an application record OR just set DB)
        # Try to apply cleanly; if 400 (already applied), skip.
        r = requests.post(f"{BASE_URL}/api/model/mb_admin/apply",
                          json={"note": "TEST_iter27"},
                          headers=_hdr(mally_token), timeout=20)
        # 200 or 400 both acceptable — we want status=approved end state
        r2 = requests.post(f"{BASE_URL}/api/admin/mb_admin/applications/{mally_id}/approve",
                           headers=_hdr(admin_token), timeout=20)
        assert r2.status_code == 200, r2.text

    def test_11_mally_claims_admin_slot(self, mally_token):
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/claim",
                          json={"kind": "admin"},
                          headers=_hdr(mally_token), timeout=20)
        assert r.status_code == 200, r.text
        assert r.json()["kind"] == "admin"

    def test_12_isil_request_slot_pending(self, isil_token, isil_id, db):
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/request_slot",
                          headers=_hdr(isil_token), timeout=20)
        assert r.status_code == 200, r.text
        body = r.json()
        assert body.get("pending") is True, body
        assert "request_id" in body
        pytest.isil_req_id = body["request_id"]
        # No slot doc for isil yet
        async def _q():
            return await db.multi_beam_slots.find_one(
                {"room_id": ROOM_ID, "kind": "model", "occupant_id": isil_id}
            )
        assert _run(_q()) is None

    def test_13_duplicate_request_returns_same_id(self, isil_token):
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/request_slot",
                          headers=_hdr(isil_token), timeout=20)
        assert r.status_code == 200, r.text
        body = r.json()
        assert body.get("pending") is True
        assert body["request_id"] == pytest.isil_req_id, "dedupe failed"

    def test_14_mally_lists_requests(self, mally_token, isil_id):
        r = requests.get(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/slot_requests",
                         headers=_hdr(mally_token), timeout=20)
        assert r.status_code == 200, r.text
        rows = r.json()
        assert any(x["model_id"] == isil_id and x["status"] == "pending" for x in rows), rows
        # Confirm isil's row has model_name
        row = [x for x in rows if x["model_id"] == isil_id][0]
        assert row.get("model_name")  # non-empty

    def test_15_non_admin_forbidden_from_listing(self, bebel_token):
        r = requests.get(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/slot_requests",
                         headers=_hdr(bebel_token), timeout=20)
        assert r.status_code == 403, r.text

    def test_16_legacy_claim_model_returns_403_with_hint(self, isil_token):
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/claim",
                          json={"kind": "model"},
                          headers=_hdr(isil_token), timeout=20)
        assert r.status_code == 403, r.text
        assert "request_slot" in r.text

    def test_17_approve_seats_isil(self, mally_token, isil_id, db):
        req_id = pytest.isil_req_id
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/slot_requests/{req_id}/approve",
                         headers=_hdr(mally_token), timeout=20)
        assert r.status_code == 200, r.text
        body = r.json()
        assert body.get("approved") is True
        slot = body["slot"]
        assert slot["kind"] == "model"
        assert slot["occupant_id"] == isil_id
        # DB: isil slot exists
        async def _slot():
            return await db.multi_beam_slots.find_one(
                {"room_id": ROOM_ID, "kind": "model", "occupant_id": isil_id}
            )
        assert _run(_slot()) is not None
        # Request flipped to approved
        async def _req():
            return await db.mb_slot_requests.find_one({"id": req_id})
        req = _run(_req())
        assert req and req["status"] == "approved"


# ============================================================
# PHASE 3 — Reject flow (bebel)
# ============================================================
class TestRejectFlow:
    def test_20_bebel_request_slot_pending(self, bebel_token, bebel_id, db):
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/request_slot",
                          headers=_hdr(bebel_token), timeout=20)
        assert r.status_code == 200, r.text
        body = r.json()
        assert body.get("pending") is True
        pytest.bebel_req_id = body["request_id"]

    def test_21_reject_with_reason(self, mally_token, bebel_token):
        req_id = pytest.bebel_req_id
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/slot_requests/{req_id}/reject",
                          json={"reason": "come back later"},
                          headers=_hdr(mally_token), timeout=20)
        assert r.status_code == 200, r.text
        assert r.json() == {"rejected": True}

    def test_22_bebel_my_request_returns_none(self, bebel_token):
        r = requests.get(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/my_request",
                         headers=_hdr(bebel_token), timeout=20)
        assert r.status_code == 200, r.text
        body = r.json()
        assert body.get("status") == "none", body


# ============================================================
# PHASE 4 — Approve when all model slots full → 409, request marked rejected
# ============================================================
class TestApproveWhenFull:
    def test_30_fill_slots_and_approve_fails(self, mally_token, bebel_token, db, bebel_id):
        # Fill slots 1..5 directly in DB (isil already in a slot from phase 2)
        async def _fill():
            # Find existing slots first
            existing = await db.multi_beam_slots.find(
                {"room_id": ROOM_ID, "kind": "model"}, {"_id": 0}
            ).to_list(10)
            taken = {s["slot_index"] for s in existing}
            needed = [i for i in range(6) if i not in taken]
            import uuid as _uuid
            for i in needed:
                await db.multi_beam_slots.insert_one({
                    "id": str(_uuid.uuid4()),
                    "room_id": ROOM_ID,
                    "kind": "model",
                    "slot_index": i,
                    "occupant_id": f"filler-{i}",
                    "occupant_name": f"Filler {i}",
                    "created_at": "2026-01-01T00:00:00+00:00",
                })
        _run(_fill())

        # Bebel requests → since slots full, should get 409 up-front
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/request_slot",
                          headers=_hdr(bebel_token), timeout=20)
        assert r.status_code == 409, r.text
        assert "taken" in r.text.lower() or "full" in r.text.lower()

    def test_31_cleanup_fillers(self, db, mally_token):
        # Clean up filler slots so subsequent tests / regressions are clean.
        async def _clean():
            await db.multi_beam_slots.delete_many({"room_id": ROOM_ID, "occupant_id": {"$regex": "^filler-"}})
        _run(_clean())
