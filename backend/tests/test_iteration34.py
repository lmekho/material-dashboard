"""Iteration 34 — take-private no-early-end, refund-before-accept, model name/live_title,
live_entry_price=0 respected. See /app/test_reports/iteration_33.json for prev context."""
import os
import time
import pytest
import requests

def _read_frontend_env():
    try:
        with open("/app/frontend/.env") as f:
            for line in f:
                if line.startswith("REACT_APP_BACKEND_URL="):
                    return line.split("=", 1)[1].strip().rstrip("/")
    except Exception:
        return None
    return None

BASE_URL = (os.environ.get("REACT_APP_BACKEND_URL") or _read_frontend_env() or "").rstrip("/")
assert BASE_URL, "REACT_APP_BACKEND_URL not configured"
API = f"{BASE_URL}/api"

DEMO_EMAIL = "demo@gomeet.com"
DEMO_PASSWORD = "Demo@123"
ISIL_EMAIL = "isil@gomeet.com"
MALLY_EMAIL = "mally@gomeet.com"
MODEL_PW = "Model@123"


def _login_user(email, pw):
    r = requests.post(f"{API}/auth/login", json={"email": email, "password": pw}, timeout=15)
    assert r.status_code == 200, r.text
    return r.json()["token"]


def _login_model(email, pw):
    r = requests.post(f"{API}/model/auth/login", json={"email": email, "password": pw}, timeout=15)
    assert r.status_code == 200, r.text
    return r.json()["token"]


def _h(tok):
    return {"Authorization": f"Bearer {tok}", "Content-Type": "application/json"}


@pytest.fixture(scope="module")
def demo_tok():
    return _login_user(DEMO_EMAIL, DEMO_PASSWORD)


@pytest.fixture(scope="module")
def isil_tok():
    return _login_model(ISIL_EMAIL, MODEL_PW)


@pytest.fixture(scope="module")
def mally_tok():
    return _login_model(MALLY_EMAIL, MODEL_PW)


def _model_me(tok):
    r = requests.get(f"{API}/model/me", headers=_h(tok), timeout=15)
    assert r.status_code == 200, r.text
    return r.json()


def _user_me(tok):
    r = requests.get(f"{API}/auth/me", headers=_h(tok), timeout=15)
    assert r.status_code == 200, r.text
    return r.json()


def _patch_model(tok, body):
    r = requests.patch(f"{API}/model/me", headers=_h(tok), json=body, timeout=15)
    return r


def _set_isil_live(isil_tok, live: bool):
    m = _model_me(isil_tok)
    if bool(m.get("is_live")) != live:
        r = requests.post(f"{API}/model/live/toggle", headers=_h(isil_tok), timeout=15)
        assert r.status_code == 200, r.text
    m = _model_me(isil_tok)
    assert bool(m.get("is_live")) is live, f"Expected is_live={live}, got {m.get('is_live')}"
    return m


def _ensure_coins(user_email, user_pw, at_least=2000):
    """Login as admin and top up demo user coins if needed."""
    tok = _login_user(user_email, user_pw)
    me = _user_me(tok)
    if me.get("coins", 0) >= at_least:
        return tok
    # try admin path
    admin_r = requests.post(f"{API}/admin/auth/login", json={"email": "admin@gomeet.com", "password": "Admin@123"}, timeout=15)
    if admin_r.status_code == 200:
        atok = admin_r.json().get("token")
        delta = at_least - me.get("coins", 0)
        requests.post(f"{API}/admin/users/{me['id']}/coins", headers=_h(atok), json={"delta": delta}, timeout=15)
    return _login_user(user_email, user_pw)


@pytest.fixture(scope="module", autouse=True)
def _seed(isil_tok, demo_tok):
    # ensure isil not busy, not live at start; sane fees
    m = _model_me(isil_tok)
    if m.get("is_live"):
        requests.post(f"{API}/model/live/toggle", headers=_h(isil_tok), timeout=15)
    _patch_model(isil_tok, {"take_private_fee": 500, "private_price_per_min": 240, "live_entry_price": 20, "live_title": ""})
    yield
    m = _model_me(isil_tok)
    if m.get("is_live"):
        requests.post(f"{API}/model/live/toggle", headers=_h(isil_tok), timeout=15)


# ------------------------ ModelUpdateIn: name + live_title -----------------------

