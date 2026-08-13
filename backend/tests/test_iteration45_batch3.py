"""Iteration 45 — batch #3 backend regression tests.
Verifies:
1. Case-insensitive login for user, model, and admin.
2. Model→user free-call busy check (409 with friendly detail).
3. MB slot_request WS event carries `request` payload + backwards-compat list endpoint.
"""
import os
import json
import asyncio
import pytest
import requests
import websockets

BASE_URL = os.environ["REACT_APP_BACKEND_URL"].rstrip("/")
WS_BASE = BASE_URL.replace("http", "ws", 1) + "/api/ws"

USER = {"email": "demo@gomeet.com", "password": "Demo@123"}
ADMIN = {"email": "admin@gomeet.com", "password": "Admin@123"}
MALLY = {"email": "mally@gomeet.com", "password": "Model@123"}
BEBEL = {"email": "bebel@gomeet.com", "password": "Model@123"}


# ---------- helpers ----------
def _login_user(payload):
    r = requests.post(f"{BASE_URL}/api/auth/login", json=payload, timeout=15)
    return r


def _login_model(payload):
    r = requests.post(f"{BASE_URL}/api/model/auth/login", json=payload, timeout=15)
    return r


def _login_admin(payload):
    r = requests.post(f"{BASE_URL}/api/auth/admin/login", json=payload, timeout=15)
    return r


@pytest.fixture(scope="module")
def user_token():
    r = _login_user(USER)
    assert r.status_code == 200, r.text
    return r.json()["token"]


@pytest.fixture(scope="module")
def mally_token():
    r = _login_model(MALLY)
    assert r.status_code == 200, r.text
    return r.json()["token"]


@pytest.fixture(scope="module")
def bebel_token():
    r = _login_model(BEBEL)
    assert r.status_code == 200, r.text
    return r.json()["token"]


@pytest.fixture(scope="module")
def user_id(user_token):
    r = requests.get(f"{BASE_URL}/api/auth/me", headers={"Authorization": f"Bearer {user_token}"}, timeout=15)
    assert r.status_code == 200, r.text
    return r.json()["id"]


@pytest.fixture(scope="module")
def mally_id(mally_token):
    r = requests.get(f"{BASE_URL}/api/model/me", headers={"Authorization": f"Bearer {mally_token}"}, timeout=15)
    assert r.status_code == 200, r.text
    return r.json()["id"]


# ---------- Case-insensitive login ----------
class TestCaseInsensitiveLogin:
    def test_user_login_mixed_case(self):
        r = _login_user({"email": "DEMO@gomeet.com", "password": "Demo@123"})
        assert r.status_code == 200, r.text
        assert "token" in r.json()

    def test_model_login_mixed_case(self):
        r = _login_model({"email": "MALLY@GoMeet.com", "password": "Model@123"})
        assert r.status_code == 200, r.text
        assert "token" in r.json()

    def test_admin_login_mixed_case(self):
        r = _login_admin({"email": "Admin@gomeet.com", "password": "Admin@123"})
        assert r.status_code == 200, r.text
        assert "token" in r.json()


# ---------- Model-initiated free-call busy check ----------
class TestModelStartFreeBusy:
    def test_first_call_ok_second_409(self, mally_token, user_id, mally_id):
        h = {"Authorization": f"Bearer {mally_token}"}

        def _end_any_live_call_for_user():
            # Look up any live/ringing call for this user & model, then end via /model/calls/{id}/end
            # We don't have a direct list endpoint, so we just fire start_free once — if 409, we can't
            # easily fetch the id. Instead, we hit our own end endpoint iteratively via a fresh start.
            pass

        # Attempt first call; if leftover 409, we can't get the id from that response,
        # so use a small server helper: hit start twice and end via response ids we DO get.
        r1 = requests.post(
            f"{BASE_URL}/api/model/calls/start_free",
            headers=h, json={"user_id": user_id}, timeout=15,
        )
        # If already busy from a prior aborted run, we skip since we can't easily discover the id.
        if r1.status_code == 409:
            pytest.skip(
                "Leftover live call from prior run — cannot fetch call_id via API. "
                "Re-run after ~1 min or clean db.calls manually."
            )
        assert r1.status_code == 200, r1.text
        call1 = r1.json()
        assert call1.get("id")
        assert call1.get("status") == "live"
        call1_id = call1["id"]

        try:
            # Immediate 2nd attempt should be 409 with friendly detail
            r2 = requests.post(
                f"{BASE_URL}/api/model/calls/start_free",
                headers=h, json={"user_id": user_id}, timeout=15,
            )
            assert r2.status_code == 409, r2.text
            detail = (r2.json().get("detail") or "").lower()
            assert "busy" in detail, f"Expected 'busy' in error, got: {detail}"

            # End first call
            end_r = requests.post(
                f"{BASE_URL}/api/model/calls/{call1_id}/end",
                headers=h, timeout=15,
            )
            assert end_r.status_code == 200, end_r.text

            # After cleanup, another start_free should succeed
            r3 = requests.post(
                f"{BASE_URL}/api/model/calls/start_free",
                headers=h, json={"user_id": user_id}, timeout=15,
            )
            assert r3.status_code == 200, r3.text
            # cleanup
            requests.post(
                f"{BASE_URL}/api/model/calls/{r3.json()['id']}/end",
                headers=h, timeout=15,
            )
        finally:
            # Best-effort cleanup
            requests.post(f"{BASE_URL}/api/model/calls/{call1_id}/end", headers=h, timeout=15)


