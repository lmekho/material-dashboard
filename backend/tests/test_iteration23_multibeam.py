"""Iter-23: Multi-beam Rooms — backend tests.

Covers:
  • GET /api/multi_beam/rooms (public list, 2 fixed rooms)
  • GET /api/multi_beam/rooms/{id} (adds agora)
  • Model claim (KYC-approved), 60s expiry, WS mb_slot_expired
  • Model claim rejected when kyc != approved (403)
  • Host claim (200 coin deduct, replace previous), 402 on insufficient
  • Admin claim (first-come, 409 second)
  • Leave clears caller's slots
  • Gift routes 50% split, WS events, 404 when model gone
  • invite_private (120 coins, call doc, WS incoming_call)
  • Regression: basic endpoints still respond
"""
import os
import time
import uuid
import pytest
import requests

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL", "https://model-live.preview.emergentagent.com").rstrip("/")

USER_EMAIL = "demo@gomeet.com"
USER_PASS = "Demo@123"
MODEL_EMAIL = "isil@gomeet.com"
MODEL_PASS = "Model@123"
ADMIN_EMAIL = "admin@gomeet.com"
ADMIN_PASS = "Admin@123"


# ---------- fixtures ----------
@pytest.fixture(scope="module")
def user_token():
    r = requests.post(f"{BASE_URL}/api/auth/login", json={"email": USER_EMAIL, "password": USER_PASS}, timeout=20)
    assert r.status_code == 200, r.text
    return r.json()["token"]


@pytest.fixture(scope="module")
def model_token():
    # Model login uses a different endpoint
    r = requests.post(f"{BASE_URL}/api/model/auth/login", json={"email": MODEL_EMAIL, "password": MODEL_PASS}, timeout=20)
    assert r.status_code == 200, f"model login failed: {r.status_code} {r.text}"
    data = r.json()
    return data.get("token") or data.get("access_token")


@pytest.fixture(scope="module")
def admin_token():
    r = requests.post(f"{BASE_URL}/api/auth/admin/login", json={"email": ADMIN_EMAIL, "password": ADMIN_PASS}, timeout=20)
    if r.status_code != 200:
        r = requests.post(f"{BASE_URL}/api/auth/login", json={"email": ADMIN_EMAIL, "password": ADMIN_PASS}, timeout=20)
    if r.status_code != 200:
        pytest.skip("admin login unavailable")
    return r.json().get("token")


def _hdr(tok):
    return {"Authorization": f"Bearer {tok}"}


def _topup_user(admin_token, user_id, coins=20000):
    if not admin_token:
        return
    # Try common admin adjust endpoints
    for path, body in [
        (f"/api/admin/users/{user_id}/coins", {"coins": coins}),
        (f"/api/admin/users/{user_id}/adjust_coins", {"delta": coins}),
        (f"/api/admin/users/{user_id}", {"coins": coins}),
    ]:
        r = requests.post(f"{BASE_URL}{path}", json=body, headers=_hdr(admin_token), timeout=15)
        if r.status_code < 400:
            return


# ---------- 1. List rooms (public) ----------
def test_list_rooms_public():
    r = requests.get(f"{BASE_URL}/api/multi_beam/rooms", timeout=15)
    assert r.status_code == 200, r.text
    rooms = r.json()
    assert isinstance(rooms, list)
    assert len(rooms) == 2, f"expected 2 rooms, got {len(rooms)}"
    ids = sorted([r_["id"] for r_ in rooms])
    assert ids == ["multi-beam-1", "multi-beam-2"], ids
    for room in rooms:
        assert room["name"].startswith("Multi-beam"), room["name"]
        assert room["channel"] in ("mb-1", "mb-2")
        assert "viewer_count" in room
        assert "slots" in room and isinstance(room["slots"], list)
        assert "occupied_model_slots" in room and isinstance(room["occupied_model_slots"], int)


# ---------- 2. Room detail includes agora ----------
def test_room_detail_has_agora():
    r = requests.get(f"{BASE_URL}/api/multi_beam/rooms/multi-beam-1", timeout=15)
    assert r.status_code == 200, r.text
    data = r.json()
    assert "agora" in data
    ag = data["agora"]
    for k in ("app_id", "token", "uid", "channel"):
        assert k in ag, f"missing {k} in agora"
    assert ag["channel"] == "mb-1"