class TestModelProfileUpdates:
    def test_patch_name_valid(self, isil_tok):
        r = _patch_model(isil_tok, {"name": "Isil Star"})
        assert r.status_code == 200, r.text
        assert r.json()["name"] == "Isil Star"

    def test_patch_name_too_short_400(self, isil_tok):
        r = _patch_model(isil_tok, {"name": "A"})
        assert r.status_code == 400

    def test_patch_name_over_60_truncated(self, isil_tok):
        long = "X" * 100
        r = _patch_model(isil_tok, {"name": long})
        assert r.status_code == 200
        assert len(r.json()["name"]) == 60
        # restore
        _patch_model(isil_tok, {"name": "Isil"})

    def test_patch_live_title(self, isil_tok):
        r = _patch_model(isil_tok, {"live_title": "Friday karaoke"})
        assert r.status_code == 200, r.text
        assert r.json().get("live_title") == "Friday karaoke"

    def test_models_endpoint_returns_live_title(self, isil_tok, demo_tok):
        _patch_model(isil_tok, {"live_title": "Friday karaoke"})
        _set_isil_live(isil_tok, True)
        try:
            r = requests.get(f"{API}/models?filter=live", headers=_h(demo_tok), timeout=15)
            assert r.status_code == 200
            found = [m for m in r.json() if m.get("id") == _model_me(isil_tok)["id"]]
            assert found and found[0].get("live_title") == "Friday karaoke"
            # also verify the live_sessions doc has the title
            sess_r = requests.get(f"{API}/live/sessions", headers=_h(demo_tok), timeout=15)
            assert sess_r.status_code == 200
        finally:
            _set_isil_live(isil_tok, False)


# ------------------------ live_entry_price 0 => FREE -----------------------

class TestEntryPriceZero:
    def test_entry_price_zero_persists(self, isil_tok, demo_tok):
        r = _patch_model(isil_tok, {"live_entry_price": 0})
        assert r.status_code == 200
        assert r.json()["live_entry_price"] == 0
        _set_isil_live(isil_tok, True)
        try:
            r = requests.get(f"{API}/models?filter=live", headers=_h(demo_tok), timeout=15)
            isil_id = _model_me(isil_tok)["id"]
            found = [m for m in r.json() if m.get("id") == isil_id]
            assert found
            assert found[0].get("live_entry_price") == 0, f"Expected 0, got {found[0].get('live_entry_price')}"
        finally:
            _set_isil_live(isil_tok, False)
            _patch_model(isil_tok, {"live_entry_price": 20})


# ------------------------ Take-private no-early-end + accept + refund -----------------------