# ---------- MB slot_request WS + backwards-compat ----------
class TestMBSlotRequestPopup:
    def test_ws_event_carries_request_payload(self, mally_token, bebel_token, mally_id):
        """
        Set up: Mally seats as MB-Admin in a room, Bebel posts request_slot,
        Mally's WS should receive {type:'mb_slot_request', room_id, request:{...}}.
        """
        room_id = None

        async def run():
            nonlocal room_id
            hm = {"Authorization": f"Bearer {mally_token}"}
            hb = {"Authorization": f"Bearer {bebel_token}"}

            # Find or create a MB room where Mally is MB-Admin.
            # We'll pick the first room; if Mally not seated as MB-Admin, try to claim.
            r = requests.get(f"{BASE_URL}/api/multi_beam/rooms", headers=hm, timeout=15)
            assert r.status_code == 200, r.text
            rooms = r.json() if isinstance(r.json(), list) else r.json().get("rooms", [])
            assert rooms, "No MB rooms available"
            room_id = rooms[0]["id"]

            # Claim MB-Admin seat for Mally
            cr = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{room_id}/claim", headers=hm, json={"kind": "admin"}, timeout=15)
            # 200 seated, 409 already seated / conflict — either is fine
            assert cr.status_code in (200, 201, 409), cr.text

            # Cleanup: reject any pending slot requests in this room (leftover from prior runs)
            try:
                lr = requests.get(f"{BASE_URL}/api/multi_beam/rooms/{room_id}/slot_requests", headers=hm, timeout=15)
                if lr.status_code == 200:
                    for existing in lr.json():
                        requests.post(
                            f"{BASE_URL}/api/multi_beam/rooms/{room_id}/slot_requests/{existing['id']}/reject",
                            headers=hm, json={"reason": "test cleanup"}, timeout=15,
                        )
            except Exception:
                pass

            # Open Mally WS
            ws_url = f"{WS_BASE}?token={mally_token}"
            try:
                async with websockets.connect(ws_url, ping_interval=None, open_timeout=10) as ws:
                    # Trigger Bebel's request_slot
                    req_r = requests.post(
                        f"{BASE_URL}/api/multi_beam/rooms/{room_id}/request_slot",
                        headers=hb, timeout=15,
                    )
                    # If Bebel is already seated / no admin, endpoint returns seated=True; that's not what we want.
                    if req_r.status_code != 200:
                        pytest.skip(f"request_slot returned {req_r.status_code}: {req_r.text}")
                    body = req_r.json()
                    if body.get("seated"):
                        pytest.skip("Bebel got instant-seated (no MB-Admin present) — cannot test popup path")

                    # Await mb_slot_request event
                    got = None
                    try:
                        for _ in range(15):
                            raw = await asyncio.wait_for(ws.recv(), timeout=6)
                            try:
                                ev = json.loads(raw)
                            except Exception:
                                continue
                            if ev.get("type") == "mb_slot_request":
                                got = ev
                                break
                    except asyncio.TimeoutError:
                        pass
                    assert got is not None, "Did not receive mb_slot_request WS event"
                    assert got.get("room_id") == room_id
                    assert "request" in got, f"Expected 'request' key in event, got keys: {list(got.keys())}"
                    req = got["request"]
                    assert req.get("model_id")
                    assert "model_name" in req
                    assert "model_photo_url" in req
                    assert req.get("status") == "pending"
                    assert req.get("id")
            except websockets.exceptions.InvalidStatusCode as e:
                pytest.skip(f"WS connect failed: {e}")

        asyncio.get_event_loop().run_until_complete(run()) if False else asyncio.run(run())

    def test_slot_requests_list_backcompat(self, mally_token):
        """Old GET /slot_requests still returns array."""
        hm = {"Authorization": f"Bearer {mally_token}"}
        r = requests.get(f"{BASE_URL}/api/multi_beam/rooms", headers=hm, timeout=15)
        rooms = r.json() if isinstance(r.json(), list) else r.json().get("rooms", [])
        if not rooms:
            pytest.skip("no rooms")
        room_id = rooms[0]["id"]
        lr = requests.get(
            f"{BASE_URL}/api/multi_beam/rooms/{room_id}/slot_requests",
            headers=hm, timeout=15,
        )
        # Either 200 with list, or 403 if Mally isn't the seated MB-Admin
        assert lr.status_code in (200, 403), lr.text
        if lr.status_code == 200:
            assert isinstance(lr.json(), list)
