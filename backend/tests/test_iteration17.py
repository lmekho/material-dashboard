"""Iteration 17 backend tests.

Focus:
  - /api/model/incoming_calls returns entries WITH a valid `agora` block
    (app_id, non-empty token, integer uid, channel).
  - /api/live/{model_id}/private_request returns agora block + creates a call
    that appears in /api/model/incoming_calls.
  - /api/calls/{call_id} (user side) returns agora block.
  - /api/model/calls/{call_id} (model side) returns caller enrichment.
  - /api/model/calls/start_free returns agora + creates a live call.
  - build_agora_token generates non-empty token when APP_ID + CERTIFICATE set.
"""
import os
import uuid
import time
import pytest
import requests
from pymongo import MongoClient

if "REACT_APP_BACKEND_URL" not in os.environ:
    with open("/app/frontend/.env") as _f:
        for _line in _f:
            if _line.startswith("REACT_APP_BACKEND_URL="):
                os.environ["REACT_APP_BACKEND_URL"] = _line.split("=", 1)[1].strip()

BASE = os.environ["REACT_APP_BACKEND_URL"].rstrip("/")
API = f"{BASE}/api"

_mongo = MongoClient("mongodb://localhost:27017")
_db = _mongo["test_database"]

MODEL = ("isil@gomeet.com", "Model@123")
USER = ("demo@gomeet.com", "Demo@123")
TIMEOUT = 20


def _post(path, payload, token=None):
    h = {"Content-Type": "application/json"}
    if token:
        h["Authorization"] = f"Bearer {token}"
    return requests.post(f"{API}{path}", json=payload, headers=h, timeout=TIMEOUT)


def _get(path, token=None):
    h = {}
    if token:
        h["Authorization"] = f"Bearer {token}"
    return requests.get(f"{API}{path}", headers=h, timeout=TIMEOUT)


def _login_model():
    r = _post("/model/auth/login", {"email": MODEL[0], "password": MODEL[1]})
    assert r.status_code == 200, r.text
    return r.json()


def _register_user_or_login():
    """Register a fresh TEST_ user (avoids polluting demo) and top up coins."""
    email = f"TEST_iter17_{uuid.uuid4().hex[:8]}@gomeet.com"
    r = _post("/auth/register", {
        "email": email,
        "password": "Test@1234",
        "display_name": f"iter17_{email[:6]}",
    })
    assert r.status_code == 200, r.text
    j = r.json()
    _db.users.update_one({"id": j["user"]["id"]}, {"$set": {"coins": 5000}})
    return j


def _assert_agora(agora, channel_expected=None):
    assert isinstance(agora, dict), f"agora must be dict, got {type(agora)}"
    assert agora.get("app_id"), f"agora.app_id empty: {agora}"
    assert isinstance(agora.get("uid"), int), f"agora.uid not int: {agora}"
    assert agora.get("channel"), f"agora.channel empty: {agora}"
    tok = agora.get("token")
    assert isinstance(tok, str) and len(tok) > 20, f"agora.token invalid: {tok!r}"
    if channel_expected:
        assert agora["channel"] == channel_expected


@pytest.fixture(autouse=True)
def _reset_model_busy():
    """Ensure model isn't stuck busy from a prior aborted test."""
    m = _db.models.find_one({"email": MODEL[0]}) or _db.models.find_one({"login_email": MODEL[0]})
    if m:
        _db.calls.update_many({"model_id": m["id"], "status": "live"},
                              {"$set": {"status": "ended", "ended_reason": "iter17-autoreset"}})
        _db.models.update_one({"id": m["id"]}, {"$set": {"is_busy": False}})
    yield


@pytest.fixture(scope="module")
def model_ctx():
    m = _login_model()
    mid = m["model"]["id"]
    # Cleanup: end any dangling calls
    _db.calls.update_many({"model_id": mid, "status": "live"},
                          {"$set": {"status": "ended", "ended_reason": "iter17-cleanup"}})
    _db.models.update_one({"id": mid}, {"$set": {"is_busy": False}})
    yield m
    _db.calls.update_many({"model_id": mid, "status": "live"},
                          {"$set": {"status": "ended", "ended_reason": "iter17-cleanup"}})
    _db.models.update_one({"id": mid}, {"$set": {"is_busy": False}})


