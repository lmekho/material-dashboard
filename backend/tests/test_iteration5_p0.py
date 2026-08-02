"""P0 backend tests for GoMeet iteration 5.
Covers: reports flow, admin user/model actions, admin messages to models,
match/decide auto-intro message, busy tracking on calls, payout minimum,
model blocks list/delete.
"""
import os
import time
import uuid
import pytest
import requests

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL", "https://live-model-connect.preview.emergentagent.com").rstrip("/")
API = f"{BASE_URL}/api"

USER_EMAIL = "demo@gomeet.com"
USER_PASS = "Demo@123"
MODEL_EMAIL = "isil@gomeet.com"    # for admin messaging + notices
MODEL2_EMAIL = "mally@gomeet.com"  # for busy + payout
MODEL3_EMAIL = "bebel@gomeet.com"  # spare
MODEL_PASS = "Model@123"
ADMIN_EMAIL = "admin@gomeet.com"
ADMIN_PASS = "Admin@123"


# ---------- fixtures ----------
def _login_user(email, password):
    r = requests.post(f"{API}/auth/login", json={"email": email, "password": password}, timeout=15)
    return r


def _login_model(email, password):
    r = requests.post(f"{API}/model/auth/login", json={"email": email, "password": password}, timeout=15)
    return r


def _login_admin():
    r = requests.post(f"{API}/auth/admin/login", json={"email": ADMIN_EMAIL, "password": ADMIN_PASS}, timeout=15)
    r.raise_for_status()
    return r.json()["token"]


@pytest.fixture(scope="module")
def admin_token():
    return _login_admin()


@pytest.fixture(scope="module")
def user_token():
    r = _login_user(USER_EMAIL, USER_PASS)
    assert r.status_code == 200, r.text
    return r.json()["token"]


@pytest.fixture(scope="module")
def user_id(user_token):
    r = requests.get(f"{API}/auth/me", headers={"Authorization": f"Bearer {user_token}"}, timeout=10)
    assert r.status_code == 200, r.text
    return r.json()["id"]


@pytest.fixture(scope="module")
def model_token():
    r = _login_model(MODEL_EMAIL, MODEL_PASS)
    assert r.status_code == 200, r.text
    return r.json()["token"]


@pytest.fixture(scope="module")
def model_id(model_token):
    r = requests.get(f"{API}/model/me", headers={"Authorization": f"Bearer {model_token}"}, timeout=10)
    assert r.status_code == 200, r.text
    return r.json()["id"]


@pytest.fixture(scope="module")
def model2_token():
    r = _login_model(MODEL2_EMAIL, MODEL_PASS)
    assert r.status_code == 200, r.text
    return r.json()["token"]


@pytest.fixture(scope="module")
def model2_id(model2_token):
    r = requests.get(f"{API}/model/me", headers={"Authorization": f"Bearer {model2_token}"}, timeout=10)
    return r.json()["id"]


def _auth(token):
    return {"Authorization": f"Bearer {token}"}


# ---------- Reports ----------
class TestReports:
    def test_user_reports_model(self, user_token, model_id, admin_token):
        payload = {"target_kind": "model", "target_id": model_id,
                   "reason": "spam", "details": "TEST_report by user"}
        r = requests.post(f"{API}/reports", json=payload, headers=_auth(user_token))
        assert r.status_code == 200, r.text
        rep = r.json()
        assert rep["target_kind"] == "model"
        assert rep["target_id"] == model_id
        assert rep["target_name"]
        assert rep["status"] == "open"
        assert rep["reporter_role"] == "user"
        pytest.report_id_from_user = rep["id"]

    def test_model_reports_user(self, model_token, user_id):
        payload = {"target_kind": "user", "target_id": user_id,
                   "reason": "harassment", "details": "TEST_report by model"}
        r = requests.post(f"{API}/reports", json=payload, headers=_auth(model_token))
        assert r.status_code == 200, r.text
        rep = r.json()
        assert rep["target_kind"] == "user"
        assert rep["reporter_role"] == "model"
        assert rep["status"] == "open"
        pytest.report_id_from_model = rep["id"]

    def test_admin_lists_reports(self, admin_token):
        r = requests.get(f"{API}/admin/reports", headers=_auth(admin_token))
        assert r.status_code == 200
        arr = r.json()
        assert isinstance(arr, list) and len(arr) >= 2
        ids = {x["id"] for x in arr}
        assert pytest.report_id_from_user in ids
        assert pytest.report_id_from_model in ids
        for r_ in arr:
            assert "reporter_name" in r_
            assert "target" in r_
            if r_["target"] is not None:
                assert "is_disabled" in r_["target"] or r_["target"].get("id")

    def test_admin_patch_report_status(self, admin_token):
        rid = pytest.report_id_from_user
        for s in ("reviewed", "dismissed", "actioned"):
            r = requests.patch(f"{API}/admin/reports/{rid}", json={"status": s}, headers=_auth(admin_token))
            assert r.status_code == 200, r.text
        # invalid status
        r = requests.patch(f"{API}/admin/reports/{rid}", json={"status": "bogus"}, headers=_auth(admin_token))
        assert r.status_code == 400


