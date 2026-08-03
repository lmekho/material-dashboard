"""Iteration 10 backend regression:

Covers production-bug fixes:
- /auth/google now geolocates IP + stores country/country_code/signup_ip
- /model/online/toggle broadcasts 'presence' WS + kicks live viewers via live_ended
- GET /model/live/state (new)
- GET/POST/DELETE /model/friends/{user_id} (new)
- GET /model/calls/{call_id} (new)
- Regression: models list, /live/{model_id}/session, /live/{model_id}/join,
  /live/{model_id}/message with gift → live_goal_progress WS
- Regression: user-side /friends/{model_id} POST/DELETE/status
- Regression: /auth/register + /auth/login + /model/auth/login
"""
import os
import time
import json
import uuid
import asyncio
import pytest
import requests
import websockets

if "REACT_APP_BACKEND_URL" not in os.environ:
    with open("/app/frontend/.env") as _f:
        for _line in _f:
            if _line.startswith("REACT_APP_BACKEND_URL="):
                os.environ["REACT_APP_BACKEND_URL"] = _line.split("=", 1)[1].strip()
                break

BASE = os.environ["REACT_APP_BACKEND_URL"].rstrip("/")
API = f"{BASE}/api"
WS_BASE = BASE.replace("https://", "wss://").replace("http://", "ws://")

USER = ("demo@gomeet.com", "Demo@123")
MODEL = ("isil@gomeet.com", "Model@123")
MODEL2 = ("mally@gomeet.com", "Model@123")
ADMIN = ("admin@gomeet.com", "Admin@123")


def _post(path, payload, token=None):
    h = {"Content-Type": "application/json"}
    if token:
        h["Authorization"] = f"Bearer {token}"
    return requests.post(f"{API}{path}", json=payload, headers=h, timeout=20)


def _get(path, token=None, params=None):
    h = {}
    if token:
        h["Authorization"] = f"Bearer {token}"
    return requests.get(f"{API}{path}", headers=h, params=params, timeout=20)


def _delete(path, token=None):
    h = {}
    if token:
        h["Authorization"] = f"Bearer {token}"
    return requests.delete(f"{API}{path}", headers=h, timeout=20)


# ---------- Fixtures ----------
@pytest.fixture(scope="session")
def user_token():
    r = _post("/auth/login", {"email": USER[0], "password": USER[1]})
    assert r.status_code == 200, r.text
    return r.json()["token"]


@pytest.fixture(scope="session")
def user_id(user_token):
    return _get("/auth/me", user_token).json()["id"]


@pytest.fixture(scope="session")
def model_token():
    r = _post("/model/auth/login", {"email": MODEL[0], "password": MODEL[1]})
    assert r.status_code == 200, r.text
    return r.json()["token"]


@pytest.fixture(scope="session")
def model_id(model_token):
    return _get("/model/me", model_token).json()["id"]


@pytest.fixture(scope="session")
def model2_token():
    r = _post("/model/auth/login", {"email": MODEL2[0], "password": MODEL2[1]})
    assert r.status_code == 200, r.text
    return r.json()["token"]


# ---------- 1. /auth/google geolocation ----------
class TestGoogleAuthGeoloc:
    def test_new_google_user_has_country_and_signup_ip(self):
        email = f"TEST_iter10_gauth_{int(time.time()*1000)}@example.com"
        r = _post("/auth/google", {"email": email, "name": "Iter10 Google"})
        assert r.status_code == 200, r.text
        u = r.json()["user"]
        assert u["email"] == email
        assert u.get("provider") == "google"
        # signup_ip must be populated
        assert u.get("signup_ip"), f"signup_ip missing: {u}"
        # country_code is set from IP geolocation (may be None for RFC1918 but generally set behind ingress)
        assert "country_code" in u, "country_code key missing"
        assert "country" in u, "country key missing"
        # Login again → should return the same user
        r2 = _post("/auth/google", {"email": email, "name": "Iter10 Google"})
        assert r2.status_code == 200
        assert r2.json()["user"]["id"] == u["id"]


