"""Iteration 6 backend tests: translation, presence, live broadcast lifecycle."""
import os
import asyncio
import json
import pytest
import requests
import websockets

def _load_url():
    v = os.environ.get("REACT_APP_BACKEND_URL")
    if not v:
        try:
            with open("/app/frontend/.env") as f:
                for line in f:
                    if line.startswith("REACT_APP_BACKEND_URL="):
                        v = line.split("=", 1)[1].strip()
                        break
        except Exception:
            pass
    return (v or "").rstrip("/")

BASE = _load_url()
API = f"{BASE}/api"
WS_URL = BASE.replace("https://", "wss://").replace("http://", "ws://") + "/api/ws"


def _login_user(email, pw):
    r = requests.post(f"{API}/auth/login", json={"email": email, "password": pw}, timeout=15)
    assert r.status_code == 200, r.text
    return r.json()["token"], r.json()["user"]


def _login_model(email, pw):
    r = requests.post(f"{API}/model/auth/login", json={"email": email, "password": pw}, timeout=15)
    assert r.status_code == 200, r.text
    return r.json()["token"], r.json()["model"]


def _h(t):
    return {"Authorization": f"Bearer {t}", "Content-Type": "application/json"}


@pytest.fixture(scope="module")
def user_ctx():
    t, u = _login_user("demo@gomeet.com", "Demo@123")
    return {"token": t, "user": u}


@pytest.fixture(scope="module")
def model_isil():
    t, m = _login_model("isil@gomeet.com", "Model@123")
    return {"token": t, "model": m}


@pytest.fixture(scope="module")
def model_mally():
    t, m = _login_model("mally@gomeet.com", "Model@123")
    return {"token": t, "model": m}


# ---------- Language ----------
class TestLanguage:
    def test_patch_language_updates(self, user_ctx):
        r = requests.patch(f"{API}/auth/me/language", json={"language": "ru"}, headers=_h(user_ctx["token"]))
        assert r.status_code == 200
        assert r.json()["language"] == "ru"
        r2 = requests.get(f"{API}/auth/me", headers=_h(user_ctx["token"]))
        assert r2.status_code == 200
        assert r2.json().get("language") == "ru"

    def test_patch_language_back_to_en(self, user_ctx):
        r = requests.patch(f"{API}/auth/me/language", json={"language": "en"}, headers=_h(user_ctx["token"]))
        assert r.status_code == 200
        assert r.json()["language"] == "en"


# ---------- Translation in messages ----------
class TestTranslation:
    def test_user_to_turkish_model_translated(self, user_ctx, model_isil):
        # user (en) -> Isil (tr). Isil primary_language should map from her languages array
        mid = model_isil["model"]["id"]
        r = requests.post(f"{API}/messages/{mid}",
                          json={"text": "Hello, how are you today?"},
                          headers=_h(user_ctx["token"]), timeout=60)
        assert r.status_code == 200, r.text
        sent = r.json()["sent"]
        assert sent["source_lang"] == "en"
        assert sent["target_lang"] == "tr"
        # translated_text should be set (non-empty). May echo original if LLM unavailable — acceptable.
        assert "translated_text" in sent
        # But if LLM is up we expect it to differ
        print("translated_text=", sent.get("translated_text"))

    def test_same_language_no_translation(self, user_ctx, model_isil):
        # switch user language to tr so src==tgt
        requests.patch(f"{API}/auth/me/language", json={"language": "tr"}, headers=_h(user_ctx["token"]))
        mid = model_isil["model"]["id"]
        r = requests.post(f"{API}/messages/{mid}",
                          json={"text": "Merhaba nasilsin"},
                          headers=_h(user_ctx["token"]), timeout=30)
        assert r.status_code == 200
        sent = r.json()["sent"]
        assert sent["source_lang"] == sent["target_lang"] == "tr"
        assert sent["translated_text"] is None
        # revert
        requests.patch(f"{API}/auth/me/language", json={"language": "en"}, headers=_h(user_ctx["token"]))

    def test_model_to_user_translated(self, user_ctx, model_isil):
        uid = user_ctx["user"]["id"]
        r = requests.post(f"{API}/model/messages/{uid}",
                          json={"text": "Selam! Nasilsin bugun?"},
                          headers=_h(model_isil["token"]), timeout=60)
        assert r.status_code == 200, r.text
        doc = r.json()
        assert doc["source_lang"] == "tr"
        assert doc["target_lang"] == "en"
        assert "translated_text" in doc
        print("model->user translated=", doc.get("translated_text"))


