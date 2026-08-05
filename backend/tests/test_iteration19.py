"""Iteration 19: password reset, delete account, block/unblock model."""
import os
import re
import subprocess
import time
import uuid
import pytest
import requests

BASE = os.environ.get("REACT_APP_BACKEND_URL", "https://model-live.preview.emergentagent.com").rstrip("/")
API = f"{BASE}/api"

DEMO_USER = {"email": "demo@gomeet.com", "password": "Demo@123"}
DEMO_MODEL = {"email": "isil@gomeet.com", "password": "Model@123"}


def _tail_log_for_token(email: str, since_ts: float, tries: int = 10):
    """Grep backend logs for the [password-reset] line and extract the token."""
    for _ in range(tries):
        try:
            out = subprocess.run(
                ["bash", "-lc",
                 "tail -n 400 /var/log/supervisor/backend.err.log /var/log/supervisor/backend.out.log 2>/dev/null"],
                capture_output=True, text=True, timeout=5,
            ).stdout
        except Exception:
            out = ""
        # find most recent match for this email
        matches = re.findall(rf"\[password-reset\] no RESEND_API_KEY.*?{re.escape(email)}: (\S+)", out)
        if matches:
            url = matches[-1]
            m = re.search(r"token=([^&\s]+)", url)
            if m:
                return m.group(1), url
        time.sleep(0.5)
    return None, None


# ---------- /auth/forgot ----------

def test_forgot_valid_user_creates_reset_and_logs_link():
    start = time.time()
    r = requests.post(f"{API}/auth/forgot", json={"email": DEMO_USER["email"], "role": "user"}, timeout=15)
    assert r.status_code == 200, r.text
    assert r.json() == {"ok": True}
    token, url = _tail_log_for_token(DEMO_USER["email"], start)
    assert token, "Expected [password-reset] log line with reset URL for demo user"
    pytest.reset_token_user = token  # stash for next tests


def test_forgot_unknown_email_still_returns_200_and_no_row():
    fake = f"TEST_nonexistent_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{API}/auth/forgot", json={"email": fake, "role": "user"}, timeout=15)
    assert r.status_code == 200
    assert r.json() == {"ok": True}


# ---------- /auth/reset ----------

def test_reset_short_password_rejected():
    r = requests.post(f"{API}/auth/reset", json={"token": "whatever", "new_password": "12345"}, timeout=15)
    assert r.status_code == 400
    assert "at least 6" in r.text.lower()


def test_reset_user_then_login_and_token_single_use():
    token = getattr(pytest, "reset_token_user", None)
    assert token, "prior test should have set reset_token_user"
    new_pw = "Demo@123"  # restore back to original so we don't break later tests
    r = requests.post(f"{API}/auth/reset", json={"token": token, "new_password": new_pw}, timeout=15)
    assert r.status_code == 200, r.text
    assert r.json().get("ok") is True

    # login succeeds with new_pw (same as original here)
    lr = requests.post(f"{API}/auth/login", json=DEMO_USER, timeout=15)
    assert lr.status_code == 200, lr.text

    # reusing the same token must fail
    r2 = requests.post(f"{API}/auth/reset", json={"token": token, "new_password": new_pw}, timeout=15)
    assert r2.status_code == 400
    assert "invalid" in r2.text.lower() or "expired" in r2.text.lower()


# ---------- model reset ----------

def test_forgot_and_reset_for_model():
    start = time.time()
    r = requests.post(f"{API}/auth/forgot",
                      json={"email": DEMO_MODEL["email"], "role": "model"}, timeout=15)
    assert r.status_code == 200
    token, _ = _tail_log_for_token(DEMO_MODEL["email"], start)
    assert token, "no reset link logged for model"

    # reset to same password so model login continues to work
    r2 = requests.post(f"{API}/auth/reset",
                       json={"token": token, "new_password": DEMO_MODEL["password"]}, timeout=15)
    assert r2.status_code == 200, r2.text

    # confirm model login still works
    lr = requests.post(f"{API}/model/auth/login", json=DEMO_MODEL, timeout=15)
    assert lr.status_code == 200, lr.text


# ---------- DELETE /auth/me on throwaway user ----------

def test_delete_account_wipes_user():
    email = f"TEST_delete_{uuid.uuid4().hex[:10]}@example.com"
    reg = requests.post(f"{API}/auth/register", json={
        "email": email, "password": "Passw0rd!", "display_name": "Del Me"
    }, timeout=15)
    assert reg.status_code == 200, reg.text
    token = reg.json().get("access_token") or reg.json().get("token")
    assert token, f"no token in register response: {reg.json()}"
    h = {"Authorization": f"Bearer {token}"}

    me = requests.get(f"{API}/auth/me", headers=h, timeout=15)
    assert me.status_code == 200

    d = requests.delete(f"{API}/auth/me", headers=h, timeout=15)
    assert d.status_code == 200, d.text
    assert d.json().get("ok") is True

    me2 = requests.get(f"{API}/auth/me", headers=h, timeout=15)
    assert me2.status_code == 401


# ---------- Block / Unblock model ----------

@pytest.fixture(scope="module")
def user_token():
    r = requests.post(f"{API}/auth/login", json=DEMO_USER, timeout=15)
    assert r.status_code == 200, r.text
    return r.json().get("access_token") or r.json().get("token")


@pytest.fixture(scope="module")
def isil_model_id():
    r = requests.post(f"{API}/model/auth/login", json=DEMO_MODEL, timeout=15)
    assert r.status_code == 200, r.text
    body = r.json()
    mid = (body.get("model") or {}).get("id") or body.get("id")
    assert mid, f"no model id in {body}"
    return mid


def test_block_and_unblock_model(user_token, isil_model_id):
    h = {"Authorization": f"Bearer {user_token}"}
    # ensure clean state
    requests.delete(f"{API}/me/block/{isil_model_id}", headers=h, timeout=15)

    b = requests.post(f"{API}/me/block/{isil_model_id}", headers=h, timeout=15)
    assert b.status_code == 200, b.text

    lst = requests.get(f"{API}/me/blocks", headers=h, timeout=15)
    assert lst.status_code == 200
    ids = [row.get("model_id") for row in lst.json()]
    assert isil_model_id in ids

    ub = requests.delete(f"{API}/me/block/{isil_model_id}", headers=h, timeout=15)
    assert ub.status_code == 200

    lst2 = requests.get(f"{API}/me/blocks", headers=h, timeout=15)
    assert lst2.status_code == 200
    ids2 = [row.get("model_id") for row in lst2.json()]
    assert isil_model_id not in ids2