class TestTakePrivateFlow:
    def test_private_request_does_not_end_live(self, isil_tok, demo_tok):
        _patch_model(isil_tok, {"take_private_fee": 500, "private_price_per_min": 240})
        _set_isil_live(isil_tok, True)
        # ensure demo has enough coins
        tok = _ensure_coins(DEMO_EMAIL, DEMO_PASSWORD, 2000)
        r = requests.post(f"{API}/live/{_model_me(isil_tok)['id']}/private_request", headers=_h(tok), timeout=15)
        assert r.status_code == 200, r.text
        call = r.json()
        assert call["kind"] == "private_from_live"
        assert call["coins_billed"] == 740
        # Live must still be running
        m = _model_me(isil_tok)
        assert m["is_live"] is True, "Live must NOT end on private_request; only on accept"
        assert m.get("is_busy") in (False, None), "is_busy should flip only on accept"
        # cancel by user -> refund
        pre = _user_me(tok)["coins"]
        end_r = requests.post(f"{API}/calls/{call['id']}/end", headers=_h(tok), timeout=15)
        assert end_r.status_code == 200
        post = _user_me(tok)["coins"]
        assert post - pre == 740, f"Refund expected 740, got {post - pre}"
        # live still up (not ended by user cancel)
        m = _model_me(isil_tok)
        assert m["is_live"] is True
        _set_isil_live(isil_tok, False)

    def test_model_accept_ends_live_and_marks_busy(self, isil_tok):
        _set_isil_live(isil_tok, True)
        tok = _ensure_coins(DEMO_EMAIL, DEMO_PASSWORD, 2000)
        isil_id = _model_me(isil_tok)["id"]
        r = requests.post(f"{API}/live/{isil_id}/private_request", headers=_h(tok), timeout=15)
        assert r.status_code == 200
        call = r.json()
        # session id BEFORE accept
        m_before = _model_me(isil_tok)
        sid = m_before.get("live_session_id")
        # accept
        acc = requests.post(f"{API}/model/calls/{call['id']}/accept", headers=_h(isil_tok), timeout=15)
        assert acc.status_code == 200, acc.text
        assert acc.json().get("accepted") is True
        m = _model_me(isil_tok)
        assert m["is_live"] is False, "Live must end on accept for private_from_live"
        assert m.get("is_busy") is True, "is_busy must flip True on accept"
        # verify session row marked ended with reason
        # via GET single session isn't public — hit /live/sessions to confirm isil not listed
        # cleanup: model ends the call
        requests.post(f"{API}/model/calls/{call['id']}/end", headers=_h(isil_tok), timeout=15)
        # cleanup busy
        m = _model_me(isil_tok)
        # ensure not busy at end
        # (model_end_call flips busy=False)

    def test_model_accept_regular_private_does_not_end_live(self, isil_tok, mally_tok):
        """A NON-private_from_live call must only flip is_busy on accept, not touch live."""
        # mally starts live but the call is a normal /calls/start (kind=private) on ISIL
        _set_isil_live(isil_tok, True)
        try:
            tok = _ensure_coins(DEMO_EMAIL, DEMO_PASSWORD, 2000)
            isil_id = _model_me(isil_tok)["id"]
            # regular private call — should be blocked because isil.is_live=True
            r = requests.post(f"{API}/calls/start", headers=_h(tok), json={"model_id": isil_id, "kind": "private"}, timeout=15)
            # per iter-33: 409 with 'broadcasting live'
            assert r.status_code == 409
        finally:
            _set_isil_live(isil_tok, False)
        # regular private on isil while NOT live
        tok = _ensure_coins(DEMO_EMAIL, DEMO_PASSWORD, 2000)
        isil_id = _model_me(isil_tok)["id"]
        r = requests.post(f"{API}/calls/start", headers=_h(tok), json={"model_id": isil_id, "kind": "private"}, timeout=15)
        assert r.status_code == 200, r.text
        call = r.json()
        # accept
        acc = requests.post(f"{API}/model/calls/{call['id']}/accept", headers=_h(isil_tok), timeout=15)
        assert acc.status_code == 200
        m = _model_me(isil_tok)
        assert m.get("is_busy") is True
        assert m.get("is_live") in (False, None)  # was never live
        # cleanup
        requests.post(f"{API}/model/calls/{call['id']}/end", headers=_h(isil_tok), timeout=15)

    def test_model_decline_refunds_keeps_live(self, isil_tok):
        _set_isil_live(isil_tok, True)
        try:
            tok = _ensure_coins(DEMO_EMAIL, DEMO_PASSWORD, 2000)
            isil_id = _model_me(isil_tok)["id"]
            pre = _user_me(tok)["coins"]
            r = requests.post(f"{API}/live/{isil_id}/private_request", headers=_h(tok), timeout=15)
            assert r.status_code == 200
            call = r.json()
            mid = _user_me(tok)["coins"]
            assert pre - mid == 740
            # model declines
            dec = requests.post(f"{API}/model/calls/{call['id']}/decline", headers=_h(isil_tok), timeout=15)
            assert dec.status_code == 200
            assert dec.json().get("refunded") == 740
            post = _user_me(tok)["coins"]
            assert post == pre
            # live still running
            m = _model_me(isil_tok)
            assert m["is_live"] is True
        finally:
            _set_isil_live(isil_tok, False)

    def test_end_after_accept_no_refund(self, isil_tok):
        """After accept, end_call should NOT refund coins_billed."""
        _set_isil_live(isil_tok, True)
        tok = _ensure_coins(DEMO_EMAIL, DEMO_PASSWORD, 2000)
        isil_id = _model_me(isil_tok)["id"]
        r = requests.post(f"{API}/live/{isil_id}/private_request", headers=_h(tok), timeout=15)
        assert r.status_code == 200
        call = r.json()
        # accept
        requests.post(f"{API}/model/calls/{call['id']}/accept", headers=_h(isil_tok), timeout=15)
        pre = _user_me(tok)["coins"]
        # user ends after accept
        er = requests.post(f"{API}/calls/{call['id']}/end", headers=_h(tok), timeout=15)
        assert er.status_code == 200
        post = _user_me(tok)["coins"]
        assert post == pre, f"No refund expected after accept, got diff {post - pre}"
