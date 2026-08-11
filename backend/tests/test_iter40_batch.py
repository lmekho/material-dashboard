"""Iter-40 backend tests: model auto-online + MB ban reset on claim_admin."""
import os
import pytest
import requests
from motor.motor_asyncio import AsyncIOMotorClient

BASE_URL = os.environ.get('REACT_APP_BACKEND_URL', 'https://model-live.preview.emergentagent.com').rstrip('/')
MODEL_EMAIL = 'isil@gomeet.com'
MODEL_PW = 'Model@123'
USER_EMAIL = 'demo@gomeet.com'
USER_PW = 'Demo@123'


@pytest.fixture(scope='module')
def model_token():
    r = requests.post(f"{BASE_URL}/api/model/auth/login", json={"email": MODEL_EMAIL, "password": MODEL_PW})
    assert r.status_code == 200, r.text
    return r.json()


@pytest.fixture(scope='module')
def user_token():
    r = requests.post(f"{BASE_URL}/api/auth/login", json={"email": USER_EMAIL, "password": USER_PW})
    assert r.status_code == 200, r.text
    return r.json()["token"]


# ---------- Feature 1: model auto-online at login ----------

def test_model_login_returns_is_online_true(model_token):
    m = model_token["model"]
    assert m.get("is_online") is True, f"Expected is_online True, got {m.get('is_online')}"


def test_model_me_persists_is_online(model_token):
    r = requests.get(f"{BASE_URL}/api/model/me", headers={"Authorization": f"Bearer {model_token['token']}"})
    assert r.status_code == 200
    assert r.json().get("is_online") is True


def test_model_can_toggle_offline_then_re_login(model_token):
    tok = model_token["token"]
    # Toggle off
    r = requests.post(f"{BASE_URL}/api/model/online/toggle", headers={"Authorization": f"Bearer {tok}"})
    assert r.status_code == 200, r.text
    assert r.json().get("is_online") is False
    # Re-login should flip back to online
    r2 = requests.post(f"{BASE_URL}/api/model/auth/login", json={"email": MODEL_EMAIL, "password": MODEL_PW})
    assert r2.status_code == 200
    assert r2.json()["model"].get("is_online") is True


# ---------- Feature 2: MB ban reset on claim_admin ----------

@pytest.mark.asyncio
async def test_mb_ban_reset_on_claim_admin(model_token, user_token):
    mongo_url = os.environ.get('MONGO_URL', 'mongodb://localhost:27017')
    db_name = os.environ.get('DB_NAME', 'test_database')
    client = AsyncIOMotorClient(mongo_url)
    db = client[db_name]

    room_id = "multi-beam-1"
    # Ensure room exists
    room = await db.multi_beam_rooms.find_one({"id": room_id})
    if not room:
        await db.multi_beam_rooms.insert_one({
            "id": room_id, "channel": room_id, "title": "Test MB Room",
            "created_at": "2026-01-01T00:00:00+00:00"
        })

    # Get user id for demo@
    user_doc = await db.users.find_one({"email": USER_EMAIL})
    assert user_doc, "demo user missing"
    demo_uid = user_doc["id"]

    # Clear existing admin slot for a fresh session simulation
    await db.multi_beam_slots.delete_many({"room_id": room_id})

    # Insert stub ban
    await db.mb_room_bans.delete_many({"room_id": room_id})
    await db.mb_room_bans.insert_one({
        "room_id": room_id, "user_id": demo_uid,
        "reason": "test", "created_at": "2026-01-01T00:00:00+00:00"
    })
    cnt_before = await db.mb_room_bans.count_documents({"room_id": room_id})
    assert cnt_before == 1

    # Ensure model is approved as mb_admin
    m_doc = await db.models.find_one({"login_email": MODEL_EMAIL})
    if m_doc.get("mb_admin_status") != "approved":
        await db.models.update_one({"id": m_doc["id"]}, {"$set": {"mb_admin_status": "approved"}})

    # Now claim admin as model
    r = requests.post(
        f"{BASE_URL}/api/multi_beam/rooms/{room_id}/claim",
        json={"kind": "admin"},
        headers={"Authorization": f"Bearer {model_token['token']}"}
    )
    assert r.status_code == 200, f"claim_admin failed: {r.status_code} {r.text}"

    # Verify bans wiped
    cnt_after = await db.mb_room_bans.count_documents({"room_id": room_id})
    assert cnt_after == 0, f"Expected 0 bans after claim_admin, got {cnt_after}"

    # Cleanup
    await db.multi_beam_slots.delete_many({"room_id": room_id})
    client.close()
