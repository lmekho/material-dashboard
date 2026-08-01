"""
Backend regression tests for GoMeet iteration 3 fixes.

Covers:
  A. /api/model/block/{user_id} POST/DELETE + block enforcement on
     /api/messages/{model_id} and /api/calls/start.
  B. /api/calls/{id}/end broadcasts 'call_ended' via WS to both user and model.
  C. /api/model/calls/{id}/end (NEW) - model-side hang up.
  D. /api/model/calls/{id}/decline (NEW) - refund + WS 'call_declined'.
  E. /api/gifts/send/{model_id} broadcasts 'gift_sent' WS event to user + model.
"""

import os
import json
import asyncio
import pytest
import requests
import websockets

BASE_URL = (os.environ.get("REACT_APP_BACKEND_URL") or "https://live-model-connect.preview.emergentagent.com").rstrip("/")
API = f"{BASE_URL}/api"

USER_EMAIL = "demo@gomeet.com"
USER_PWD = "Demo@123"
MODEL_EMAIL = "mally@gomeet.com"
MODEL_PWD = "Model@123"


# ---------- Fixtures ----------
@pytest.fixture(scope="module")
def user_ctx():
    r = requests.post(f"{API}/auth/login", json={"email": USER_EMAIL, "password": USER_PWD})
    assert r.status_code == 200, r.text
    d = r.json()
    return {"token": d["token"], "user": d["user"], "headers": {"Authorization": f"Bearer {d['token']}"}}


@pytest.fixture(scope="module")
def model_ctx():
    r = requests.post(f"{API}/model/auth/login", json={"email": MODEL_EMAIL, "password": MODEL_PWD})
    assert r.status_code == 200, r.text
    d = r.json()
    m = d.get("model") or d.get("user") or {}
    return {"token": d["token"], "model": m, "headers": {"Authorization": f"Bearer {d['token']}"}}


@pytest.fixture(scope="module")
def model_id(model_ctx, user_ctx):
    mid = model_ctx["model"].get("id")
    if mid:
        return mid
    r = requests.get(f"{API}/models", headers=user_ctx["headers"])
    for m in r.json():
        if m.get("email") == MODEL_EMAIL or m.get("login_email") == MODEL_EMAIL:
            return m["id"]
    pytest.skip("model id not found")


def _ws_url(url: str) -> str:
    return ("wss://" + url[len("https://"):]) if url.startswith("https://") else ("ws://" + url[len("http://"):])


# ---------- A. Block endpoints ----------
class TestBlock:
    def test_block_endpoint_exists(self, model_ctx, user_ctx):
        uid = user_ctx["user"]["id"]
        r = requests.post(f"{API}/model/block/{uid}", headers=model_ctx["headers"])
        # Accept 200/201 for created, 409 if already blocked
        assert r.status_code in (200, 201, 204, 409), f"POST /model/block/{{user_id}} returned {r.status_code}: {r.text}"

    def test_blocked_user_cannot_message(self, model_ctx, user_ctx, model_id):
        # Ensure block exists
        uid = user_ctx["user"]["id"]
        requests.post(f"{API}/model/block/{uid}", headers=model_ctx["headers"])
        r = requests.post(f"{API}/messages/{model_id}", json={"text": "hi"}, headers=user_ctx["headers"])
        assert r.status_code == 403, f"expected 403, got {r.status_code}: {r.text}"
        assert "not accepting messages" in r.text.lower() or "block" in r.text.lower()

    def test_blocked_user_cannot_call(self, model_ctx, user_ctx, model_id):
        uid = user_ctx["user"]["id"]
        requests.post(f"{API}/model/block/{uid}", headers=model_ctx["headers"])
        r = requests.post(f"{API}/calls/start",
                         json={"model_id": model_id, "kind": "standard"},
                         headers=user_ctx["headers"])
        assert r.status_code == 403, f"expected 403, got {r.status_code}: {r.text}"

    def test_get_blocks_lists_blocked_user(self, model_ctx, user_ctx):
        uid = user_ctx["user"]["id"]
        # Ensure blocked
        requests.post(f"{API}/model/block/{uid}", headers=model_ctx["headers"])
        r = requests.get(f"{API}/model/blocks", headers=model_ctx["headers"])
        assert r.status_code == 200, r.text
        data = r.json()
        assert isinstance(data, list)
        # Accept either [{user:{id:...}}] or [{id:...}]
        found = False
        for item in data:
            u = item.get("user") if isinstance(item, dict) and "user" in item else item
            if isinstance(u, dict) and u.get("id") == uid:
                found = True
                break
        assert found, f"blocked user {uid} not present in {data}"

    def test_unblock_restores_access(self, model_ctx, user_ctx, model_id):
        uid = user_ctx["user"]["id"]
        r = requests.delete(f"{API}/model/block/{uid}", headers=model_ctx["headers"])
        assert r.status_code in (200, 204), f"DELETE /model/block/{{user_id}} returned {r.status_code}: {r.text}"
        # After unblock, messaging works
        r2 = requests.post(f"{API}/messages/{model_id}", json={"text": "unblocked"}, headers=user_ctx["headers"])
        assert r2.status_code == 200, f"expected 200 after unblock, got {r2.status_code}: {r2.text}"