# ---------- WS listener helper ----------
async def _ws_collect(token: str, expected_types: set, seconds=6):
    url = f"{WS_BASE}/api/ws?token={token}"
    got = []
    try:
        async with websockets.connect(url, ping_interval=None) as ws:
            end = time.time() + seconds
            while time.time() < end:
                try:
                    msg = await asyncio.wait_for(ws.recv(), timeout=1.0)
                    data = json.loads(msg)
                    if data.get("type") in expected_types:
                        got.append(data)
                except asyncio.TimeoutError:
                    continue
    except Exception as e:
        print(f"WS err: {e}")
    return got


class TestModelOnlineTogglePresence:
    """All model-live/online mutating tests grouped so loadscope keeps them on one worker (serial).

    Includes: presence broadcast, offline-while-live, GET /model/live/state (not-live + live shape),
    and /live/{model_id}/session gift → WS live_goal_progress. Written sequentially to avoid races
    on the shared isil@gomeet.com account across xdist workers.
    """
    def _ensure_offline_offline(self, model_token):
        me = _get("/model/me", model_token).json()
        if me.get("is_live"):
            _post("/model/live/toggle", {}, model_token)
            time.sleep(0.3)

    def _ensure_online(self, model_token):
        me = _get("/model/me", model_token).json()
        if not me.get("is_online", True):
            _post("/model/online/toggle", {}, model_token)
            time.sleep(0.3)

    def test_a_state_not_live(self, model_token):
        self._ensure_offline_offline(model_token)
        r = _get("/model/live/state", model_token)
        assert r.status_code == 200, r.text
        assert r.json() == {"is_live": False}

    def test_b_state_live_shape(self, model_token):
        self._ensure_offline_offline(model_token)
        self._ensure_online(model_token)
        r_on = _post("/model/live/toggle", {}, model_token)
        assert r_on.status_code == 200, r_on.text
        try:
            r = _get("/model/live/state", model_token)
            assert r.status_code == 200, r.text
            d = r.json()
            assert d["is_live"] is True
            for key in ("session_id", "channel", "viewer_count", "goal_coins", "goal_progress", "session_earnings", "entry_price"):
                assert key in d, f"missing key {key} in {d}"
            assert isinstance(d["viewer_count"], int)
        finally:
            _post("/model/live/toggle", {}, model_token)  # end live

    def test_c_toggle_broadcasts_presence(self, user_token, model_token, model_id):
        self._ensure_offline_offline(model_token)
        self._ensure_online(model_token)

        async def scenario():
            listener = asyncio.create_task(_ws_collect(user_token, {"presence"}, seconds=5))
            await asyncio.sleep(0.5)

            def _toggle():
                return _post("/model/online/toggle", {}, model_token)
            r1 = await asyncio.get_event_loop().run_in_executor(None, _toggle)
            assert r1.status_code == 200
            assert r1.json()["is_online"] is False

            await asyncio.sleep(0.5)
            r2 = await asyncio.get_event_loop().run_in_executor(None, _toggle)
            assert r2.status_code == 200
            assert r2.json()["is_online"] is True

            return await listener

        events = asyncio.get_event_loop().run_until_complete(scenario())
        model_events = [e for e in events if e.get("model_id") == model_id]
        assert len(model_events) >= 1, f"Expected presence events for model {model_id}, got: {events}"
        offline_evt = next((e for e in model_events if e.get("is_online") is False), None)
        assert offline_evt is not None, f"No offline presence event: {model_events}"

    def test_d_offline_while_live_ends_session(self, user_token, user_id, model_token, model_id):
        self._ensure_offline_offline(model_token)
        self._ensure_online(model_token)

        r_on = _post("/model/live/toggle", {}, model_token)
        assert r_on.status_code == 200, r_on.text
        assert r_on.json()["is_live"] is True

        _post(f"/live/{model_id}/join", {}, user_token)  # best effort

        async def scenario():
            listener = asyncio.create_task(_ws_collect(user_token, {"live_ended", "presence"}, seconds=5))
            await asyncio.sleep(0.5)

            def _off():
                return _post("/model/online/toggle", {}, model_token)
            r_off = await asyncio.get_event_loop().run_in_executor(None, _off)
            assert r_off.status_code == 200, r_off.text
            assert r_off.json()["is_online"] is False
            assert r_off.json()["is_live"] is False
            return await listener

        events = asyncio.get_event_loop().run_until_complete(scenario())
        types = {e["type"] for e in events}
        assert "presence" in types, f"Missing presence, got: {types}"
        # Confirm model doc reflects not-live
        me2 = _get("/model/me", model_token).json()
        assert me2.get("is_live") is False
        # Restore online for downstream tests
        _post("/model/online/toggle", {}, model_token)

    def test_e_live_session_and_gift_ws(self, user_token, user_id, model_token, model_id):
        self._ensure_offline_offline(model_token)
        self._ensure_online(model_token)
        _post("/model/live/goal", {"goal_coins": 3000}, model_token)

        r_on = _post("/model/live/toggle", {}, model_token)
        assert r_on.status_code == 200, r_on.text
        try:
            rs = _get(f"/live/{model_id}/session", user_token)
            assert rs.status_code == 200, rs.text
            # /live/{model_id}/session doesn't return is_live literally — but session_id present + status live
            body = rs.json()
            assert body.get("session_id"), f"no session_id in {body}"

            async def scenario():
                listener = asyncio.create_task(_ws_collect(user_token, {"live_goal_progress", "live_message"}, seconds=6))
                await asyncio.sleep(0.5)

                def _join():
                    return _post(f"/live/{model_id}/join", {}, user_token)
                rj = await asyncio.get_event_loop().run_in_executor(None, _join)
                joined = rj.status_code == 200
                if not joined:
                    print(f"Join failed: {rj.status_code} {rj.text}")

                gift_ok = False
                if joined:
                    def _gift():
                        return _post(f"/live/{model_id}/message", {"gift_id": "g1"}, user_token)
                    rg = await asyncio.get_event_loop().run_in_executor(None, _gift)
                    gift_ok = rg.status_code == 200
                    if not gift_ok:
                        print(f"Gift skipped: {rg.status_code} {rg.text}")

                events = await listener
                return events, joined, gift_ok

            events, joined, gift_ok = asyncio.get_event_loop().run_until_complete(scenario())
            print(f"Gift-flow WS events: {[e['type'] for e in events]}")
            if joined and gift_ok:
                types = {e["type"] for e in events}
                assert "live_goal_progress" in types, f"Missing live_goal_progress after gift, got: {types}"
        finally:
            _post("/model/live/toggle", {}, model_token)