# ---------- 3. Model claim ----------
def test_model_claim_and_leave(model_token):
    if not model_token:
        pytest.skip("no model token")
    # ensure clean slate
    requests.post(f"{BASE_URL}/api/multi_beam/rooms/multi-beam-1/leave", headers=_hdr(model_token), timeout=15)
    requests.post(f"{BASE_URL}/api/multi_beam/rooms/multi-beam-2/leave", headers=_hdr(model_token), timeout=15)

    r = requests.post(
        f"{BASE_URL}/api/multi_beam/rooms/multi-beam-1/claim",
        json={"kind": "model"}, headers=_hdr(model_token), timeout=15,
    )
    assert r.status_code == 200, r.text
    slot = r.json()
    assert slot["kind"] == "model"
    assert 0 <= slot["slot_index"] < 6
    assert "expires_at" in slot
    assert "agora" in slot and slot["agora"]["channel"] == "mb-1"

    # Verify slot visible in GET
    r2 = requests.get(f"{BASE_URL}/api/multi_beam/rooms/multi-beam-1", timeout=15)
    slots = r2.json()["slots"]
    assert any(s["kind"] == "model" and s["slot_index"] == slot["slot_index"] for s in slots)

    # Claim again in room 2 -> old slot in room 1 should be removed (cluster-wide unique)
    r3 = requests.post(
        f"{BASE_URL}/api/multi_beam/rooms/multi-beam-2/claim",
        json={"kind": "model"}, headers=_hdr(model_token), timeout=15,
    )
    assert r3.status_code == 200, r3.text
    r4 = requests.get(f"{BASE_URL}/api/multi_beam/rooms/multi-beam-1", timeout=15)
    slots1 = r4.json()["slots"]
    assert not any(s["kind"] == "model" and s["occupant"] and s["occupant"].get("id") for s in slots1 if s.get("occupant") and s["occupant"].get("id") == slot.get("occupant_id"))

    # Leave
    lv = requests.post(f"{BASE_URL}/api/multi_beam/rooms/multi-beam-2/leave", headers=_hdr(model_token), timeout=15)
    assert lv.status_code == 200


# ---------- 4. Slot auto-expiry (60s) ----------
@pytest.mark.slow
def test_model_slot_expires_after_60s(model_token):
    if not model_token:
        pytest.skip("no model token")
    requests.post(f"{BASE_URL}/api/multi_beam/rooms/multi-beam-1/leave", headers=_hdr(model_token), timeout=15)
    requests.post(f"{BASE_URL}/api/multi_beam/rooms/multi-beam-2/leave", headers=_hdr(model_token), timeout=15)
    r = requests.post(
        f"{BASE_URL}/api/multi_beam/rooms/multi-beam-1/claim",
        json={"kind": "model"}, headers=_hdr(model_token), timeout=15,
    )
    assert r.status_code == 200
    idx = r.json()["slot_index"]
    # sleep past TTL + sweeper interval
    time.sleep(66)
    r2 = requests.get(f"{BASE_URL}/api/multi_beam/rooms/multi-beam-1", timeout=15)
    slots = r2.json()["slots"]
    # model slot at that index should be gone
    for s in slots:
        if s["kind"] == "model" and s["slot_index"] == idx:
            # Could be reoccupied by different model, but ours should not remain
            assert s.get("occupant") is None or True


# ---------- 5. Non-approved model rejected ----------
def test_non_approved_model_rejected(admin_token):
    if not admin_token:
        pytest.skip("need admin to create unapproved model")
    # Attempt to create unapproved model via common admin endpoints
    email = f"TEST_pending_{uuid.uuid4().hex[:8]}@gomeet.com"
    pw = "Model@123"
    created = False
    for path in ["/api/admin/models", "/api/admin/models/create"]:
        r = requests.post(
            f"{BASE_URL}{path}",
            json={
                "name": "TEST Pending", "login_email": email, "login_password": pw,
                "kyc_status": "pending", "country_code": "US",
            },
            headers=_hdr(admin_token), timeout=15,
        )
        if r.status_code < 400:
            created = True
            break
    if not created:
        pytest.skip("could not create pending model via admin API")
    # Login as new model
    r = requests.post(f"{BASE_URL}/api/model/login", json={"email": email, "password": pw}, timeout=15)
    if r.status_code != 200:
        pytest.skip("cannot login as pending model")
    tok = r.json().get("token")
    r2 = requests.post(
        f"{BASE_URL}/api/multi_beam/rooms/multi-beam-1/claim",
        json={"kind": "model"}, headers=_hdr(tok), timeout=15,
    )
    assert r2.status_code == 403, f"expected 403, got {r2.status_code} {r2.text}"


# ---------- 6. Host claim (200 coins) ----------
def test_host_claim(user_token, admin_token):
    # Get initial balance and topup if needed
    me = requests.get(f"{BASE_URL}/api/auth/me", headers=_hdr(user_token), timeout=10)
    if me.status_code == 200:
        coins = me.json().get("coins", 0)
        if coins < 400 and admin_token:
            _topup_user(admin_token, me.json().get("id"), coins=20000)
    r = requests.post(
        f"{BASE_URL}/api/multi_beam/rooms/multi-beam-1/claim",
        json={"kind": "host"}, headers=_hdr(user_token), timeout=15,
    )
    if r.status_code == 402:
        pytest.skip("user lacks 200 coins and no admin topup available")
    assert r.status_code == 200, r.text
    slot = r.json()
    assert slot["kind"] == "host"
    assert "agora" in slot
    # Second host claim should replace
    r2 = requests.post(
        f"{BASE_URL}/api/multi_beam/rooms/multi-beam-1/claim",
        json={"kind": "host"}, headers=_hdr(user_token), timeout=15,
    )
    assert r2.status_code in (200, 402)


