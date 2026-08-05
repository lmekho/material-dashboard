"""Iteration 20 backend tests:
- POST /api/model/auth/logout goes offline
- /api/model/messages returns per-conv unread; mark-as-read works
- /api/model/messages/unread_count aggregates across users
- Spot-check iter-19 endpoints for no regression
"""
import os, uuid, requests, pytest
from pathlib import Path

def _load_env():
    env = Path("/app/frontend/.env").read_text()
    for line in env.splitlines():
        if line.startswith("REACT_APP_BACKEND_URL="):
            return line.split("=",1)[1].strip()
    raise RuntimeError("REACT_APP_BACKEND_URL not found")

BASE = _load_env().rstrip("/")

DEMO = ("demo@gomeet.com", "Demo@123")
ISIL = ("isil@gomeet.com", "Model@123")


def _login_user(email, pw):
    r = requests.post(f"{BASE}/api/auth/login", json={"email": email, "password": pw})
    assert r.status_code == 200, r.text
    return r.json()["token"]


def _login_model(email, pw):
    r = requests.post(f"{BASE}/api/model/auth/login", json={"email": email, "password": pw})
    assert r.status_code == 200, r.text
    return r.json()["token"]


def _uheaders(tok):
    return {"Authorization": f"Bearer {tok}"}


@pytest.fixture(scope="module")
def demo_tok():
    return _login_user(*DEMO)


@pytest.fixture(scope="module")
def isil_tok():
    return _login_model(*ISIL)


@pytest.fixture(scope="module")
def isil_id(isil_tok):
    r = requests.get(f"{BASE}/api/model/me", headers=_uheaders(isil_tok))
    assert r.status_code == 200
    return r.json()["id"]


@pytest.fixture(scope="module")
def demo_id(demo_tok):
    r = requests.post(f"{BASE}/api/auth/login", json={"email": DEMO[0], "password": DEMO[1]})
    assert r.status_code == 200
    return r.json()["user"]["id"]


# ---------- LOGOUT ----------
def test_model_logout_sets_offline(isil_tok):
    # ensure online first
    requests.post(f"{BASE}/api/model/online", headers=_uheaders(isil_tok), json={"is_online": True})
    r = requests.post(f"{BASE}/api/model/auth/logout", headers=_uheaders(isil_tok))
    assert r.status_code == 200, r.text
    assert r.json().get("ok") is True

    # Re-login to check state
    tok2 = _login_model(*ISIL)
    me = requests.get(f"{BASE}/api/model/me", headers=_uheaders(tok2)).json()
    assert me.get("is_online") is False
    assert me.get("is_live") is False
    assert me.get("live_session_id") in (None, "")


# ---------- UNREAD PER CONVERSATION ----------
def test_model_messages_unread_and_mark_read(demo_tok, demo_id):
    # fresh isil session
    isil_tok = _login_model(*ISIL)
    r = requests.get(f"{BASE}/api/model/me", headers=_uheaders(isil_tok))
    isil_id = r.json()["id"]

    # send 3 messages from demo -> isil
    for i in range(3):
        rr = requests.post(
            f"{BASE}/api/messages/{isil_id}",
            headers=_uheaders(demo_tok),
            json={"text": f"iter20 hi {i} {uuid.uuid4().hex[:6]}"},
        )
        assert rr.status_code == 200, rr.text

    # isil model messages
    convs = requests.get(f"{BASE}/api/model/messages", headers=_uheaders(isil_tok)).json()
    thread = next((c for c in convs if c["user_id"] == demo_id), None)
    assert thread is not None, f"demo thread not found in {[c['user_id'] for c in convs]}"
    assert thread["unread"] >= 3, thread

    # mark thread read
    r = requests.post(f"{BASE}/api/model/messages/{demo_id}/read", headers=_uheaders(isil_tok))
    assert r.status_code == 200 and r.json().get("ok") is True

    convs2 = requests.get(f"{BASE}/api/model/messages", headers=_uheaders(isil_tok)).json()
    thread2 = next((c for c in convs2 if c["user_id"] == demo_id), None)
    assert thread2["unread"] == 0, thread2


# ---------- TOTAL UNREAD_COUNT ----------
def test_unread_count_across_users(demo_tok, demo_id):
    isil_tok = _login_model(*ISIL)
    isil_id = requests.get(f"{BASE}/api/model/me", headers=_uheaders(isil_tok)).json()["id"]

    # Start clean: mark demo thread read
    requests.post(f"{BASE}/api/model/messages/{demo_id}/read", headers=_uheaders(isil_tok))

    # Register a throwaway user
    email = f"t20user_{uuid.uuid4().hex[:8]}@example.com"
    reg = requests.post(f"{BASE}/api/auth/register", json={
        "email": email, "password": "Passw0rd!", "display_name": "T20 User", "country": "US",
    })
    assert reg.status_code == 200, reg.text
    other_tok = reg.json()["token"]

    # 1 msg from demo, 2 from other
    requests.post(f"{BASE}/api/messages/{isil_id}", headers=_uheaders(demo_tok), json={"text": "d-1"})
    requests.post(f"{BASE}/api/messages/{isil_id}", headers=_uheaders(other_tok), json={"text": "o-1"})
    requests.post(f"{BASE}/api/messages/{isil_id}", headers=_uheaders(other_tok), json={"text": "o-2"})

    r = requests.get(f"{BASE}/api/model/messages/unread_count", headers=_uheaders(isil_tok))
    assert r.status_code == 200, r.text
    n = r.json().get("unread")
    assert isinstance(n, int) and n >= 3, r.json()


# ---------- REGRESSION SPOT CHECKS ----------
def test_forgot_password_endpoint(demo_tok):
    r = requests.post(f"{BASE}/api/auth/forgot", json={"email": DEMO[0]})
    # Should not 500; usually 200 regardless of email existence
    assert r.status_code in (200, 202), r.text


def test_me_blocks_endpoint(demo_tok):
    r = requests.get(f"{BASE}/api/me/blocks", headers=_uheaders(demo_tok))
    assert r.status_code == 200
    assert isinstance(r.json(), list)
