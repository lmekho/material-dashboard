"""Iter-26 backend tests: Multi-beam Admin (mb-admin) end-to-end.

Covers:
  1. Model apply → status pending
  2. Admin approve → status approved
  3. mb-admin claim admin slot → 200
  4. User host claim with mb-admin present → 50/50 split, coins deducted 200, mb-admin +100
  5. Gift with mb-admin present → 50 model / 25 mb-admin / 25 system
  6. invite_private returns correct shape (rate 40, full 120, discount 180, coins_billed 40,
     mb_admin_id set, user coins -40, model slot released)
  7. Model decline → refund=40, user's coins restored
  8. Fallback (no mb-admin): host claim 100% system, gift 50/50, no mb-admin earnings
  9. Admin reject → status=rejected + admin slot kicked
 10. Regression: mb-admin card GETs

Ordering matters: tests execute in the order they appear (pytest default) and share
state via the module-scoped fixtures. Cleanup fixture wipes slots + resets Mally +
reverses coin/earnings drift.
"""
import os
import time
import asyncio
import pytest
import requests
from motor.motor_asyncio import AsyncIOMotorClient
from dotenv import load_dotenv

load_dotenv("/app/backend/.env")

BASE_URL = os.environ["REACT_APP_BACKEND_URL"].rstrip("/") if os.environ.get("REACT_APP_BACKEND_URL") else "https://model-live.preview.emergentagent.com"

ROOM_ID = "multi-beam-1"

USER_EMAIL = "demo@gomeet.com";  USER_PASS  = "Demo@123"
MALLY_EMAIL = "mally@gomeet.com"; MALLY_PASS = "Model@123"
ISIL_EMAIL = "isil@gomeet.com";  ISIL_PASS  = "Model@123"
ADMIN_EMAIL = "admin@gomeet.com"; ADMIN_PASS = "Admin@123"


# --------- fixtures ---------
def _hdr(t): return {"Authorization": f"Bearer {t}"}


@pytest.fixture(scope="module")
def db():
    c = AsyncIOMotorClient(os.environ["MONGO_URL"])
    return c[os.environ["DB_NAME"]]


_LOOP = asyncio.new_event_loop()

def _run(coro):
    return _LOOP.run_until_complete(coro)


@pytest.fixture(scope="module", autouse=True)
def reset_state(db):
    """Reset Mally's mb-admin state + clear multibeam slots + snapshot start counters."""
    async def _reset():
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
        # Ensure demo user has plenty of coins
        u = await db.users.find_one({"email": USER_EMAIL}, {"coins": 1})
        if u and u.get("coins", 0) < 1000:
            await db.users.update_one({"email": USER_EMAIL}, {"$inc": {"coins": 5000}})
    _run(_reset())
    yield
    # teardown
    async def _teardown():
        await db.multi_beam_slots.delete_many({})
    _run(_teardown())


@pytest.fixture(scope="module")
def user_token():
    r = requests.post(f"{BASE_URL}/api/auth/login", json={"email": USER_EMAIL, "password": USER_PASS}, timeout=20)
    assert r.status_code == 200, r.text
    return r.json()["token"]


@pytest.fixture(scope="module")
def mally_token():
    r = requests.post(f"{BASE_URL}/api/model/auth/login", json={"email": MALLY_EMAIL, "password": MALLY_PASS}, timeout=20)
    assert r.status_code == 200, r.text
    return r.json()["token"]


@pytest.fixture(scope="module")
def isil_token():
    r = requests.post(f"{BASE_URL}/api/model/auth/login", json={"email": ISIL_EMAIL, "password": ISIL_PASS}, timeout=20)
    assert r.status_code == 200, r.text
    return r.json()["token"]


@pytest.fixture(scope="module")
def admin_token():
    r = requests.post(f"{BASE_URL}/api/auth/admin/login", json={"email": ADMIN_EMAIL, "password": ADMIN_PASS}, timeout=20)
    assert r.status_code == 200, r.text
    return r.json()["token"]


@pytest.fixture(scope="module")
def mally_id(db):
    async def _fetch():
        m = await db.models.find_one({"login_email": MALLY_EMAIL}, {"_id": 0, "id": 1})
        return m["id"]
    return _run(_fetch())


@pytest.fixture(scope="module")
def isil_id(db):
    async def _fetch():
        m = await db.models.find_one({"login_email": ISIL_EMAIL}, {"_id": 0, "id": 1})
        return m["id"]
    return _run(_fetch())


def _get_user_coins(user_token):
    r = requests.get(f"{BASE_URL}/api/auth/me", headers=_hdr(user_token), timeout=20)
    assert r.status_code == 200, r.text
    return r.json().get("coins", 0)


def _get_mb_earn(mally_token):
    r = requests.get(f"{BASE_URL}/api/model/mb_admin/status", headers=_hdr(mally_token), timeout=20)
    assert r.status_code == 200, r.text
    return r.json().get("earnings_coins", 0)


def _get_isil_total(db, isil_id):
    async def _fetch():
        m = await db.models.find_one({"id": isil_id}, {"_id": 0, "total_earnings_coins": 1})
        return m.get("total_earnings_coins", 0)
    return _run(_fetch())