# ---------- WS helpers ----------
async def _connect_user_ws(token):
    url = f"{_ws_url(BASE_URL)}/api/ws?token={token}"
    ws = await websockets.connect(url, open_timeout=10, close_timeout=5)
    # consume hello
    try:
        await asyncio.wait_for(ws.recv(), timeout=3)
    except Exception:
        pass
    return ws


async def _connect_model_ws(token):
    url = f"{_ws_url(BASE_URL)}/api/ws?token={token}"
    ws = await websockets.connect(url, open_timeout=10, close_timeout=5)
    try:
        await asyncio.wait_for(ws.recv(), timeout=3)
    except Exception:
        pass
    return ws


async def _wait_for_type(ws, want_type, timeout=8):
    end = asyncio.get_event_loop().time() + timeout
    while asyncio.get_event_loop().time() < end:
        remaining = end - asyncio.get_event_loop().time()
        try:
            raw = await asyncio.wait_for(ws.recv(), timeout=remaining)
        except asyncio.TimeoutError:
            return None
        try:
            evt = json.loads(raw)
        except Exception:
            continue
        if evt.get("type") == want_type:
            return evt
    return None


async def _ensure_model_online(model_ctx):
    # Ensure model is online (go_live if needed via /model/me PATCH)
    me = requests.get(f"{API}/model/me", headers=model_ctx["headers"]).json()
    if not me.get("is_online"):
        requests.post(f"{API}/model/online/toggle", headers=model_ctx["headers"])


async def _start_call(user_ctx, model_id):
    r = requests.post(f"{API}/calls/start", json={"model_id": model_id, "kind": "standard"}, headers=user_ctx["headers"])
    return r