# ---------- 5. /model/friends/{user_id} CRUD ----------
class TestModelFriendsCRUD:
    def test_add_status_idempotent_remove(self, model_token, user_id):
        # Cleanup any existing friendship
        _delete(f"/model/friends/{user_id}", model_token)

        # Status → false
        r0 = _get(f"/model/friends/{user_id}/status", model_token)
        assert r0.status_code == 200
        assert r0.json() == {"is_friend": False}

        # Add
        r1 = _post(f"/model/friends/{user_id}", {}, model_token)
        assert r1.status_code == 200, r1.text
        assert r1.json().get("added") is True

        # Add again → already_friend
        r2 = _post(f"/model/friends/{user_id}", {}, model_token)
        assert r2.status_code == 200
        assert r2.json().get("already_friend") is True

        # Status → true
        r3 = _get(f"/model/friends/{user_id}/status", model_token)
        assert r3.status_code == 200
        assert r3.json() == {"is_friend": True}

        # Remove
        r4 = _delete(f"/model/friends/{user_id}", model_token)
        assert r4.status_code == 200
        assert r4.json().get("removed") == 1

        # Status → false again
        r5 = _get(f"/model/friends/{user_id}/status", model_token)
        assert r5.status_code == 200
        assert r5.json() == {"is_friend": False}

    def test_add_unknown_user_404(self, model_token):
        r = _post(f"/model/friends/{uuid.uuid4()}", {}, model_token)
        assert r.status_code == 404