# ============================================================
# PHASE 1 — application + approval flow
# ============================================================
class TestApplicationFlow:
    def test_01_status_none_initially(self, mally_token):
        r = requests.get(f"{BASE_URL}/api/model/mb_admin/status", headers=_hdr(mally_token), timeout=20)
        assert r.status_code == 200, r.text
        assert r.json()["status"] == "none"

    def test_02_apply(self, mally_token):
        r = requests.post(f"{BASE_URL}/api/model/mb_admin/apply",
                          json={"note": "TEST_ pls approve"},
                          headers=_hdr(mally_token), timeout=20)
        assert r.status_code == 200, r.text
        assert r.json()["status"] == "pending"

    def test_03_apply_twice_forbidden(self, mally_token):
        r = requests.post(f"{BASE_URL}/api/model/mb_admin/apply",
                          json={"note": "again"},
                          headers=_hdr(mally_token), timeout=20)
        assert r.status_code == 400

    def test_04_admin_lists_pending(self, admin_token, mally_id):
        r = requests.get(f"{BASE_URL}/api/admin/mb_admin/applications",
                         headers=_hdr(admin_token), timeout=20)
        assert r.status_code == 200, r.text
        rows = r.json()
        assert any(x["id"] == mally_id and x["mb_admin_status"] == "pending" for x in rows), rows

    def test_05_admin_approve(self, admin_token, mally_id, mally_token):
        r = requests.post(f"{BASE_URL}/api/admin/mb_admin/applications/{mally_id}/approve",
                          headers=_hdr(admin_token), timeout=20)
        assert r.status_code == 200
        assert r.json() == {"approved": True}
        r2 = requests.get(f"{BASE_URL}/api/model/mb_admin/status", headers=_hdr(mally_token), timeout=20)
        assert r2.json()["status"] == "approved"


# ============================================================
# PHASE 2 — mb-admin claims + revenue splits
# ============================================================
class TestRevenueSplitsWithMBAdmin:
    def test_10_mally_claims_admin_slot(self, mally_token):
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/claim",
                          json={"kind": "admin"},
                          headers=_hdr(mally_token), timeout=20)
        assert r.status_code == 200, r.text
        assert r.json()["kind"] == "admin"

    def test_11_user_claims_host_split_50_50(self, user_token, mally_token):
        earn_before = _get_mb_earn(mally_token)
        coins_before = _get_user_coins(user_token)
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/claim",
                          json={"kind": "host"},
                          headers=_hdr(user_token), timeout=20)
        assert r.status_code == 200, r.text
        coins_after = _get_user_coins(user_token)
        earn_after = _get_mb_earn(mally_token)
        assert coins_before - coins_after == 200, f"user coin drop {coins_before}->{coins_after}"
        assert earn_after - earn_before == 100, f"mb-admin earn {earn_before}->{earn_after}"

    def test_12_isil_claims_model_slot(self, isil_token):
        # Iter-27 change: legacy /claim {kind:model} now returns 403 when mb-admin seated.
        # Model must go through /request_slot. With mally seated as mb-admin approver,
        # this creates a pending request. Auto-approve via mally to get isil seated.
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/request_slot",
                          headers=_hdr(isil_token), timeout=20)
        assert r.status_code == 200, r.text
        body = r.json()
        if body.get("seated"):
            assert body["slot"]["kind"] == "model"
            return
        assert body.get("pending") is True
        req_id = body["request_id"]
        # mally approves via her admin session (need mally_token)
        # Simpler: seat via DB helper — direct approve using mally credentials
        # Re-login mally here since fixture is module-scoped and available above via decorator
        # But this test only has isil_token param — use the global mally login inline.
        mr = requests.post(f"{BASE_URL}/api/model/auth/login",
                          json={"email": MALLY_EMAIL, "password": MALLY_PASS}, timeout=20)
        mtok = mr.json()["token"]
        ar = requests.post(
            f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/slot_requests/{req_id}/approve",
            headers=_hdr(mtok), timeout=20)
        assert ar.status_code == 200, ar.text
        assert ar.json()["slot"]["kind"] == "model"

    def test_13_gift_rose_split_50_25_25(self, user_token, mally_token, isil_id, db):
        earn_before = _get_mb_earn(mally_token)
        isil_before = _get_isil_total(db, isil_id)
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/gift",
                          json={"gift_id": "rose", "to_model_id": isil_id},
                          headers=_hdr(user_token), timeout=20)
        assert r.status_code == 200, r.text
        earn_after = _get_mb_earn(mally_token)
        isil_after = _get_isil_total(db, isil_id)
        # rose cost=10 → mb-admin=int(10*0.25)=2, isil=int(10*0.5)=5
        assert earn_after - earn_before == 2, f"mb-admin +{earn_after - earn_before}"
        assert isil_after - isil_before == 5, f"isil +{isil_after - isil_before}"

    def test_14_invite_private_creates_discounted_call(self, user_token, isil_id, mally_id, db):
        coins_before = _get_user_coins(user_token)
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/invite_private/{isil_id}",
                          headers=_hdr(user_token), timeout=20)
        assert r.status_code == 200, r.text
        data = r.json()
        assert "call_id" in data and "agora" in data
        pytest.call_id = data["call_id"]
        # Verify call doc
        r2 = requests.get(f"{BASE_URL}/api/calls/{data['call_id']}", headers=_hdr(user_token), timeout=20)
        assert r2.status_code == 200, r2.text
        call = r2.json()
        assert call["rate_per_min"] == 40
        assert call["full_rate_per_min"] == 120
        assert call["discount_seconds"] == 180
        assert call["coins_billed"] == 40
        assert call["mb_admin_id"] == mally_id
        # User coins -40
        coins_after = _get_user_coins(user_token)
        assert coins_before - coins_after == 40, f"drop {coins_before}->{coins_after}"
        # Isil's model slot released
        async def _slot_check():
            s = await db.multi_beam_slots.find_one({"room_id": ROOM_ID, "occupant_id": isil_id, "kind": "model"})
            return s
        assert _run(_slot_check()) is None, "isil model slot should have been released"

    def test_15_model_decline_refunds(self, user_token, isil_token):
        call_id = getattr(pytest, "call_id", None)
        assert call_id, "call_id missing from previous test"
        coins_before = _get_user_coins(user_token)
        r = requests.post(f"{BASE_URL}/api/model/calls/{call_id}/decline",
                          headers=_hdr(isil_token), timeout=20)
        assert r.status_code == 200, r.text
        body = r.json()
        assert body.get("declined") is True
        assert body.get("refunded") == 40, body
        coins_after = _get_user_coins(user_token)
        assert coins_after - coins_before == 40, f"refund {coins_before}->{coins_after}"