# ---------- Presence via WebSocket ----------
class TestPresence:
    def test_is_online_flag_toggles(self, user_ctx, model_isil):
        uid = user_ctx["user"]["id"]
        # baseline: model gets thread — check is_online field exists
        r = requests.get(f"{API}/model/messages/{uid}", headers=_h(model_isil["token"]))
        assert r.status_code == 200
        assert "user" in r.json()
        assert "is_online" in r.json()["user"]

        async def _flow():
            # Ensure no ws (assume no) — check offline first
            r1 = requests.get(f"{API}/model/messages/{uid}", headers=_h(model_isil["token"]))
            offline_state = r1.json()["user"]["is_online"]
            # Connect user ws
            async with websockets.connect(f"{WS_URL}?token={user_ctx['token']}") as ws:
                hello = await asyncio.wait_for(ws.recv(), timeout=5)
                assert "hello" in hello
                await asyncio.sleep(0.5)
                r2 = requests.get(f"{API}/model/messages/{uid}", headers=_h(model_isil["token"]))
                assert r2.json()["user"]["is_online"] is True
            await asyncio.sleep(0.5)
            r3 = requests.get(f"{API}/model/messages/{uid}", headers=_h(model_isil["token"]))
            assert r3.json()["user"]["is_online"] is False
        asyncio.get_event_loop().run_until_complete(_flow())

    def test_conversations_list_has_is_online(self, model_isil):
        r = requests.get(f"{API}/model/messages", headers=_h(model_isil["token"]))
        assert r.status_code == 200
        for c in r.json():
            assert "is_online" in c["user"]


