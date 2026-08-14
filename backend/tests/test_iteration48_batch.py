"""Iteration 48 — Msg 1063 8-bug batch backend validation.

Focus:
  1. MB Admin busy state: claiming admin sets is_busy=True → /api/calls/start returns 409.
     After leaving, mally's is_busy clears.
  2. MB Admin ban of a seated MODEL kicks the model off stage (slot deleted).
  3. MB Admin mute + unmute round-trip removes the mute row (bans/mutes endpoints).
  4. Model unmute in Live returns success (already covered in iter-47 — regression only).
  5. Security regression: /api/models/live/all and /api/models don't leak sensitive fields.
"""
import os
import time
import requests
import pytest
from motor.motor_asyncio import AsyncIOMotorClient
import asyncio

BASE = os.environ["REACT_APP_BACKEND_URL"].rstrip("/")
MONGO_URL = os.environ.get("MONGO_URL", "mongodb://localhost:27017")
DB_NAME = os.environ.get("DB_NAME", "test_database")
ROOM_ID = "multi-beam-1"


def _login_user(email, password):
    r = requests.post(f"{BASE}/api/auth/login", json={"email": email, "password": password})
    assert r.status_code == 200, r.text
    return r.json()


def _login_model(email, password):
    r = requests.post(f"{BASE}/api/model/auth/login", json={"email": email, "password": password})
    assert r.status_code == 200, r.text
    return r.json()


def _auth(token):
    return {"Authorization": f"Bearer {token}"}


async def _reset_mally_live():
    """Ensure mally.is_live=False + is_busy=False before tests start."""
    client = AsyncIOMotorClient(MONGO_URL)
    db = client[DB_NAME]
    await db.models.update_one(
        {"email": "mally@gomeet.com"},
        {"$set": {"is_live": False, "is_busy": False}},
    )
    # Also clean any admin slot mally may still occupy in ROOM_ID
    await db.multi_beam_slots.delete_many({"room_id": ROOM_ID})
    client.close()


@pytest.fixture(scope="module", autouse=True)
def reset_state():
    asyncio.get_event_loop().run_until_complete(_reset_mally_live())
    yield
    # Best-effort cleanup after
    try:
        asyncio.get_event_loop().run_until_complete(_reset_mally_live())
    except Exception:
        pass


@pytest.fixture(scope="module")
def demo():
    return _login_user("demo@gomeet.com", "Demo@123")


@pytest.fixture(scope="module")
def mally():
    return _login_model("mally@gomeet.com", "Model@123")


@pytest.fixture(scope="module")
def bebel():
    return _login_model("bebel@gomeet.com", "Model@123")


@pytest.fixture(scope="module")
def isil():
    return _login_model("isil@gomeet.com", "Model@123")


def _mally_id(mally):
    return mally["model"]["id"] if "model" in mally else mally.get("id")


def _bebel_id(bebel):
    if "model" in bebel:
        return bebel["model"]["id"]
    me = requests.get(f"{BASE}/api/model/me", headers=_auth(bebel["token"]))
    return me.json()["id"]


# -------- 5. Security regression -----------------------------------
def test_models_live_all_no_leak(demo):
    r = requests.get(f"{BASE}/api/models/live/all", headers=_auth(demo["token"]))
    assert r.status_code == 200, r.text
    for m in r.json():
        assert "password_hash" not in m
        assert "login_email" not in m


def test_models_list_no_leak(demo):
    r = requests.get(f"{BASE}/api/models", headers=_auth(demo["token"]))
    assert r.status_code == 200, r.text
    data = r.json()
    items = data if isinstance(data, list) else data.get("items", data.get("models", []))
    for m in items:
        assert "password_hash" not in m, f"leak: {m}"
        assert "login_email" not in m, f"leak: {m}"


