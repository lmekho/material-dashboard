"""Regression tests for iteration 42 (5 bugs in Message 870)."""
import os, time, requests, pytest

BASE = os.environ["REACT_APP_BACKEND_URL"].rstrip("/") if False else "https://model-live.preview.emergentagent.com"
# Actually read from frontend/.env style — since REACT_APP_BACKEND_URL not always in env
BASE = os.environ.get("REACT_APP_BACKEND_URL", "https://model-live.preview.emergentagent.com").rstrip("/")
API = f"{BASE}/api"

DEMO = {"email": "demo@gomeet.com", "password": "Demo@123"}
MODEL_EMAIL = "mally@gomeet.com"


@pytest.fixture(scope="module")
def user_token():
    r = requests.post(f"{API}/auth/login", json=DEMO, timeout=90)
    assert r.status_code == 200, r.text
    return r.json()["token"]


@pytest.fixture(scope="module")
def user_headers(user_token):
    return {"Authorization": f"Bearer {user_token}"}


@pytest.fixture(scope="module")
def model_id():
    # find model by scanning /api/models
    r = requests.get(f"{API}/models", timeout=90)
    assert r.status_code == 200
    for m in r.json():
        if m.get("login_email") == MODEL_EMAIL or "isil" in (m.get("display_name","" ).lower()):
            return m["id"]
    return r.json()[0]["id"]


# --- Bug 1: Latest feed loads posts ---
def test_latest_feed_endpoint(user_headers):
    # Try posts endpoint
    r = requests.get(f"{API}/timeline/latest?limit=15&skip=0", headers=user_headers, timeout=90)
    assert r.status_code == 200, r.text
    data = r.json()
    assert isinstance(data, (list, dict))
    posts = data if isinstance(data, list) else data.get("posts", data.get("items", []))
    print(f"latest feed posts count={len(posts)}")
    assert len(posts) > 0, "Latest feed should have posts"


# --- Bug 2: chat previews translated to fr ---
def test_conversation_previews_translated(user_headers, model_id):
    # ensure a message exists
    requests.post(f"{API}/messages/{model_id}", headers=user_headers, json={"text": "Hello there friend"}, timeout=120)
    time.sleep(1)
    # set lang en first
    requests.patch(f"{API}/auth/me", headers=user_headers, json={"language": "en"}, timeout=90)
    r_en = requests.get(f"{API}/messages/conversations", headers=user_headers, timeout=120)
    assert r_en.status_code == 200, r_en.text
    en_convs = r_en.json()
    en_preview = next((c.get("last_message","") for c in en_convs if c.get("model_id")==model_id), "")

    # switch to French
    r = requests.patch(f"{API}/auth/me", headers=user_headers, json={"language": "fr"}, timeout=90)
    assert r.status_code == 200, r.text
    time.sleep(2)
    r_fr = requests.get(f"{API}/messages/conversations", headers=user_headers, timeout=90)
    assert r_fr.status_code == 200
    fr_convs = r_fr.json()
    fr_preview = next((c.get("last_message","") for c in fr_convs if c.get("model_id")==model_id), "")
    print(f"EN preview={en_preview!r} | FR preview={fr_preview!r}")
    # revert
    requests.patch(f"{API}/auth/me", headers=user_headers, json={"language": "en"}, timeout=90)
    assert fr_preview and fr_preview != en_preview, "French preview should differ from English (translation applied)"


# --- Bug 4: private-call gifts filtered from main thread ---
def test_call_gift_excluded_from_thread(user_headers, model_id):
    # ensure enough coins
    me = requests.get(f"{API}/users/me", headers=user_headers, timeout=90).json()
    print("coins:", me.get("coins"))
    # start call
    r = requests.post(f"{API}/calls/start", headers=user_headers,
                      json={"model_id": model_id, "kind": "standard"}, timeout=90)
    assert r.status_code == 200, r.text
    call = r.json()
    call_id = call.get("id") or call.get("call_id") or (call.get("call") or {}).get("id")
    assert call_id, f"no call id in {call}"

    # send gift with call_id
    g = requests.post(f"{API}/gifts/send/{model_id}", headers=user_headers,
                      json={"gift_id": "rose", "call_id": call_id}, timeout=90)
    assert g.status_code == 200, g.text

    # fetch main thread
    time.sleep(1)
    r = requests.get(f"{API}/messages/{model_id}", headers=user_headers, timeout=90)
    assert r.status_code == 200
    payload = r.json()
    msgs = payload.get("messages", []) if isinstance(payload, dict) else payload
    rose_in_thread = [m for m in msgs if isinstance(m, dict) and m.get("gift_id") == "rose" and m.get("call_id") == call_id]
    print(f"total msgs={len(msgs)}, rose-in-call in thread={len(rose_in_thread)}")

    # end call
    requests.post(f"{API}/calls/{call_id}/end", headers=user_headers, timeout=90)
    assert not rose_in_thread, "Call gift leaked into main thread"


# --- Bug 5: /auth/forgot returns 200 ---
def test_forgot_password_ok():
    r = requests.post(f"{API}/auth/forgot",
                      json={"email": "mekhoclient1@gmail.com", "role": "user"},
                      timeout=90)
    assert r.status_code == 200, r.text
    assert r.json().get("ok") is True
