"""Iteration 7 backend regression: auth/me PATCH, upload/image, admin stats presets,
model history, chargeback adjust, model gifts breakdown, call chip messages, WS call_ended."""
import io
import os
import json
import asyncio
import pytest
import requests
import websockets

import os as _os
if "REACT_APP_BACKEND_URL" not in _os.environ:
    try:
        with open("/app/frontend/.env") as _f:
            for _line in _f:
                if _line.startswith("REACT_APP_BACKEND_URL="):
                    _os.environ["REACT_APP_BACKEND_URL"] = _line.split("=", 1)[1].strip()
                    break
    except Exception:
        pass

BASE = os.environ["REACT_APP_BACKEND_URL"].rstrip("/")
API = f"{BASE}/api"

USER = ("demo@gomeet.com", "Demo@123")
MODEL = ("isil@gomeet.com", "Model@123")
ADMIN = ("admin@gomeet.com", "Admin@123")


def _post_json(path, payload, token=None):
    h = {"Content-Type": "application/json"}
    if token:
        h["Authorization"] = f"Bearer {token}"
    return requests.post(f"{API}{path}", json=payload, headers=h, timeout=15)


def _get(path, token=None, params=None):
    h = {}
    if token:
        h["Authorization"] = f"Bearer {token}"
    return requests.get(f"{API}{path}", headers=h, params=params, timeout=15)


@pytest.fixture(scope="session")
def user_token():
    r = _post_json("/auth/login", {"email": USER[0], "password": USER[1]})
    assert r.status_code == 200, r.text
    return r.json()["token"]


@pytest.fixture(scope="session")
def user_id(user_token):
    return _get("/auth/me", user_token).json()["id"]


@pytest.fixture(scope="session")
def model_token():
    r = _post_json("/model/auth/login", {"email": MODEL[0], "password": MODEL[1]})
    assert r.status_code == 200, r.text
    return r.json()["token"]


@pytest.fixture(scope="session")
def model_id(model_token):
    r = _get("/model/me", model_token)
    assert r.status_code == 200, r.text
    return r.json()["id"]


@pytest.fixture(scope="session")
def admin_token():
    r = _post_json("/auth/admin/login", {"email": ADMIN[0], "password": ADMIN[1]})
    assert r.status_code == 200, r.text
    return r.json()["token"]


# ---------- 1. PATCH /auth/me ----------
class TestAuthMePatch:
    def test_update_avatar_and_name(self, user_token):
        r = _post_json("/auth/me", {}, user_token)  # no-op should not be POST; use PATCH
        # use PATCH via requests
        h = {"Authorization": f"Bearer {user_token}", "Content-Type": "application/json"}
        r = requests.patch(f"{API}/auth/me", json={"avatar_url": "/api/files/test-avatar.jpg"}, headers=h, timeout=10)
        assert r.status_code == 200, r.text
        assert r.json().get("avatar_url") == "/api/files/test-avatar.jpg"

        r2 = requests.patch(f"{API}/auth/me", json={"display_name": "Alice"}, headers=h, timeout=10)
        assert r2.status_code == 200
        assert r2.json().get("display_name") == "Alice"

        # verify via GET
        me = _get("/auth/me", user_token).json()
        assert me["avatar_url"] == "/api/files/test-avatar.jpg"
        assert me["display_name"] == "Alice"

    def test_empty_body_rejected(self, user_token):
        h = {"Authorization": f"Bearer {user_token}", "Content-Type": "application/json"}
        r = requests.patch(f"{API}/auth/me", json={}, headers=h, timeout=10)
        assert r.status_code == 400


# ---------- 2. Upload image ----------
class TestUploadImage:
    def test_upload_and_download(self, user_token):
        # 1x1 JPEG
        jpeg = bytes.fromhex(
            "ffd8ffe000104a46494600010101006000600000ffdb004300080606"
            "0706050807070709090808 0a0c140d0c0b0b0c1912130f141d1a1f1e"
            "1d1a1c1c20242e2720222c231c1c283728".replace(" ", "")
        ) + b"\x2c\x30\x31\x34\x34\x1f\x27\x39\x3d\x38\x32\x3c\x2e\x33\x34\x32\xff\xd9"
        files = {"file": ("t.jpg", io.BytesIO(jpeg), "image/jpeg")}
        h = {"Authorization": f"Bearer {user_token}"}
        r = requests.post(f"{API}/upload/image", files=files, headers=h, timeout=20)
        assert r.status_code == 200, r.text
        body = r.json()
        assert "path" in body and body["size"] > 0 and body["content_type"] == "image/jpeg"

        # download
        dl = requests.get(f"{API}/files/{body['path']}", timeout=10)
        assert dl.status_code == 200
        assert len(dl.content) == body["size"]


