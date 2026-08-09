"""Iter-28 backend tests: Multi-beam moderation (bans, mutes, kicks, force_mute),
gift-to-admin split, and per-slot agora publisher creds on GET /rooms/{id}.

Runs SERIALLY (do not use xdist). State cleanup in module-scoped autouse fixture.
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

USER_EMAIL = "demo@gomeet.com";  USER_PASS  = "Demo@123"
MALLY_EMAIL = "mally@gomeet.com"; MALLY_PASS = "Model@123"
ISIL_EMAIL = "isil@gomeet.com";  ISIL_PASS  = "Model@123"
BEBEL_EMAIL = "bebel@gomeet.com"; BEBEL_PASS = "Model@123"
ADMIN_EMAIL = "admin@gomeet.com"; ADMIN_PASS = "Admin@123"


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
        # Pre-approve Mally as mb-admin
        await db.models.update_one(
            {"login_email": MALLY_EMAIL},
            {"$set": {
                "mb_admin_status": "approved",
                "mb_admin_earnings_coins": 0,
            }},
        )
        # Reset bebel/isil
        for e in (ISIL_EMAIL, BEBEL_EMAIL):
            await db.models.update_one(
                {"login_email": e},
                {"$set": {"mb_admin_status": None, "mb_admin_earnings_coins": 0}},
            )
        u = await db.users.find_one({"email": USER_EMAIL}, {"coins": 1})
        if not u or u.get("coins", 0) < 2000:
            await db.users.update_one({"email": USER_EMAIL}, {"$inc": {"coins": 5000}})
    _run(_reset())
    yield
    async def _teardown():
        await db.multi_beam_slots.delete_many({})
        await db.mb_slot_requests.delete_many({})
        await db.mb_room_bans.delete_many({})
        await db.mb_room_mutes.delete_many({})
        await db.models.update_one(
            {"login_email": MALLY_EMAIL},
            {"$set": {"mb_admin_status": None, "mb_admin_earnings_coins": 0}},
        )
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
@pytest.fixture(scope="module")
def bebel_token(): return _login(BEBEL_EMAIL, BEBEL_PASS, "/api/model/auth/login")


def _mid(db, email):
    async def _f():
        m = await db.models.find_one({"login_email": email}, {"id": 1})
        return m["id"]
    return _run(_f())


def _uid(db, email):
    async def _f():
        u = await db.users.find_one({"email": email}, {"id": 1})
        return u["id"]
    return _run(_f())


@pytest.fixture(scope="module")
def mally_id(db): return _mid(db, MALLY_EMAIL)
@pytest.fixture(scope="module")
def isil_id(db): return _mid(db, ISIL_EMAIL)
@pytest.fixture(scope="module")
def demo_id(db): return _uid(db, USER_EMAIL)


def _seat_mally_admin(mally_token):
    r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/claim",
                      json={"kind": "admin"}, headers=_hdr(mally_token), timeout=20)
    assert r.status_code == 200, r.text


def _seat_isil_model(isil_token, mally_token):
    """Request slot as isil then approve as mally."""
    r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/request_slot",
                      headers=_hdr(isil_token), timeout=20)
    assert r.status_code == 200, r.text
    body = r.json()
    if body.get("seated"):
        return
    req_id = body["request_id"]
    ar = requests.post(
        f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/slot_requests/{req_id}/approve",
        headers=_hdr(mally_token), timeout=20)
    assert ar.status_code == 200, ar.text


# ============================================================
# PHASE 1 — Seat setup + Agora per-slot creds
# ============================================================
class TestSetupAndAgora:
    def test_01_mally_claims_admin(self, mally_token):
        _seat_mally_admin(mally_token)

    def test_02_agora_present_for_seated_admin(self, mally_token):
        r = requests.get(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}",
                         headers=_hdr(mally_token), timeout=20)
        assert r.status_code == 200, r.text
        slots = r.json()["slots"]
        admin_slot = next((s for s in slots if s["kind"] == "admin"), None)
        assert admin_slot is not None
        assert "agora" in admin_slot
        assert admin_slot["agora"].get("token")
        assert admin_slot["agora"].get("app_id")
        assert admin_slot["agora"].get("uid")
        assert admin_slot["agora"].get("channel")

    def test_03_agora_hidden_from_non_occupant(self, user_token):
        # Demo user calls the same room — should NOT get agora on the admin slot
        r = requests.get(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}",
                         headers=_hdr(user_token), timeout=20)
        assert r.status_code == 200, r.text
        slots = r.json()["slots"]
        admin_slot = next((s for s in slots if s["kind"] == "admin"), None)
        assert admin_slot is not None
        assert "agora" not in admin_slot, "non-occupant must not see agora publisher creds"

    def test_04_isil_seated_via_request_flow(self, isil_token, mally_token):
        _seat_isil_model(isil_token, mally_token)


# ============================================================
# PHASE 2 — Gift to admin
# ============================================================
class TestGiftToAdmin:
    def test_10_gift_rose_to_mally_admin(self, user_token, mally_token, mally_id, db):
        # Snapshot mb_admin_earnings_coins
        async def _fetch():
            m = await db.models.find_one({"id": mally_id}, {"mb_admin_earnings_coins": 1, "total_earnings_coins": 1})
            return m.get("mb_admin_earnings_coins", 0), m.get("total_earnings_coins", 0)
        before_admin, before_total = _run(_fetch())
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/gift",
                          json={"gift_id": "rose", "to_model_id": mally_id},
                          headers=_hdr(user_token), timeout=20)
        assert r.status_code == 200, r.text
        assert r.json()["ok"] is True
        after_admin, after_total = _run(_fetch())
        # rose=10 → mb_admin +5 (50%), total_earnings +5
        assert after_admin - before_admin == 5, f"admin earn delta {after_admin - before_admin}"
        assert after_total - before_total == 5, f"total earn delta {after_total - before_total}"


# ============================================================
# PHASE 3 — Moderation: force_mute + kick_model
# ============================================================
class TestModerationSelfRestricted:
    def test_20_non_admin_forbidden(self, isil_token, mally_id):
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/mod/kick_model/{mally_id}",
                          headers=_hdr(isil_token), timeout=20)
        assert r.status_code == 403, r.text

    def test_21_non_admin_ban_forbidden(self, isil_token, demo_id):
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/mod/ban_user/{demo_id}",
                          json={"reason": "x"}, headers=_hdr(isil_token), timeout=20)
        assert r.status_code == 403

    def test_22_non_admin_mute_forbidden(self, isil_token, demo_id):
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/mod/mute_user/{demo_id}",
                          headers=_hdr(isil_token), timeout=20)
        assert r.status_code == 403

    def test_23_non_admin_force_mute_forbidden(self, isil_token, mally_id):
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/mod/force_mute/{mally_id}",
                          headers=_hdr(isil_token), timeout=20)
        assert r.status_code == 403

    def test_24_non_admin_list_bans_forbidden(self, isil_token):
        r = requests.get(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/mod/bans",
                         headers=_hdr(isil_token), timeout=20)
        assert r.status_code == 403


class TestForceMute:
    def test_30_force_mute_isil(self, mally_token, isil_id):
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/mod/force_mute/{isil_id}",
                          headers=_hdr(mally_token), timeout=20)
        assert r.status_code == 200, r.text
        assert r.json()["ok"] is True


# ============================================================
# PHASE 4 — Ban user: chat/gift/host-claim/invite_private all 403
# ============================================================
class TestBanUserFlow:
    def test_40_demo_can_chat_initially(self, user_token):
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/chat",
                          json={"text": "TEST_ hello"},
                          headers=_hdr(user_token), timeout=20)
        assert r.status_code == 200, r.text

    def test_41_mally_bans_demo(self, mally_token, demo_id):
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/mod/ban_user/{demo_id}",
                          json={"reason": "spam"},
                          headers=_hdr(mally_token), timeout=20)
        assert r.status_code == 200, r.text
        assert r.json()["banned"] is True

    def test_42_demo_chat_forbidden_after_ban(self, user_token):
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/chat",
                          json={"text": "TEST_ banned msg"},
                          headers=_hdr(user_token), timeout=20)
        assert r.status_code == 403, r.text

    def test_43_demo_gift_forbidden(self, user_token, isil_id):
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/gift",
                          json={"gift_id": "rose", "to_model_id": isil_id},
                          headers=_hdr(user_token), timeout=20)
        assert r.status_code == 403, r.text

    def test_44_demo_host_claim_forbidden(self, user_token):
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/claim",
                          json={"kind": "host"},
                          headers=_hdr(user_token), timeout=20)
        assert r.status_code == 403, r.text

    def test_45_demo_invite_private_forbidden(self, user_token, isil_id):
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/invite_private/{isil_id}",
                          headers=_hdr(user_token), timeout=20)
        assert r.status_code == 403, r.text

    def test_46_list_bans_shows_demo(self, mally_token, demo_id):
        r = requests.get(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/mod/bans",
                         headers=_hdr(mally_token), timeout=20)
        assert r.status_code == 200, r.text
        rows = r.json()
        assert any(x["user_id"] == demo_id for x in rows), rows

    def test_47_unban_demo(self, mally_token, user_token, demo_id):
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/mod/unban_user/{demo_id}",
                          headers=_hdr(mally_token), timeout=20)
        assert r.status_code == 200, r.text
        # Chat now works
        r2 = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/chat",
                           json={"text": "TEST_ back"},
                           headers=_hdr(user_token), timeout=20)
        assert r2.status_code == 200, r2.text


# ============================================================
# PHASE 5 — Mute user: chat 403 but gift still ok
# ============================================================
class TestMuteUserFlow:
    def test_50_mute_demo(self, mally_token, demo_id):
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/mod/mute_user/{demo_id}",
                          headers=_hdr(mally_token), timeout=20)
        assert r.status_code == 200
        assert r.json()["muted"] is True

    def test_51_demo_chat_forbidden(self, user_token):
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/chat",
                          json={"text": "TEST_ muted"},
                          headers=_hdr(user_token), timeout=20)
        assert r.status_code == 403

    def test_52_demo_gift_still_works_when_muted(self, user_token, isil_id):
        # Need isil still seated. If she got kicked earlier, reseat.
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/gift",
                          json={"gift_id": "rose", "to_model_id": isil_id},
                          headers=_hdr(user_token), timeout=20)
        assert r.status_code == 200, r.text

    def test_53_unmute(self, mally_token, user_token):
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/mod/unmute_user/{_uid_from_email(USER_EMAIL)}",
                          headers=_hdr(mally_token), timeout=20)
        assert r.status_code == 200
        r2 = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/chat",
                           json={"text": "TEST_ unmuted"},
                           headers=_hdr(user_token), timeout=20)
        assert r2.status_code == 200, r2.text


_UID_CACHE = {}
def _uid_from_email(email):
    if email in _UID_CACHE:
        return _UID_CACHE[email]
    c = AsyncIOMotorClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
    async def _f():
        u = await c.users.find_one({"email": email}, {"id": 1})
        return u["id"]
    val = _run(_f())
    _UID_CACHE[email] = val
    return val


# ============================================================
# PHASE 6 — Kick model
# ============================================================
class TestKickModel:
    def test_60_kick_isil(self, mally_token, isil_id, db):
        # Ensure isil seated
        async def _has():
            return await db.multi_beam_slots.find_one({"room_id": ROOM_ID, "occupant_id": isil_id, "kind": "model"})
        if _run(_has()) is None:
            _seat_isil_model(_login(ISIL_EMAIL, ISIL_PASS, "/api/model/auth/login"), mally_token)
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/mod/kick_model/{isil_id}",
                          headers=_hdr(mally_token), timeout=20)
        assert r.status_code == 200, r.text
        assert r.json()["kicked"] is True
        assert _run(_has()) is None, "isil slot should be gone after kick"

    def test_61_cannot_kick_self(self, mally_token, mally_id):
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/mod/kick_model/{mally_id}",
                          headers=_hdr(mally_token), timeout=20)
        assert r.status_code == 400

    def test_62_kick_nonexistent_returns_404(self, mally_token, isil_id):
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/mod/kick_model/{isil_id}",
                          headers=_hdr(mally_token), timeout=20)
        assert r.status_code == 404
