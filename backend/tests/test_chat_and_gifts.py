"""
Backend tests for GoMeet iteration 2 fixes:
  - Bug #1: POST /api/messages/{model_id} no auto-reply
  - Bug #6: POST /api/gifts/send/{model_id} inserts a message with gift_emoji/gift_name
  - Bug #8: WebSocket /api/ws pushes {type:'new_message'} to user when model sends message
"""
import os
import json
import asyncio
import pytest
import requests
import websockets

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL", "https://live-model-connect.preview.emergentagent.com").rstrip("/")
API = f"{BASE_URL}/api"

USER_EMAIL = "demo@gomeet.com"
USER_PWD = "Demo@123"
MODEL_EMAIL = "mally@gomeet.com"
MODEL_PWD = "Model@123"


@pytest.fixture(scope="module")
def user_ctx():
    r = requests.post(f"{API}/auth/login", json={"email": USER_EMAIL, "password": USER_PWD})
    assert r.status_code == 200, f"user login failed: {r.status_code} {r.text}"
    data = r.json()
    return {"token": data["token"], "user": data["user"]}


@pytest.fixture(scope="module")
def model_ctx():
    r = requests.post(f"{API}/model/auth/login", json={"email": MODEL_EMAIL, "password": MODEL_PWD})
    assert r.status_code == 200, f"model login failed: {r.status_code} {r.text}"
    data = r.json()
    # model object may be under 'model' key
    m = data.get("model") or data.get("user") or {}
    return {"token": data["token"], "model": m}


@pytest.fixture(scope="module")
def model_id(model_ctx, user_ctx):
    mid = model_ctx["model"].get("id")
    if mid:
        return mid
    # fallback: fetch models list as user
    r = requests.get(f"{API}/models", headers={"Authorization": f"Bearer {user_ctx['token']}"})
    for m in r.json():
        if m.get("email") == MODEL_EMAIL or m.get("login_email") == MODEL_EMAIL:
            return m["id"]
    pytest.skip("could not resolve model id")


# ---------- Bug #1: no auto-reply ----------
def test_send_message_no_auto_reply(user_ctx, model_id):
    r = requests.post(
        f"{API}/messages/{model_id}",
        json={"text": "hi from pytest"},
        headers={"Authorization": f"Bearer {user_ctx['token']}"},
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert "sent" in body
    assert body.get("reply") is None, f"expected reply=null, got {body.get('reply')}"
    assert body["sent"]["text"] == "hi from pytest"
    assert body["sent"]["sender"] == "user"


# ---------- Bug #6: gift creates chat message ----------
def test_gift_creates_chat_message(user_ctx, model_id):
    # ensure enough coins
    me = requests.get(f"{API}/auth/me", headers={"Authorization": f"Bearer {user_ctx['token']}"}).json()
    if me.get("coins", 0) < 10:
        pytest.skip("demo user has no coins for gift")

    r = requests.post(
        f"{API}/gifts/send/{model_id}",
        json={"gift_id": "rose"},
        headers={"Authorization": f"Bearer {user_ctx['token']}"},
    )
    assert r.status_code == 200, r.text
    payload = r.json()
    assert "gift" in payload and "message" in payload and "coins_left" in payload
    msg = payload["message"]
    assert msg["gift_emoji"] == "🌹"
    assert msg["gift_name"] == "Rose"
    assert msg["gift_id"] == "rose"
    assert msg.get("gift_cost") == 10

    # GET thread and confirm the gift message is present
    r2 = requests.get(
        f"{API}/messages/{model_id}",
        headers={"Authorization": f"Bearer {user_ctx['token']}"},
    )
    assert r2.status_code == 200
    thread = r2.json()["messages"]
    rose_msgs = [m for m in thread if m.get("gift_emoji") == "🌹" and m.get("gift_name") == "Rose"]
    assert len(rose_msgs) >= 1, "rose gift message not found in thread"


# ---------- Bug #8: websocket new_message push ----------
def _ws_url_from_https(url: str) -> str:
    if url.startswith("https://"):
        return "wss://" + url[len("https://"):]
    return "ws://" + url[len("http://"):]


@pytest.mark.asyncio
async def test_ws_new_message_from_model(user_ctx, model_ctx, model_id):
    user_id = user_ctx["user"]["id"]
    ws_url = f"{_ws_url_from_https(BASE_URL)}/api/ws?token={user_ctx['token']}"

    received = []

    async def listen():
        async with websockets.connect(ws_url, open_timeout=10, close_timeout=5) as ws:
            # consume hello
            hello = await asyncio.wait_for(ws.recv(), timeout=5)
            received.append(("hello", hello))
            # wait up to 8s for the new_message
            try:
                while True:
                    msg = await asyncio.wait_for(ws.recv(), timeout=8)
                    received.append(("msg", msg))
                    parsed = json.loads(msg)
                    if parsed.get("type") == "new_message":
                        return parsed
            except asyncio.TimeoutError:
                return None

    async def send_from_model():
        await asyncio.sleep(1.0)  # let ws connect
        # requests is sync; run in thread
        loop = asyncio.get_event_loop()
        return await loop.run_in_executor(None, lambda: requests.post(
            f"{API}/model/messages/{user_id}",
            json={"text": "hello from model via pytest"},
            headers={"Authorization": f"Bearer {model_ctx['token']}"},
            timeout=10,
        ))

    listener_task = asyncio.create_task(listen())
    sender_task = asyncio.create_task(send_from_model())
    send_resp = await sender_task
    assert send_resp.status_code == 200, f"model send failed: {send_resp.status_code} {send_resp.text}"

    result = await listener_task
    assert result is not None, f"did not receive new_message via ws; got: {received}"
    assert result["type"] == "new_message"
    assert result.get("from_model_id") == model_id
    assert "text" in result