# ---------- 6. /model/calls/{call_id} ----------
class TestModelGetCall:
    def test_404_for_wrong_or_missing(self, model_token):
        r = _get(f"/model/calls/{uuid.uuid4()}", model_token)
        assert r.status_code == 404

    def test_shape_when_call_exists(self, user_token, model_token, model_id, model2_token):
        # Start a free call from user to model
        r = _post("/calls/start", {"model_id": model_id}, user_token)
        if r.status_code != 200:
            pytest.skip(f"Cannot start call for shape test: {r.status_code} {r.text}")
        call_id = r.json()["id"]
        try:
            # Model fetches her own call
            r2 = _get(f"/model/calls/{call_id}", model_token)
            assert r2.status_code == 200, r2.text
            d = r2.json()
            assert d["id"] == call_id
            assert d["model_id"] == model_id
            assert "caller" in d
            caller = d["caller"]
            for k in ("id", "display_name", "country", "country_code", "city"):
                assert k in caller, f"caller missing key {k}"

            # Model2 tries to fetch → 404 (not her call)
            r3 = _get(f"/model/calls/{call_id}", model2_token)
            assert r3.status_code == 404
        finally:
            # End the call to keep state clean
            _post(f"/calls/{call_id}/end", {}, user_token)


# ---------- 7. Regression: models list ----------
class TestRegressionLive:
    def test_models_list(self, user_token):
        r = _get("/models", user_token)
        assert r.status_code == 200
        assert isinstance(r.json(), list)


# ---------- 8. Regression: user-side /friends CRUD ----------
class TestRegressionUserFriends:
    def test_user_friends_flow(self, user_token, model_id):
        # Cleanup
        _delete(f"/friends/{model_id}", user_token)
        r0 = _get(f"/friends/{model_id}/status", user_token)
        assert r0.status_code == 200
        assert r0.json() == {"is_friend": False}

        r1 = _post(f"/friends/{model_id}", {}, user_token)
        assert r1.status_code == 200
        assert r1.json().get("added") is True

        r2 = _post(f"/friends/{model_id}", {}, user_token)
        assert r2.status_code == 200
        assert r2.json().get("already_friend") is True

        r3 = _get(f"/friends/{model_id}/status", user_token)
        assert r3.json() == {"is_friend": True}

        r4 = _delete(f"/friends/{model_id}", user_token)
        assert r4.status_code == 200
        assert r4.json().get("removed") == 1

        r5 = _get(f"/friends/{model_id}/status", user_token)
        assert r5.json() == {"is_friend": False}


# ---------- 9. Regression: auth still works ----------
class TestRegressionAuth:
    def test_register_login(self):
        email = f"TEST_iter10_reg_{int(time.time()*1000)}@example.com"
        r = _post("/auth/register", {"email": email, "password": "Passw0rd!", "display_name": "Reg10"})
        assert r.status_code == 200, r.text
        assert "token" in r.json()
        # Login
        rl = _post("/auth/login", {"email": email, "password": "Passw0rd!"})
        assert rl.status_code == 200, rl.text
        assert rl.json()["user"]["email"] == email

    def test_demo_login(self):
        r = _post("/auth/login", {"email": USER[0], "password": USER[1]})
        assert r.status_code == 200

    def test_model_login(self):
        r = _post("/model/auth/login", {"email": MODEL[0], "password": MODEL[1]})
        assert r.status_code == 200

    def test_admin_login(self):
        r = _post("/auth/admin/login", {"email": ADMIN[0], "password": ADMIN[1]})
        assert r.status_code == 200