# -------- 1. MB Admin busy state → 409 on /api/calls/start -----------
def test_mb_admin_claim_sets_busy_and_leave_clears(demo, mally):
    mally_id = _mally_id(mally)

    # Baseline: try to start a call BEFORE claim. Should NOT be 409 (busy).
    pre = requests.post(
        f"{BASE}/api/calls/start",
        json={"model_id": mally_id, "type": "video"},
        headers=_auth(demo["token"]),
    )
    # It's OK to fail for other reasons (402 balance, 400 not friend, etc.) but must not be 409 busy.
    if pre.status_code == 409:
        # Baseline is dirty — attempt to release mally
        requests.post(f"{BASE}/api/multi_beam/rooms/{ROOM_ID}/mod/end_stream", headers=_auth(mally["token"]))
        asyncio.get_event_loop().run_until_complete(_reset_mally_live())
        pre = requests.post(
            f"{BASE}/api/calls/start",
            json={"model_id": mally_id, "type": "video"},
            headers=_auth(demo["token"]),
        )
    assert pre.status_code != 409 or "in another call" not in pre.text.lower(), \
        f"baseline pre-claim already busy: {pre.status_code} {pre.text}"

    # Claim admin
    r = requests.post(
        f"{BASE}/api/multi_beam/rooms/{ROOM_ID}/claim",
        json={"kind": "admin"},
        headers=_auth(mally["token"]),
    )
    if r.status_code == 409:
        requests.post(f"{BASE}/api/multi_beam/rooms/{ROOM_ID}/mod/end_stream", headers=_auth(mally["token"]))
        r = requests.post(
            f"{BASE}/api/multi_beam/rooms/{ROOM_ID}/claim",
            json={"kind": "admin"},
            headers=_auth(mally["token"]),
        )
    assert r.status_code == 200, r.text

    time.sleep(0.5)  # allow WS + DB write to settle

    # Now demo starting a call should return 409 with "in another call"
    dur = requests.post(
        f"{BASE}/api/calls/start",
        json={"model_id": mally_id, "type": "video"},
        headers=_auth(demo["token"]),
    )
    assert dur.status_code == 409, f"expected 409 busy, got {dur.status_code} {dur.text}"
    assert "in another call" in dur.text.lower(), dur.text

    # Mally leaves → is_busy clears
    lv = requests.post(f"{BASE}/api/multi_beam/rooms/{ROOM_ID}/leave", headers=_auth(mally["token"]))
    assert lv.status_code == 200, lv.text
    time.sleep(0.5)

    # Now /api/calls/start should not be 409-busy anymore
    post = requests.post(
        f"{BASE}/api/calls/start",
        json={"model_id": mally_id, "type": "video"},
        headers=_auth(demo["token"]),
    )
    if post.status_code == 409:
        assert "in another call" not in post.text.lower(), \
            f"is_busy did not clear on leave: {post.text}"


# -------- 2. MB Admin BAN a seated MODEL kicks off stage -------------
def test_mb_admin_ban_seated_model_kicks_slot(mally, bebel):
    mally_id = _mally_id(mally)
    bebel_id = _bebel_id(bebel)

    # Fresh admin claim
    r = requests.post(
        f"{BASE}/api/multi_beam/rooms/{ROOM_ID}/claim",
        json={"kind": "admin"},
        headers=_auth(mally["token"]),
    )
    if r.status_code == 409:
        requests.post(f"{BASE}/api/multi_beam/rooms/{ROOM_ID}/mod/end_stream", headers=_auth(mally["token"]))
        r = requests.post(
            f"{BASE}/api/multi_beam/rooms/{ROOM_ID}/claim",
            json={"kind": "admin"},
            headers=_auth(mally["token"]),
        )
    assert r.status_code == 200, r.text

    # bebel requests slot
    rs = requests.post(f"{BASE}/api/multi_beam/rooms/{ROOM_ID}/request_slot", headers=_auth(bebel["token"]))
    assert rs.status_code == 200, rs.text
    rs_data = rs.json()
    if rs_data.get("pending"):
        req_id = rs_data["request_id"]
        ap = requests.post(
            f"{BASE}/api/multi_beam/rooms/{ROOM_ID}/slot_requests/{req_id}/approve",
            headers=_auth(mally["token"]),
        )
        assert ap.status_code == 200, ap.text

    time.sleep(0.3)

    # Verify bebel seated
    room = requests.get(f"{BASE}/api/multi_beam/rooms/{ROOM_ID}", headers=_auth(mally["token"]))
    assert room.status_code == 200
    slots = room.json().get("slots", [])
    seated = [s for s in slots if s.get("occupant_id") == bebel_id]
    assert seated, f"bebel not seated after request_slot/approve: {slots}"

    # Mally bans bebel
    ban = requests.post(
        f"{BASE}/api/multi_beam/rooms/{ROOM_ID}/mod/ban_user/{bebel_id}",
        json={"reason": "test"},
        headers=_auth(mally["token"]),
    )
    assert ban.status_code == 200, ban.text
    body = ban.json()
    assert body.get("banned") is True, body
    assert body.get("kicked_slot") is True, f"kicked_slot expected True: {body}"

    # Verify bebel no longer seated
    room2 = requests.get(f"{BASE}/api/multi_beam/rooms/{ROOM_ID}", headers=_auth(mally["token"]))
    slots2 = room2.json().get("slots", [])
    still_seated = [s for s in slots2 if s.get("occupant_id") == bebel_id]
    assert not still_seated, f"bebel still seated after ban: {slots2}"

    # Cleanup
    requests.post(f"{BASE}/api/multi_beam/rooms/{ROOM_ID}/mod/unban_user/{bebel_id}", headers=_auth(mally["token"]))
    requests.post(f"{BASE}/api/multi_beam/rooms/{ROOM_ID}/mod/end_stream", headers=_auth(mally["token"]))