class TestBuildAgoraToken:
    def test_env_has_agora_credentials(self):
        # Read the actual backend .env (server process picks these up)
        with open("/app/backend/.env") as f:
            content = f.read()
        assert 'AGORA_APP_ID="' in content
        assert 'AGORA_APP_CERTIFICATE="' in content
        # And AGORA_APP_ID value non-empty
        for line in content.splitlines():
            if line.startswith("AGORA_APP_ID="):
                v = line.split("=", 1)[1].strip().strip('"')
                assert v, "AGORA_APP_ID is empty"
            if line.startswith("AGORA_APP_CERTIFICATE="):
                v = line.split("=", 1)[1].strip().strip('"')
                assert v, "AGORA_APP_CERTIFICATE is empty"


class TestPrivateRequestFlow:
    def test_private_request_creates_call_with_agora(self, model_ctx):
        u = _register_user_or_login()
        model_id = model_ctx["model"]["id"]
        r = _post(f"/live/{model_id}/private_request", {}, u["token"])
        assert r.status_code == 200, r.text
        body = r.json()
        assert body.get("kind") == "private"
        assert body.get("status") == "live"
        assert body.get("rate_per_min", 0) > 0
        assert body.get("channel", "").startswith("priv-")
        _assert_agora(body.get("agora"), channel_expected=body["channel"])

        # Now verify the model sees it in incoming_calls with agora
        r2 = _get("/model/incoming_calls", model_ctx["token"])
        assert r2.status_code == 200, r2.text
        calls = r2.json()
        match = next((c for c in calls if c.get("id") == body["id"]), None)
        assert match, f"model does not see the freshly-created call. got: {[c.get('id') for c in calls]}"
        assert match.get("caller", {}).get("id") == u["user"]["id"]
        _assert_agora(match.get("agora"), channel_expected=body["channel"])

        # Cleanup
        _post(f"/model/calls/{body['id']}/decline", {}, model_ctx["token"])

    def test_get_call_user_side_returns_agora(self, model_ctx):
        u = _register_user_or_login()
        model_id = model_ctx["model"]["id"]
        r = _post(f"/live/{model_id}/private_request", {}, u["token"])
        assert r.status_code == 200, r.text
        call_id = r.json()["id"]
        # user hits GET /calls/{id}
        r2 = _get(f"/calls/{call_id}", u["token"])
        assert r2.status_code == 200, r2.text
        j = r2.json()
        assert j["id"] == call_id
        _assert_agora(j.get("agora"))
        assert j.get("model"), "GET /calls/{id} must include model"
        _post(f"/model/calls/{call_id}/decline", {}, model_ctx["token"])

    def test_get_call_model_side_returns_caller(self, model_ctx):
        u = _register_user_or_login()
        model_id = model_ctx["model"]["id"]
        r = _post(f"/live/{model_id}/private_request", {}, u["token"])
        assert r.status_code == 200, r.text
        call_id = r.json()["id"]
        r2 = _get(f"/model/calls/{call_id}", model_ctx["token"])
        assert r2.status_code == 200, r2.text
        j = r2.json()
        assert j["id"] == call_id
        assert j.get("caller"), "model side must include caller"
        assert j["caller"]["id"] == u["user"]["id"]
        assert j["caller"]["display_name"]
        _post(f"/model/calls/{call_id}/decline", {}, model_ctx["token"])


class TestStartFreeCall:
    def test_start_free_returns_agora(self, model_ctx):
        u = _register_user_or_login()
        r = _post("/model/calls/start_free", {"user_id": u["user"]["id"]}, model_ctx["token"])
        assert r.status_code == 200, r.text
        j = r.json()
        assert j.get("kind") == "free_model_initiated"
        assert j.get("rate_per_min") == 0
        assert j.get("channel", "").startswith("free-")
        _assert_agora(j.get("agora"), channel_expected=j["channel"])
        # end
        try:
            _post(f"/model/calls/{j['id']}/end", {}, model_ctx["token"])
        except Exception:
            pass


class TestIncomingCallsShape:
    def test_incoming_calls_returns_list_with_agora(self, model_ctx):
        # Create a fresh private call first
        u = _register_user_or_login()
        model_id = model_ctx["model"]["id"]
        r = _post(f"/live/{model_id}/private_request", {}, u["token"])
        assert r.status_code == 200, r.text
        cid = r.json()["id"]
        try:
            r2 = _get("/model/incoming_calls", model_ctx["token"])
            assert r2.status_code == 200, r2.text
            data = r2.json()
            assert isinstance(data, list)
            assert data, "expected at least the freshly-created call"
            for c in data:
                assert "id" in c
                assert "channel" in c
                assert "caller" in c
                assert isinstance(c["caller"], dict)
                _assert_agora(c.get("agora"))
        finally:
            _post(f"/model/calls/{cid}/decline", {}, model_ctx["token"])
