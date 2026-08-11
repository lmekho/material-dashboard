"""Iteration 36 backend tests: locked_media DM writes message row, reactions accepts model token."""
import os
import uuid
import pytest
import requests
from dotenv import load_dotenv

load_dotenv("/app/frontend/.env")
BASE = os.environ["REACT_APP_BACKEND_URL"].rstrip("/") + "/api"


@pytest.fixture(scope="module")
def user_token():
    r = requests.post(f"{BASE}/auth/login", json={"email": "demo@gomeet.com", "password": "Demo@123"})
    assert r.status_code == 200, r.text
    return r.json()["token"]


@pytest.fixture(scope="module")
def model_token_and_id():
    r = requests.post(f"{BASE}/model/auth/login", json={"email": "isil@gomeet.com", "password": "Model@123"})
    assert r.status_code == 200, r.text
    j = r.json()
    return j["token"], j.get("model", {}).get("id") or j.get("id")


@pytest.fixture(scope="module")
def user_id(user_token):
    r = requests.get(f"{BASE}/auth/me", headers={"Authorization": f"Bearer {user_token}"})
    assert r.status_code == 200, r.text
    return r.json()["id"]


def h(tok):
    return {"Authorization": f"Bearer {tok}"}


# ── DM locked media writes into messages thread ─────────────────────────────
def test_locked_media_dm_creates_message_row(model_token_and_id, user_token, user_id):
    m_tok, m_id = model_token_and_id
    payload = {
        "media_url": f"uploads/test-{uuid.uuid4()}.jpg",
        "media_type": "image",
        "price_coins": 50,
        "caption": "TEST_iter36 locked dm",
        "target": "dm",
        "target_user_id": user_id,
    }
    r = requests.post(f"{BASE}/model/locked_media", json=payload, headers=h(m_tok))
    assert r.status_code == 200, r.text
    lm = r.json()
    assert lm["id"] and lm["target"] == "dm"
    lm_id = lm["id"]

    # Model-side thread
    r2 = requests.get(f"{BASE}/model/messages/{user_id}", headers=h(m_tok))
    assert r2.status_code == 200, r2.text
    msgs = r2.json().get("messages", [])
    match = [x for x in msgs if x.get("locked_media_id") == lm_id]
    assert match, f"Model thread missing locked message. Got {len(msgs)} msgs"
    assert match[0].get("sender") == "model"

    # User-side thread
    r3 = requests.get(f"{BASE}/messages/{m_id}", headers=h(user_token))
    assert r3.status_code == 200, r3.text
    umsgs = r3.json().get("messages", [])
    umatch = [x for x in umsgs if x.get("locked_media_id") == lm_id]
    assert umatch, "User thread missing locked message"


# ── Reactions accept model token, my_reaction null for model ────────────────
def test_reactions_endpoint_accepts_model_token(model_token_and_id, user_token):
    m_tok, m_id = model_token_and_id
    # Model creates a post
    r = requests.post(f"{BASE}/model/posts",
                      json={"media_url": "uploads/x.jpg", "media_type": "image", "caption": "TEST_iter36 react"},
                      headers=h(m_tok))
    assert r.status_code == 200, r.text
    post_id = r.json()["id"]

    # User reacts to it
    rr = requests.post(f"{BASE}/model/posts/{post_id}/react",
                       json={"emoji": "❤️"}, headers=h(user_token))
    assert rr.status_code == 200, rr.text

    # Model calls reactions endpoint (used to be 401)
    rm = requests.get(f"{BASE}/model/posts/{post_id}/reactions", headers=h(m_tok))
    assert rm.status_code == 200, rm.text
    body = rm.json()
    assert "reactions" in body and "my_reaction" in body
    assert body["my_reaction"] is None
    assert body["reactions"].get("❤️", 0) >= 1

    # User caller sees my_reaction populated
    ru = requests.get(f"{BASE}/model/posts/{post_id}/reactions", headers=h(user_token))
    assert ru.status_code == 200
    assert ru.json()["my_reaction"] == "❤️"

    # Unauth still works
    ra = requests.get(f"{BASE}/model/posts/{post_id}/reactions")
    assert ra.status_code == 200
    assert ra.json()["my_reaction"] is None


# ── Regressions ─────────────────────────────────────────────────────────────
def test_regression_timeline_flow(model_token_and_id, user_token):
    m_tok, m_id = model_token_and_id
    # Create post
    r = requests.post(f"{BASE}/model/posts",
                      json={"media_url": "uploads/reg.jpg", "media_type": "image", "caption": "TEST_iter36 reg"},
                      headers=h(m_tok))
    assert r.status_code == 200
    pid = r.json()["id"]

    # List posts
    r2 = requests.get(f"{BASE}/models/{m_id}/posts")
    assert r2.status_code == 200
    assert any(p["id"] == pid for p in r2.json())

    # Like
    r3 = requests.post(f"{BASE}/model/posts/{pid}/like", headers=h(user_token))
    assert r3.status_code == 200

    # Comment
    r4 = requests.post(f"{BASE}/model/posts/{pid}/comments",
                       json={"text": "TEST_iter36 nice"}, headers=h(user_token))
    assert r4.status_code == 200

    # List comments
    r5 = requests.get(f"{BASE}/model/posts/{pid}/comments")
    assert r5.status_code == 200
    assert len(r5.json()) >= 1


def test_regression_locked_media_unlock(model_token_and_id, user_token, user_id):
    m_tok, m_id = model_token_and_id
    # Create broadcast locked
    r = requests.post(f"{BASE}/model/locked_media", json={
        "media_url": "uploads/unlock.jpg", "media_type": "image",
        "price_coins": 10, "caption": "TEST_iter36 unlock", "target": "broadcast"
    }, headers=h(m_tok))
    assert r.status_code == 200, r.text
    lm_id = r.json()["id"]

    # Unlock
    r2 = requests.post(f"{BASE}/locked_media/{lm_id}/unlock", headers=h(user_token))
    # Could be 200 or 402 if not enough coins — accept 200 and validate media_url present
    if r2.status_code == 200:
        body = r2.json()
        assert body.get("media_url"), f"Unlock should reveal media_url, got {body}"
    else:
        # Not enough coins scenario — still shouldn't be 500
        assert r2.status_code in (402, 400, 409), r2.text