# ---------- Admin actions on user ----------
class TestAdminUserActions:
    def test_disable_and_relogin_blocked_then_enable(self, admin_token, user_id):
        # disable
        r = requests.post(f"{API}/admin/users/{user_id}/action",
                          json={"action": "disable", "message": "TEST_disable reason"},
                          headers=_auth(admin_token))
        assert r.status_code == 200, r.text
        # login now returns 403
        r2 = _login_user(USER_EMAIL, USER_PASS)
        assert r2.status_code == 403, r2.text
        assert "disable" in r2.text.lower() or "TEST_disable reason" in r2.text
        # re-enable
        r3 = requests.post(f"{API}/admin/users/{user_id}/action",
                           json={"action": "enable"}, headers=_auth(admin_token))
        assert r3.status_code == 200
        # login works again
        r4 = _login_user(USER_EMAIL, USER_PASS)
        assert r4.status_code == 200

    def test_warn_user(self, admin_token, user_id):
        r = requests.post(f"{API}/admin/users/{user_id}/action",
                          json={"action": "warn", "message": "TEST_warning"},
                          headers=_auth(admin_token))
        assert r.status_code == 200
        assert r.json().get("action") == "warn"


# ---------- Admin actions on model + messages ----------
class TestAdminModelActionsAndMessages:
    def test_disable_model_blocks_login_then_enable(self, admin_token):
        # login to get id (fresh, no fixture dep)
        rlog = _login_model(MODEL3_EMAIL, MODEL_PASS)
        assert rlog.status_code == 200, rlog.text
        mid = requests.get(f"{API}/model/me", headers=_auth(rlog.json()["token"])).json()["id"]

        r = requests.post(f"{API}/admin/models/{mid}/action",
                          json={"action": "disable", "message": "TEST_model disabled"},
                          headers=_auth(admin_token))
        assert r.status_code == 200
        # verify model doc is_online/is_live flipped
        r2 = requests.get(f"{API}/models/{mid}")
        # /models/{id} may return only online models; use admin listing check via model login instead
        # Try model login → should 403
        rl = _login_model(MODEL3_EMAIL, MODEL_PASS)
        assert rl.status_code == 403, rl.text
        # re-enable
        r3 = requests.post(f"{API}/admin/models/{mid}/action",
                           json={"action": "enable"}, headers=_auth(admin_token))
        assert r3.status_code == 200
        rl2 = _login_model(MODEL3_EMAIL, MODEL_PASS)
        assert rl2.status_code == 200

    def test_admin_message_to_model_and_read(self, admin_token, model_token, model_id):
        text = f"TEST_notice {uuid.uuid4().hex[:6]}"
        r = requests.post(f"{API}/admin/models/{model_id}/message",
                          json={"text": text, "warning": True},
                          headers=_auth(admin_token))
        assert r.status_code == 200, r.text
        msg = r.json()
        assert msg["text"] == text
        assert msg["warning"] is True
        assert msg["read"] is False
        mid = msg["id"]
        # model fetches its admin messages
        r2 = requests.get(f"{API}/model/admin_messages", headers=_auth(model_token))
        assert r2.status_code == 200
        arr = r2.json()
        assert any(m["id"] == mid for m in arr)
        # mark read
        r3 = requests.post(f"{API}/model/admin_messages/{mid}/read", headers=_auth(model_token))
        assert r3.status_code == 200
        # verify read=True
        r4 = requests.get(f"{API}/model/admin_messages", headers=_auth(model_token)).json()
        got = next(m for m in r4 if m["id"] == mid)
        assert got["read"] is True


# ---------- match/decide auto message ----------
class TestMatchAutoIntro:
    def test_match_decide_liked_injects_message(self, user_token, model_token, model_id):
        r = requests.post(f"{API}/match/decide",
                          json={"target_model_id": model_id, "liked": True},
                          headers=_auth(user_token))
        assert r.status_code == 200
        assert r.json().get("match") is True
        # small wait for insert
        time.sleep(0.3)
        # user's own message thread
        r2 = requests.get(f"{API}/messages/{model_id}", headers=_auth(user_token))
        assert r2.status_code == 200, r2.text
        data = r2.json()
        msgs = data["messages"] if isinstance(data, dict) else data
        intros = [m for m in msgs if isinstance(m, dict) and m.get("is_match_intro")]
        assert intros, f"no is_match_intro message found in {msgs}"
        last = intros[-1]
        assert last["sender"] == "user"
        assert "First Impressions" in last["text"]