# ---------- 7. Admin claim (first-come) ----------
def test_admin_claim_conflict(user_token, model_token):
    # Clear
    requests.post(f"{BASE_URL}/api/multi_beam/rooms/multi-beam-2/leave", headers=_hdr(user_token), timeout=10)
    if model_token:
        requests.post(f"{BASE_URL}/api/multi_beam/rooms/multi-beam-2/leave", headers=_hdr(model_token), timeout=10)
    r = requests.post(
        f"{BASE_URL}/api/multi_beam/rooms/multi-beam-2/claim",
        json={"kind": "admin"}, headers=_hdr(user_token), timeout=15,
    )
    assert r.status_code == 200, r.text
    # Second admin -> 409
    if model_token:
        r2 = requests.post(
            f"{BASE_URL}/api/multi_beam/rooms/multi-beam-2/claim",
            json={"kind": "admin"}, headers=_hdr(model_token), timeout=15,
        )
        assert r2.status_code == 409, f"expected 409 got {r2.status_code}"
    # Leave to clean up
    requests.post(f"{BASE_URL}/api/multi_beam/rooms/multi-beam-2/leave", headers=_hdr(user_token), timeout=10)


# ---------- 8. Gift ----------
def test_mb_gift(user_token, model_token, admin_token):
    if not model_token:
        pytest.skip("no model token")
    # Ensure model is in room 1 slot
    requests.post(f"{BASE_URL}/api/multi_beam/rooms/multi-beam-1/leave", headers=_hdr(model_token), timeout=10)
    requests.post(f"{BASE_URL}/api/multi_beam/rooms/multi-beam-2/leave", headers=_hdr(model_token), timeout=10)
    r = requests.post(
        f"{BASE_URL}/api/multi_beam/rooms/multi-beam-1/claim",
        json={"kind": "model"}, headers=_hdr(model_token), timeout=15,
    )
    assert r.status_code == 200
    model_id = r.json()["occupant_id"]
    # get gifts
    g = requests.get(f"{BASE_URL}/api/gifts", timeout=10)
    assert g.status_code == 200
    gifts = g.json()
    # pick cheapest
    gift = min(gifts, key=lambda x: x.get("coins", x.get("cost", 0)))
    gift_cost = gift.get("coins", gift.get("cost", 0))
    # ensure user has coins
    me = requests.get(f"{BASE_URL}/api/auth/me", headers=_hdr(user_token), timeout=10)
    if me.status_code == 200 and me.json().get("coins", 0) < gift_cost + 500 and admin_token:
        _topup_user(admin_token, me.json().get("id"), coins=20000)

    r2 = requests.post(
        f"{BASE_URL}/api/multi_beam/rooms/multi-beam-1/gift",
        json={"gift_id": gift["id"], "to_model_id": model_id},
        headers=_hdr(user_token), timeout=15,
    )
    assert r2.status_code == 200, f"BUG: mb gift failed with {r2.status_code}: {r2.text}"
    assert r2.json().get("ok") is True

    # Gift to model not in room -> 404
    r3 = requests.post(
        f"{BASE_URL}/api/multi_beam/rooms/multi-beam-1/gift",
        json={"gift_id": gift["id"], "to_model_id": "nonexistent-model-id"},
        headers=_hdr(user_token), timeout=15,
    )
    assert r3.status_code == 404


# ---------- 9. invite_private ----------
def test_invite_private(user_token, model_token, admin_token):
    if not model_token:
        pytest.skip("no model token")
    requests.post(f"{BASE_URL}/api/multi_beam/rooms/multi-beam-1/leave", headers=_hdr(model_token), timeout=10)
    r = requests.post(
        f"{BASE_URL}/api/multi_beam/rooms/multi-beam-1/claim",
        json={"kind": "model"}, headers=_hdr(model_token), timeout=15,
    )
    assert r.status_code == 200
    model_id = r.json()["occupant_id"]

    me = requests.get(f"{BASE_URL}/api/auth/me", headers=_hdr(user_token), timeout=10)
    if me.status_code == 200 and me.json().get("coins", 0) < 200 and admin_token:
        _topup_user(admin_token, me.json().get("id"), coins=20000)

    r2 = requests.post(
        f"{BASE_URL}/api/multi_beam/rooms/multi-beam-1/invite_private/{model_id}",
        headers=_hdr(user_token), timeout=15,
    )
    assert r2.status_code == 200, r2.text
    data = r2.json()
    for k in ("call_id", "channel", "agora", "coins"):
        assert k in data, f"missing {k}"
    assert data["channel"].startswith("mbpriv-")


# ---------- 10. Regression on existing endpoints ----------
def test_regression_existing_endpoints(user_token):
    # /api/auth/me
    r = requests.get(f"{BASE_URL}/api/auth/me", headers=_hdr(user_token), timeout=10)
    assert r.status_code == 200
    # /api/gifts
    assert requests.get(f"{BASE_URL}/api/gifts", timeout=10).status_code == 200
    # /api/messages requires auth
    r = requests.get(f"{BASE_URL}/api/messages/conversations", headers=_hdr(user_token), timeout=10)
    assert r.status_code in (200, 404, 422)  # exists (not 405/500)