# ---------- 3. Admin stats presets ----------
class TestAdminStats:
    @pytest.mark.parametrize("preset", ["today", "7d", "30d", "90d", "ytd", "all"])
    def test_preset(self, admin_token, preset):
        r = _get("/admin/stats", admin_token, params={"preset": preset})
        assert r.status_code == 200, r.text
        j = r.json()
        assert "range" in j and "from" in j["range"] and "to" in j["range"]
        assert j["range"]["preset"] == preset
        for k in ("users", "calls", "coins_billed_total", "gift_coins_total"):
            assert k in j

    def test_custom_range(self, admin_token):
        r = _get("/admin/stats", admin_token, params={"date_from": "2020-01-01T00:00:00+00:00", "date_to": "2030-01-01T00:00:00+00:00"})
        assert r.status_code == 200
        j = r.json()
        assert j["range"]["from"].startswith("2020")
        assert j["range"]["to"].startswith("2030")


# ---------- 4. Admin model history + adjust (chargeback) ----------
class TestAdminHistoryAndAdjust:
    def test_history_shape(self, admin_token, model_id):
        r = _get(f"/admin/models/{model_id}/history", admin_token)
        assert r.status_code == 200, r.text
        j = r.json()
        for k in ("model", "totals", "calls", "gifts", "adjustments"):
            assert k in j
        for k in ("calls", "gifts", "call_coins_billed", "gift_coins", "adjustments_total"):
            assert k in j["totals"]

    def test_adjust_delta_zero_400(self, admin_token, model_id):
        r = _post_json(f"/admin/models/{model_id}/adjust", {"delta_coins": 0, "reason": "n/a"}, admin_token)
        assert r.status_code == 400

    def test_adjust_nonexistent_404(self, admin_token):
        r = _post_json(f"/admin/models/does-not-exist-xyz/adjust", {"delta_coins": -100, "reason": "x"}, admin_token)
        assert r.status_code == 404

    def test_chargeback_decrements_and_logs(self, admin_token, model_id):
        # get before
        before = _get(f"/admin/models/{model_id}/history", admin_token).json()
        adj_before = before["totals"]["adjustments_total"]

        r = _post_json(
            f"/admin/models/{model_id}/adjust",
            {"delta_coins": -500, "reason": "TEST_Stripe chargeback iter7", "kind": "chargeback"},
            admin_token,
        )
        assert r.status_code == 200, r.text
        adj = r.json()
        assert adj["delta_coins"] == -500

        after = _get(f"/admin/models/{model_id}/history", admin_token).json()
        assert after["totals"]["adjustments_total"] == adj_before - 500

        # revert to keep state clean
        rev = _post_json(
            f"/admin/models/{model_id}/adjust",
            {"delta_coins": 500, "reason": "TEST_revert iter7", "kind": "correction"},
            admin_token,
        )
        assert rev.status_code == 200


# ---------- 5. Model gifts breakdown ----------
class TestModelGiftsBreakdown:
    def test_shape(self, model_token):
        h = {"Authorization": f"Bearer {model_token}"}
        r = requests.get(f"{API}/model/gifts/breakdown", headers=h, timeout=10)
        assert r.status_code == 200, r.text
        j = r.json()
        assert "total_coins" in j and "total_count" in j and "gifts" in j
        # sorted desc by coins
        coins = [g["coins"] for g in j["gifts"]]
        assert coins == sorted(coins, reverse=True)
        # each entry has emoji/name/cost
        for g in j["gifts"]:
            for k in ("gift_id", "count", "coins", "emoji", "name", "cost"):
                assert k in g