# ============================================================
# PHASE 3 — Admin reject kicks out of slot
# ============================================================
class TestRejectKicks:
    def test_20_reject_kicks_admin_slot(self, admin_token, mally_id, mally_token, db):
        # confirm slot exists first
        async def _slot():
            return await db.multi_beam_slots.find_one({"room_id": ROOM_ID, "kind": "admin", "occupant_id": mally_id})
        assert _run(_slot()) is not None, "Mally should be seated as admin before reject test"

        r = requests.post(f"{BASE_URL}/api/admin/mb_admin/applications/{mally_id}/reject",
                          json={"reason": "test reject"},
                          headers=_hdr(admin_token), timeout=20)
        assert r.status_code == 200, r.text
        assert r.json() == {"rejected": True}

        # status should be rejected + reject_reason set
        s = requests.get(f"{BASE_URL}/api/model/mb_admin/status", headers=_hdr(mally_token), timeout=20).json()
        assert s["status"] == "rejected"
        assert s["reject_reason"] == "test reject"

        # slot must be gone
        assert _run(_slot()) is None, "Mally should have been kicked out of admin slot on reject"


# ============================================================
# PHASE 4 — FALLBACK: no mb-admin present
# ============================================================
class TestFallbackNoMBAdmin:
    def test_30_host_claim_no_admin_100pct_system(self, user_token, db, mally_token):
        # Now that Mally is rejected the admin slot is empty. Fallback path.
        # Snapshot mally mb-earnings (should NOT change — she's not admin anymore).
        earn_before = _get_mb_earn(mally_token)  # will still return earnings on model doc
        coins_before = _get_user_coins(user_token)
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/claim",
                          json={"kind": "host"},
                          headers=_hdr(user_token), timeout=20)
        assert r.status_code == 200, r.text
        coins_after = _get_user_coins(user_token)
        assert coins_before - coins_after == 200
        # Ledger check: system_share=200, mb_admin_share=0
        async def _ledger():
            return await db.mb_revenue_ledger.find_one({"room_id": ROOM_ID, "kind": "host_claim"},
                                                       sort=[("created_at", -1)])
        row = _run(_ledger())
        assert row is not None
        assert row["mb_admin_share"] == 0
        assert row["system_share"] == 200
        assert row.get("mb_admin_id") is None
        # Mally earnings unchanged
        assert _get_mb_earn(mally_token) == earn_before

    def test_31_gift_no_admin_50_50(self, user_token, isil_token, isil_id, db, mally_token):
        # Have isil re-claim model slot. Since Mally is rejected, no mb-admin → legacy /claim ok.
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/claim",
                          json={"kind": "model"},
                          headers=_hdr(isil_token), timeout=20)
        if r.status_code == 409:
            # Already seated from earlier test — ok
            pass
        else:
            assert r.status_code == 200, r.text

        earn_before = _get_mb_earn(mally_token)
        isil_before = _get_isil_total(db, isil_id)
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/gift",
                          json={"gift_id": "rose", "to_model_id": isil_id},
                          headers=_hdr(user_token), timeout=20)
        assert r.status_code == 200, r.text
        assert _get_mb_earn(mally_token) == earn_before, "mb-admin earnings must NOT change when no admin seated"
        assert _get_isil_total(db, isil_id) - isil_before == 5  # 50% of 10