# ---------- Busy tracking ----------
class TestBusyTracking:
    def _ensure_model_online(self, mtoken):
        # make model online
        r = requests.get(f"{API}/model/me", headers=_auth(mtoken)).json()
        if not r.get("is_online"):
            requests.post(f"{API}/model/toggle_online", headers=_auth(mtoken))

    def test_start_call_marks_busy_second_call_409(self, user_token, model2_token, model2_id, admin_token, user_id):
        # Ensure the user has enough coins
        me = requests.get(f"{API}/auth/me", headers=_auth(user_token)).json()
        if me.get("coins", 0) < 1000:
            requests.post(f"{API}/admin/users/{user_id}/adjust_coins",
                          json={"delta": 5000}, headers=_auth(admin_token))
        self._ensure_model_online(model2_token)
        # start call
        r = requests.post(f"{API}/calls/start",
                          json={"model_id": model2_id, "kind": "standard"},
                          headers=_auth(user_token))
        assert r.status_code == 200, r.text
        call_id = r.json()["id"]
        # verify is_busy=True
        m = requests.get(f"{API}/models/{model2_id}").json()
        assert m.get("is_busy") is True
        # second call attempt → 409
        r2 = requests.post(f"{API}/calls/start",
                           json={"model_id": model2_id, "kind": "standard"},
                           headers=_auth(user_token))
        assert r2.status_code == 409, r2.text
        # end call → is_busy=False
        r3 = requests.post(f"{API}/calls/{call_id}/end", headers=_auth(user_token))
        assert r3.status_code == 200
        m2 = requests.get(f"{API}/models/{model2_id}").json()
        assert m2.get("is_busy") is False

    def test_model_end_and_decline_clear_busy(self, user_token, model2_token, model2_id):
        self._ensure_model_online(model2_token)
        # start
        r = requests.post(f"{API}/calls/start",
                          json={"model_id": model2_id, "kind": "standard"},
                          headers=_auth(user_token))
        assert r.status_code == 200, r.text
        call_id = r.json()["id"]
        # model ends
        r2 = requests.post(f"{API}/model/calls/{call_id}/end", headers=_auth(model2_token))
        assert r2.status_code == 200
        assert requests.get(f"{API}/models/{model2_id}").json().get("is_busy") is False

        # start another, model declines
        r3 = requests.post(f"{API}/calls/start",
                           json={"model_id": model2_id, "kind": "standard"},
                           headers=_auth(user_token))
        assert r3.status_code == 200, r3.text
        cid2 = r3.json()["id"]
        r4 = requests.post(f"{API}/model/calls/{cid2}/decline", headers=_auth(model2_token))
        assert r4.status_code == 200
        assert requests.get(f"{API}/models/{model2_id}").json().get("is_busy") is False


# ---------- Payout minimum ----------
class TestPayoutMin:
    def test_payout_below_min_400(self, model2_token):
        # ensure a payout method exists first
        r0 = requests.get(f"{API}/model/me", headers=_auth(model2_token)).json()
        if not r0.get("payout_method"):
            requests.post(f"{API}/model/payout/method",
                          json={"type": "bank", "details": {"account": "TEST", "bank": "TEST"}},
                          headers=_auth(model2_token))
        r = requests.post(f"{API}/model/payout/request",
                          json={"coins": 500},
                          headers=_auth(model2_token))
        assert r.status_code == 400
        assert "10000" in r.text


# ---------- Model blocks list ----------
class TestModelBlocks:
    def test_get_blocks_and_delete(self, user_token, user_id, model_token):
        # block the user
        requests.post(f"{API}/model/block/{user_id}", headers=_auth(model_token))
        r = requests.get(f"{API}/model/blocks", headers=_auth(model_token))
        assert r.status_code == 200
        arr = r.json()
        assert any((it.get("user") or {}).get("id") == user_id for it in arr), arr
        # delete
        r2 = requests.delete(f"{API}/model/block/{user_id}", headers=_auth(model_token))
        assert r2.status_code == 200
        arr2 = requests.get(f"{API}/model/blocks", headers=_auth(model_token)).json()
        assert not any((it.get("user") or {}).get("id") == user_id for it in arr2)