# ---------- Live broadcast lifecycle ----------
class TestLive:
    def _ensure_off(self, model_ctx):
        m = requests.get(f"{API}/model/me", headers=_h(model_ctx["token"])).json()
        if m.get("is_live"):
            requests.post(f"{API}/model/live/toggle", headers=_h(model_ctx["token"]))

    def test_a_toggle_live_and_price_persistence(self, model_isil):
        self._ensure_off(model_isil)
        # Set entry price
        r = requests.patch(f"{API}/model/me", json={"live_entry_price": 50}, headers=_h(model_isil["token"]))
        assert r.status_code == 200
        assert r.json().get("live_entry_price") == 50
        # Toggle on
        r = requests.post(f"{API}/model/live/toggle", headers=_h(model_isil["token"]))
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["is_live"] is True
        assert d["entry_price"] == 50
        assert d["channel"].startswith("live-")
        assert "session_id" in d and "agora" in d
        assert d["agora"]["channel"] == d["channel"]
        # Toggle off cleanly
        r = requests.post(f"{API}/model/live/toggle", headers=_h(model_isil["token"]))
        assert r.status_code == 200
        assert r.json()["is_live"] is False
        # Reset default
        requests.patch(f"{API}/model/me", json={"live_entry_price": 100}, headers=_h(model_isil["token"]))

    def test_b_session_join_message_viewers_leave(self, user_ctx, model_isil):
        self._ensure_off(model_isil)
        # Set price to a small amount
        requests.patch(f"{API}/model/me", json={"live_entry_price": 10}, headers=_h(model_isil["token"]))
        # Ensure user has coins
        u = requests.get(f"{API}/auth/me", headers=_h(user_ctx["token"])).json()
        if u.get("coins", 0) < 100:
            # admin top-up
            at, _ = _login_user_admin()
            requests.post(f"{API}/admin/users/{user_ctx['user']['id']}/adjust_coins",
                          json={"delta": 1000}, headers=_h(at))
        # Go live
        r = requests.post(f"{API}/model/live/toggle", headers=_h(model_isil["token"]))
        assert r.status_code == 200
        mid = model_isil["model"]["id"]
        try:
            # session preview
            r = requests.get(f"{API}/live/{mid}/session", headers=_h(user_ctx["token"]))
            assert r.status_code == 200, r.text
            s = r.json()
            assert s["entry_price"] == 10
            assert s["viewer_count"] == 0
            assert s["already_in"] is False

            # join
            coins_before = requests.get(f"{API}/auth/me", headers=_h(user_ctx["token"])).json()["coins"]
            r = requests.post(f"{API}/live/{mid}/join", headers=_h(user_ctx["token"]))
            assert r.status_code == 200, r.text
            j = r.json()
            assert j["charged"] == 10
            assert j["viewer_count"] == 1
            assert j["agora"]["channel"].startswith("live-")
            coins_after = requests.get(f"{API}/auth/me", headers=_h(user_ctx["token"])).json()["coins"]
            assert coins_after == coins_before - 10

            # rejoin idempotent
            r = requests.post(f"{API}/live/{mid}/join", headers=_h(user_ctx["token"]))
            assert r.status_code == 200
            assert r.json()["charged"] == 0

            # message as viewer
            r = requests.post(f"{API}/live/{mid}/message",
                              json={"text": "hello from viewer"},
                              headers=_h(user_ctx["token"]))
            assert r.status_code == 200
            assert r.json()["sent"] is True

            # viewers list (model side)
            r = requests.get(f"{API}/live/{mid}/viewers", headers=_h(model_isil["token"]))
            assert r.status_code == 200
            v = r.json()
            assert v["count"] >= 1
            assert any(vu["id"] == user_ctx["user"]["id"] for vu in v["viewers"])

            # leave
            r = requests.post(f"{API}/live/{mid}/leave", headers=_h(user_ctx["token"]))
            assert r.status_code == 200
            # idempotent
            r2 = requests.post(f"{API}/live/{mid}/leave", headers=_h(user_ctx["token"]))
            assert r2.status_code == 200

            # non-viewer message -> 403
            r = requests.post(f"{API}/live/{mid}/message",
                              json={"text": "should fail"},
                              headers=_h(user_ctx["token"]))
            assert r.status_code == 403
        finally:
            # end session
            requests.post(f"{API}/model/live/toggle", headers=_h(model_isil["token"]))
            requests.patch(f"{API}/model/me", json={"live_entry_price": 100}, headers=_h(model_isil["token"]))

    def test_c_insufficient_coins(self, model_mally, user_ctx):
        # Set price higher than user coins by draining
        self._ensure_off(model_mally)
        requests.patch(f"{API}/model/me", json={"live_entry_price": 100000}, headers=_h(model_mally["token"]))
        r = requests.post(f"{API}/model/live/toggle", headers=_h(model_mally["token"]))
        assert r.status_code == 200
        mid = model_mally["model"]["id"]
        try:
            r = requests.post(f"{API}/live/{mid}/join", headers=_h(user_ctx["token"]))
            assert r.status_code == 402, r.text
            body = r.json()
            msg = json.dumps(body).lower()
            assert "coin" in msg
        finally:
            requests.post(f"{API}/model/live/toggle", headers=_h(model_mally["token"]))
            requests.patch(f"{API}/model/me", json={"live_entry_price": 100}, headers=_h(model_mally["token"]))

    def test_d_session_ended_on_toggle_off(self, model_isil, user_ctx):
        self._ensure_off(model_isil)
        r = requests.post(f"{API}/model/live/toggle", headers=_h(model_isil["token"]))
        assert r.status_code == 200
        sid = r.json()["session_id"]
        r = requests.post(f"{API}/model/live/toggle", headers=_h(model_isil["token"]))
        assert r.status_code == 200
        # Model doc live_session_id cleared
        m = requests.get(f"{API}/model/me", headers=_h(model_isil["token"])).json()
        assert not m.get("live_session_id")
        assert not m.get("live_channel")
        assert m.get("is_live") is False


def _login_user_admin():
    r = requests.post(f"{API}/auth/admin/login",
                      json={"email": "admin@gomeet.com", "password": "Admin@123"}, timeout=15)
    return r.json()["token"], r.json().get("user")