# ---------- B/C: hang-up sync WS ----------
class TestCallEndSync:
    @pytest.mark.asyncio
    async def test_user_end_broadcasts_to_both(self, user_ctx, model_ctx, model_id):
        # Ensure not blocked
        requests.delete(f"{API}/model/block/{user_ctx['user']['id']}", headers=model_ctx["headers"])
        await _ensure_model_online(model_ctx)

        # Connect both WS listeners first
        u_ws = await _connect_user_ws(user_ctx["token"])
        m_ws = await _connect_model_ws(model_ctx["token"])
        try:
            r = await _start_call(user_ctx, model_id)
            if r.status_code != 200:
                pytest.skip(f"cannot start call: {r.status_code} {r.text}")
            call = r.json()

            # End as user
            end = requests.post(f"{API}/calls/{call['id']}/end", headers=user_ctx["headers"])
            assert end.status_code == 200

            u_evt, m_evt = await asyncio.gather(
                _wait_for_type(u_ws, "call_ended", 6),
                _wait_for_type(m_ws, "call_ended", 6),
            )
            assert u_evt and u_evt.get("by") == "user"
            assert m_evt and m_evt.get("by") == "user"
            assert u_evt.get("call_id") == call["id"]
        finally:
            await u_ws.close(); await m_ws.close()

    @pytest.mark.asyncio
    async def test_model_end_broadcasts_to_both(self, user_ctx, model_ctx, model_id):
        await _ensure_model_online(model_ctx)
        u_ws = await _connect_user_ws(user_ctx["token"])
        m_ws = await _connect_model_ws(model_ctx["token"])
        try:
            r = await _start_call(user_ctx, model_id)
            if r.status_code != 200:
                pytest.skip(f"cannot start call: {r.status_code} {r.text}")
            call = r.json()

            end = requests.post(f"{API}/model/calls/{call['id']}/end", headers=model_ctx["headers"])
            assert end.status_code == 200, f"{end.status_code} {end.text}"

            u_evt, m_evt = await asyncio.gather(
                _wait_for_type(u_ws, "call_ended", 6),
                _wait_for_type(m_ws, "call_ended", 6),
            )
            assert u_evt and u_evt.get("by") == "model"
            assert m_evt and m_evt.get("by") == "model"
        finally:
            await u_ws.close(); await m_ws.close()


# ---------- D: model decline ----------
class TestModelDecline:
    @pytest.mark.asyncio
    async def test_model_decline_refunds_and_broadcasts(self, user_ctx, model_ctx, model_id):
        await _ensure_model_online(model_ctx)

        me_before = requests.get(f"{API}/auth/me", headers=user_ctx["headers"]).json()
        coins_before = me_before.get("coins", 0)

        u_ws = await _connect_user_ws(user_ctx["token"])
        try:
            r = await _start_call(user_ctx, model_id)
            if r.status_code != 200:
                pytest.skip(f"cannot start call: {r.status_code} {r.text}")
            call = r.json()
            rate = call["rate_per_min"]

            dec = requests.post(f"{API}/model/calls/{call['id']}/decline", headers=model_ctx["headers"])
            assert dec.status_code == 200, f"{dec.status_code} {dec.text}"
            body = dec.json()
            assert body.get("refunded") == rate

            evt = await _wait_for_type(u_ws, "call_declined", 6)
            assert evt is not None, "user did not receive call_declined WS event"
            assert evt.get("refund") == rate

            me_after = requests.get(f"{API}/auth/me", headers=user_ctx["headers"]).json()
            assert me_after.get("coins", 0) == coins_before, f"expected refund back to {coins_before}, got {me_after.get('coins')}"
        finally:
            await u_ws.close()


# ---------- E: gift_sent event to both ----------
class TestGiftSentEvent:
    @pytest.mark.asyncio
    async def test_gift_send_broadcasts_gift_sent_to_both(self, user_ctx, model_ctx, model_id):
        me = requests.get(f"{API}/auth/me", headers=user_ctx["headers"]).json()
        if me.get("coins", 0) < 10:
            pytest.skip("no coins")

        u_ws = await _connect_user_ws(user_ctx["token"])
        m_ws = await _connect_model_ws(model_ctx["token"])
        try:
            r = requests.post(f"{API}/gifts/send/{model_id}", json={"gift_id": "rose"}, headers=user_ctx["headers"])
            assert r.status_code == 200, r.text

            u_evt, m_evt = await asyncio.gather(
                _wait_for_type(u_ws, "gift_sent", 6),
                _wait_for_type(m_ws, "gift_sent", 6),
            )
            assert u_evt is not None, "user did not receive gift_sent"
            assert m_evt is not None, "model did not receive gift_sent"
            for evt in (u_evt, m_evt):
                assert evt.get("emoji") == "🌹"
                assert evt.get("name") == "Rose"
                assert evt.get("cost") == 10
        finally:
            await u_ws.close(); await m_ws.close()