# -------- 3. MB Admin mute + unmute — no lingering mute row ---------
def test_mb_admin_mute_unmute_cycle(demo, mally):
    # Re-claim
    r = requests.post(
        f"{BASE}/api/multi_beam/rooms/{ROOM_ID}/claim",
        json={"kind": "admin"},
        headers=_auth(mally["token"]),
    )
    if r.status_code == 409:
        requests.post(f"{BASE}/api/multi_beam/rooms/{ROOM_ID}/mod/end_stream", headers=_auth(mally["token"]))
        r = requests.post(
            f"{BASE}/api/multi_beam/rooms/{ROOM_ID}/claim",
            json={"kind": "admin"},
            headers=_auth(mally["token"]),
        )
    assert r.status_code == 200, r.text

    demo_id = demo["user"]["id"]
    m1 = requests.post(f"{BASE}/api/multi_beam/rooms/{ROOM_ID}/mod/mute_user/{demo_id}", headers=_auth(mally["token"]))
    assert m1.status_code == 200 and m1.json().get("muted") is True, m1.text

    u1 = requests.post(f"{BASE}/api/multi_beam/rooms/{ROOM_ID}/mod/unmute_user/{demo_id}", headers=_auth(mally["token"]))
    assert u1.status_code == 200 and u1.json().get("unmuted") is True, u1.text

    # Verify no lingering row via DB
    async def _check():
        client = AsyncIOMotorClient(MONGO_URL)
        db = client[DB_NAME]
        n = await db.mb_room_mutes.count_documents({"room_id": ROOM_ID, "user_id": demo_id})
        client.close()
        return n

    n = asyncio.get_event_loop().run_until_complete(_check())
    assert n == 0, f"mute row still present after unmute: count={n}"

    # cleanup
    requests.post(f"{BASE}/api/multi_beam/rooms/{ROOM_ID}/mod/end_stream", headers=_auth(mally["token"]))


# -------- 4. Model unmute in Live regression -------------------------
def test_model_live_mute_unmute(demo, isil):
    r = requests.post(f"{BASE}/api/model/live/toggle", headers=_auth(isil["token"]))
    assert r.status_code == 200
    if not r.json().get("is_live"):
        r = requests.post(f"{BASE}/api/model/live/toggle", headers=_auth(isil["token"]))
    me = requests.get(f"{BASE}/api/model/me", headers=_auth(isil["token"]))
    model_id = me.json()["id"]

    requests.post(f"{BASE}/api/live/{model_id}/join", headers=_auth(demo["token"]))
    demo_id = demo["user"]["id"]
    m1 = requests.post(f"{BASE}/api/model/live/mute_user/{demo_id}", headers=_auth(isil["token"]))
    assert m1.status_code == 200, m1.text
    u1 = requests.post(f"{BASE}/api/model/live/unmute_user/{demo_id}", headers=_auth(isil["token"]))
    assert u1.status_code == 200, u1.text
    # cleanup: end live
    requests.post(f"{BASE}/api/model/live/toggle", headers=_auth(isil["token"]))