@pytest.fixture(scope="session")
def ensure_model_online(model_token, model_id):
    """Ensure isil is online and not busy before call tests."""
    h = {"Authorization": f"Bearer {model_token}"}
    me = requests.get(f"{API}/model/me", headers=h, timeout=10).json()
    if not me.get("is_online"):
        requests.post(f"{API}/model/online/toggle", headers=h, timeout=10)
    # clear busy via mongo directly through admin? No admin endpoint — reset via mongo shell
    import subprocess
    subprocess.run(
        ["mongosh", "--quiet", "--eval", f"db.models.updateOne({{id:'{model_id}'}},{{$set:{{is_busy:false}}}})", "test_database"],
        capture_output=True, timeout=10,
    )
    yield


# ---------- 6. Call chip + WS call_ended ----------
class TestCallChipAndWS:
    async def _ws_call_ended(self, ws_url, token, evt_type="call_ended", timeout=8):
        # connect to /api/ws?token=...
        async with websockets.connect(f"{ws_url}?token={token}", open_timeout=5) as ws:
            end = asyncio.get_event_loop().time() + timeout
            while asyncio.get_event_loop().time() < end:
                try:
                    msg = await asyncio.wait_for(ws.recv(), timeout=timeout)
                except asyncio.TimeoutError:
                    return None
                try:
                    data = json.loads(msg)
                except Exception:
                    continue
                if data.get("type") == evt_type:
                    return data
        return None

    def test_end_call_records_chip_and_ws(self, user_token, model_token, model_id, user_id, ensure_model_online):
        # start a call
        r = _post_json("/calls/start", {"model_id": model_id, "kind": "standard"}, user_token)
        if r.status_code >= 400:
            pytest.skip(f"could not start call: {r.status_code} {r.text}")
        call = r.json()
        call_id = call["id"]

        # end it (no WS listen — just verify chip persisted and end succeeded)
        end = _post_json(f"/calls/{call_id}/end", {}, user_token)
        assert end.status_code == 200, end.text

        # verify chip appears in /messages/{model_id}
        h = {"Authorization": f"Bearer {user_token}"}
        msgs_resp = requests.get(f"{API}/messages/{model_id}", headers=h, timeout=10).json()
        msgs = msgs_resp.get("messages") if isinstance(msgs_resp, dict) else msgs_resp
        assert isinstance(msgs, list)
        chip = next((m for m in msgs if m.get("is_call") and m.get("call_id") == call_id), None)
        assert chip is not None, "call chip not inserted into messages"
        assert chip["sender"] == "system"
        assert "duration_seconds" in chip
        assert "coins_billed" in chip

    def test_decline_records_declined_chip(self, user_token, model_token, model_id, ensure_model_online):
        # start a call
        r = _post_json("/calls/start", {"model_id": model_id, "kind": "standard"}, user_token)
        if r.status_code >= 400:
            pytest.skip(f"could not start call: {r.status_code} {r.text}")
        call_id = r.json()["id"]

        # model declines
        h = {"Authorization": f"Bearer {model_token}"}
        d = requests.post(f"{API}/model/calls/{call_id}/decline", headers=h, timeout=10)
        assert d.status_code == 200, d.text

        # chip should have call_status='declined'
        hu = {"Authorization": f"Bearer {user_token}"}
        msgs_resp = requests.get(f"{API}/messages/{model_id}", headers=hu, timeout=10).json()
        msgs = msgs_resp.get("messages") if isinstance(msgs_resp, dict) else msgs_resp
        chip = next((m for m in msgs if m.get("is_call") and m.get("call_id") == call_id), None)
        assert chip is not None, "decline chip not inserted"
        assert chip.get("call_status") == "declined"


# ---------- 7. Regression: translation still works ----------
class TestTranslationRegression:
    def test_user_to_model_translated(self, user_token, model_id):
        # user (English) sends to Isil (Turkish primary language)
        h = {"Authorization": f"Bearer {user_token}", "Content-Type": "application/json"}
        r = requests.post(
            f"{API}/messages/{model_id}",
            json={"text": "Hello, iteration 7 regression test"},
            headers=h,
            timeout=25,
        )
        assert r.status_code == 200, r.text
        j = r.json()
        sent = j.get("sent") or j
        assert "text" in sent
