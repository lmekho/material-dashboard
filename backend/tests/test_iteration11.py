"""Iteration 11 backend regression:

Focus (per review request):
- Bug 7: admin IP block sweeps active sessions (session_killed WS + close)
- Bug 7: current_user dependency now takes Request + re-checks IP block on every call
  → REGRESSION: 15+ endpoints as normal user must still work
- Bug 3: /api/live/{model_id}/message fan-out to model + ALL viewers via WS
- Bug 2: /api/model/live/ban_user/{user_id} → live_kicked WS + remove from viewers
  + subsequent /message returns 403
- Regression: /auth/google new email → new user with signup_ip/country_code;
  existing google email → same user id
- Regression: test_credentials.md accounts still login
"""
import os
import time
import uuid
import json
import asyncio
import pytest
import requests
import websockets
from pymongo import MongoClient

# --- env
if "REACT_APP_BACKEND_URL" not in os.environ:
    with open("/app/frontend/.env") as _f:
        for _line in _f:
            if _line.startswith("REACT_APP_BACKEND_URL="):
                os.environ["REACT_APP_BACKEND_URL"] = _line.split("=", 1)[1].strip()

BASE = os.environ["REACT_APP_BACKEND_URL"].rstrip("/")
API = f"{BASE}/api"
WS_URL = BASE.replace("https://", "wss://").replace("http://", "ws://") + "/api/ws"

# Direct DB for cleanup / seeding IP block edge cases
_mongo = MongoClient("mongodb://localhost:27017")
_db = _mongo["test_database"]

USER = ("demo@gomeet.com", "Demo@123")
MODEL = ("isil@gomeet.com", "Model@123")
MODEL2 = ("mally@gomeet.com", "Model@123")
ADMIN = ("admin@gomeet.com", "Admin@123")

TIMEOUT = 20


# --- helpers
def _post(path, payload, token=None):
    h = {"Content-Type": "application/json"}
    if token:
        h["Authorization"] = f"Bearer {token}"
    return requests.post(f"{API}{path}", json=payload, headers=h, timeout=TIMEOUT)


def _get(path, token=None, params=None):
    h = {}
    if token:
        h["Authorization"] = f"Bearer {token}"
    return requests.get(f"{API}{path}", headers=h, params=params, timeout=TIMEOUT)


def _delete(path, token=None):
    h = {}
    if token:
        h["Authorization"] = f"Bearer {token}"
    return requests.delete(f"{API}{path}", headers=h, timeout=TIMEOUT)


def _login_user(email, pw):
    r = _post("/auth/login", {"email": email, "password": pw})
    assert r.status_code == 200, f"login {email} failed: {r.status_code} {r.text}"
    return r.json()


def _login_admin():
    r = _post("/auth/admin/login", {"email": ADMIN[0], "password": ADMIN[1]})
    assert r.status_code == 200, r.text
    return r.json()


def _login_model(email, pw):
    r = _post("/model/auth/login", {"email": email, "password": pw})
    assert r.status_code == 200, r.text
    return r.json()


@pytest.fixture(scope="session")
def demo():
    return _login_user(*USER)


@pytest.fixture(scope="session")
def admin():
    return _login_admin()


@pytest.fixture(scope="session")
def model_isil():
    return _login_model(*MODEL)


# ==========================================================
# 1) Regression: test_credentials.md accounts still login
# ==========================================================
class TestCredentialsLogin:
    def test_admin_login(self):
        r = _post("/auth/admin/login", {"email": ADMIN[0], "password": ADMIN[1]})
        assert r.status_code == 200
        assert "token" in r.json()

    def test_demo_login(self):
        r = _post("/auth/login", {"email": USER[0], "password": USER[1]})
        assert r.status_code == 200
        assert r.json()["user"]["email"] == USER[0]

    def test_model_isil_login(self):
        r = _post("/model/auth/login", {"email": MODEL[0], "password": MODEL[1]})
        assert r.status_code == 200
        assert r.json().get("model", {}).get("kyc_status") == "approved"

    def test_model_mally_login(self):
        r = _post("/model/auth/login", {"email": MODEL2[0], "password": MODEL2[1]})
        assert r.status_code == 200


# ==========================================================
# 2) Regression: current_user with new Request param — 15+ endpoints
# ==========================================================
class TestCurrentUserRegression:
    """The current_user dependency was refactored to take Request and re-check
    the IP blacklist on every call. Verify every downstream endpoint still 200."""

    def test_15_endpoints_still_200(self, demo, model_isil):
        tok = demo["token"]
        model_id = model_isil["model"]["id"]

        checks = [
            ("GET", "/auth/me", None),
            ("GET", "/models", None),
            ("GET", f"/models/{model_id}", None),
            ("GET", "/wallet/me", None),
            ("GET", "/wallet/packages", None),
            ("GET", "/friends", None),
            ("GET", f"/friends/{model_id}/status", None),
            ("GET", "/messages/conversations", None),
            ("GET", "/messages/unread_count", None),
            ("GET", f"/messages/{model_id}", None),
            ("GET", "/tickets", None),
            ("GET", "/leaderboard/models", None),
            ("GET", "/leaderboard/users", None),
            ("GET", "/gifts", None),
            ("POST", "/agora/token", {"channel": "test-ch", "uid": 12345}),
            ("POST", f"/messages/{model_id}/read", {}),
        ]
        failures = []
        for method, path, payload in checks:
            if method == "GET":
                r = _get(path, tok)
            else:
                r = _post(path, payload, tok)
            if r.status_code != 200:
                failures.append(f"{method} {path} -> {r.status_code} {r.text[:120]}")
        # Also verify /wallet/me returns coins field
        wr = _get("/wallet/me", tok).json()
        assert "coins" in wr, wr
        assert not failures, "Endpoint regressions:\n" + "\n".join(failures)

        # 404 on unknown live session must be 404 (not 500) — proves current_user still works fine
        r = _get(f"/live/{model_id}/session", tok)
        assert r.status_code in (200, 404), r.text

    def test_no_bearer_still_401(self):
        # Guard against dependency mis-wiring — no token still yields 401 not 500
        assert _get("/auth/me").status_code == 401
        assert _get("/wallet/me").status_code == 401


# ==========================================================
# 3) Regression: /auth/google new + existing
# ==========================================================
class TestGoogleAuth:
    def test_new_google_user_has_ip_and_country(self):
        email = f"TEST_iter11_g_{int(time.time()*1000)}@example.com"
        r = _post("/auth/google", {"email": email, "name": "Iter11 GUser"})
        assert r.status_code == 200, r.text
        u = r.json()["user"]
        assert u["email"] == email
        assert u["provider"] == "google"
        assert u.get("signup_ip"), "signup_ip must be populated"
        assert "country_code" in u  # may be "" if geo failed but key present
        assert u["display_name"] == "Iter11 GUser"

    def test_existing_google_user_returns_same_id(self):
        email = f"TEST_iter11_g2_{int(time.time()*1000)}@example.com"
        r1 = _post("/auth/google", {"email": email, "name": "First"})
        r2 = _post("/auth/google", {"email": email, "name": "Second"})
        assert r1.status_code == 200 and r2.status_code == 200
        assert r1.json()["user"]["id"] == r2.json()["user"]["id"]


# ==========================================================
# 4) Bug 3: live broadcast /message fan-out to model + viewers
# 5) Bug 2: /model/live/ban_user WS kick + 403 on next send
# ==========================================================
async def _ws_reader(token, bag, stop):
    """Collect WS events from server until stop.set()."""
    try:
        async with websockets.connect(f"{WS_URL}?token={token}", open_timeout=10) as ws:
            bag["connected"] = True
            while not stop.is_set():
                try:
                    msg = await asyncio.wait_for(ws.recv(), timeout=0.5)
                except asyncio.TimeoutError:
                    continue
                except websockets.ConnectionClosed as e:
                    bag.setdefault("close_code", e.code)
                    break
                try:
                    obj = json.loads(msg)
                except Exception:
                    continue
                bag.setdefault("events", []).append(obj)
    except Exception as e:
        bag["error"] = str(e)


def _ensure_model_live(model_login):
    """Toggle model to live if not already. Returns updated model state."""
    tok = model_login["token"]
    r = _get("/model/live/state", tok)
    if r.status_code == 200 and r.json().get("is_live"):
        return  # already live
    r = _post("/model/live/toggle", {}, tok)
    assert r.status_code == 200, r.text
    assert r.json().get("is_live") is True, r.text


def _ensure_model_offline(model_login):
    tok = model_login["token"]
    r = _get("/model/live/state", tok)
    if r.status_code == 200 and r.json().get("is_live"):
        _post("/model/live/toggle", {}, tok)


def _register_test_user(suffix):
    email = f"TEST_iter11_{suffix}_{int(time.time()*1000)}@example.com"
    r = _post("/auth/register", {"email": email, "password": "Pass@1234", "display_name": f"Iter11 {suffix}"})
    assert r.status_code == 200, r.text
    # Give user coins so they can join live
    _db.users.update_one({"id": r.json()["user"]["id"]}, {"$inc": {"coins": 2000}})
    # Re-login to get fresh token (coins are read from DB in join_live anyway)
    r2 = _post("/auth/login", {"email": email, "password": "Pass@1234"})
    assert r2.status_code == 200
    return r2.json(), email


class TestLiveBroadcastFanoutAndBan:
    @pytest.mark.asyncio
    async def test_message_fanout_and_ban(self, demo, model_isil):
        model_id = model_isil["model"]["id"]
        model_tok = model_isil["token"]

        _ensure_model_live(model_isil)

        # Ensure demo user has enough coins to join
        _db.users.update_one({"id": demo["user"]["id"]}, {"$set": {"coins": 5000}})

        # user1 = demo, user2 = fresh registered user
        user1_tok = demo["token"]
        user1_id = demo["user"]["id"]
        user2_login, user2_email = _register_test_user("u2")
        user2_tok = user2_login["token"]
        user2_id = user2_login["user"]["id"]

        # Both join the live room
        r1 = _post(f"/live/{model_id}/join", {}, user1_tok)
        assert r1.status_code == 200, r1.text
        r2 = _post(f"/live/{model_id}/join", {}, user2_tok)
        assert r2.status_code == 200, r2.text

        # Start WS readers for user2 and the model
        bag_u1, bag_u2, bag_m = {}, {}, {}
        stop_u1, stop_u2, stop_m = asyncio.Event(), asyncio.Event(), asyncio.Event()
        t_u1 = asyncio.create_task(_ws_reader(user1_tok, bag_u1, stop_u1))
        t_u2 = asyncio.create_task(_ws_reader(user2_tok, bag_u2, stop_u2))
        t_m = asyncio.create_task(_ws_reader(model_tok, bag_m, stop_m))
        # let WS connect
        for _ in range(20):
            if bag_u1.get("connected") and bag_u2.get("connected") and bag_m.get("connected"):
                break
            await asyncio.sleep(0.1)
        assert bag_u1.get("connected") and bag_u2.get("connected") and bag_m.get("connected"), \
            f"WS failed to connect: u1={bag_u1} u2={bag_u2} m={bag_m}"

        # === Bug 3: user1 sends message, expect user2 WS + model WS both receive live_message
        text = f"hello from user1 {uuid.uuid4().hex[:6]}"
        r = _post(f"/live/{model_id}/message", {"text": text}, user1_tok)
        assert r.status_code == 200, r.text
        await asyncio.sleep(1.5)

        u2_events = [e for e in bag_u2.get("events", []) if e.get("type") == "live_message"]
        m_events = [e for e in bag_m.get("events", []) if e.get("type") == "live_message"]
        assert any(e.get("text") == text and e.get("user_id") == user1_id for e in u2_events), \
            f"user2 WS did not receive live_message with matching text. events={bag_u2.get('events')}"
        assert any(e.get("text") == text and e.get("user_id") == user1_id for e in m_events), \
            f"model WS did not receive live_message with matching text. events={bag_m.get('events')}"
        # Also assert user_name is present (Bug 1: unique names)
        matched = next(e for e in u2_events if e.get("text") == text)
        assert matched.get("user_name"), "live_message missing user_name field"

        # === Bug 2: model bans user1 → live_kicked WS + user1 removed from viewers + next /message 403
        r = _post(f"/model/live/ban_user/{user1_id}", {}, model_tok)
        assert r.status_code == 200, r.text
        assert r.json().get("banned") == user1_id
        await asyncio.sleep(1.5)

        kicked = [e for e in bag_u1.get("events", []) if e.get("type") == "live_kicked"]
        assert kicked, f"user1 did not receive live_kicked WS event. events={bag_u1.get('events')}"
        assert kicked[0].get("model_id") == model_id

        # Session state: user1 out of viewers, in banned_users
        sess = _db.live_sessions.find_one({"model_id": model_id, "status": "live"})
        assert sess is not None
        assert user1_id not in sess.get("viewers", [])
        assert user1_id in sess.get("banned_users", [])

        # user1's next /message → 403
        r = _post(f"/live/{model_id}/message", {"text": "should be blocked"}, user1_tok)
        assert r.status_code == 403, f"expected 403 after ban, got {r.status_code} {r.text}"

        # cleanup
        stop_u1.set(); stop_u2.set(); stop_m.set()
        for t in (t_u1, t_u2, t_m):
            try: await asyncio.wait_for(t, timeout=2)
            except Exception: pass
        # Take model offline so we don't leave live-state dirty for next runs
        _ensure_model_offline(model_isil)
        # Clean up user2 record
        _db.users.delete_one({"id": user2_id})


# ==========================================================
# 6) Bug 7: admin IP block → sweep session_killed WS + close
# 7) Bug 7: current_user IP re-check → 403 on next request
# ==========================================================
class TestIPBlockKillSession:
    @pytest.mark.asyncio
    async def test_admin_ip_block_sweeps_ws(self, admin):
        """Set a TEST user's last_ip to a synthetic IP, admin blocks that IP,
        the sweep must send session_killed on that user's WS and close it."""
        # Fresh test user
        email = f"TEST_iter11_ipblk_{int(time.time()*1000)}@example.com"
        r = _post("/auth/register", {"email": email, "password": "Pass@1234", "display_name": "IPBlkTest"})
        assert r.status_code == 200, r.text
        user = r.json()["user"]
        user_id = user["id"]
        user_tok = r.json()["token"]

        # Manually set last_ip to a synthetic value that only this test user has
        fake_ip = "203.0.113.77"  # TEST-NET-3 RFC5737, safe
        _db.users.update_one({"id": user_id}, {"$set": {"last_ip": fake_ip, "last_asn": None}})

        # Open WS as this user
        bag = {}
        stop = asyncio.Event()
        task = asyncio.create_task(_ws_reader(user_tok, bag, stop))
        for _ in range(20):
            if bag.get("connected"): break
            await asyncio.sleep(0.1)
        assert bag.get("connected"), f"user WS didn't connect: {bag}"

        # Admin creates IP block for fake_ip
        r = _post("/admin/ip_blocks",
                  {"kind": "ip", "value": fake_ip, "reason": "iter11-test"},
                  admin["token"])
        assert r.status_code == 200, r.text
        block = r.json()
        assert block.get("kind") == "ip" and block.get("value") == fake_ip
        assert "sessions_killed" in block, "create_ip_block response must include sessions_killed count"
        assert block["sessions_killed"] >= 1, f"expected >=1 killed, got {block['sessions_killed']}"
        block_id = block["id"]

        # Wait for WS event
        await asyncio.sleep(1.5)
        stop.set()
        try: await asyncio.wait_for(task, timeout=3)
        except Exception: pass

        killed_events = [e for e in bag.get("events", []) if e.get("type") == "session_killed"]
        assert killed_events, f"user WS did not receive session_killed. events={bag.get('events')}"
        assert bag.get("close_code") == 4403 or "close_code" in bag, \
            f"WS should have been closed with 4403. bag={bag}"

        # Cleanup: delete the ip_block (admin's real IP is not fake_ip, so admin still works)
        r = _delete(f"/admin/ip_blocks/{block_id}", admin["token"])
        assert r.status_code == 200
        _db.users.delete_one({"id": user_id})

    def test_current_user_returns_403_when_client_ip_blocked(self, admin, demo):
        """current_user re-checks the ip_blocks collection on every request.
        Insert a matching block via pymongo, verify demo user's next /api/me → 403,
        then remove the block."""
        # Get demo user's actual last_ip (this is the preview egress IP)
        u = _db.users.find_one({"email": USER[0]}, {"_id": 0, "last_ip": 1})
        real_ip = u.get("last_ip")
        assert real_ip, "demo user has no last_ip — cannot test"

        # Insert an ip_block directly (do NOT use admin API — that would sweep+kill admin too,
        # locking us out of the DELETE endpoint that also flows through current_user→require_admin)
        block_id = str(uuid.uuid4())
        _db.ip_blocks.insert_one({
            "id": block_id, "kind": "ip", "value": real_ip,
            "reason": "iter11-current-user-test", "created_at": time.strftime("%Y-%m-%dT%H:%M:%SZ"),
        })
        try:
            r = _get("/auth/me", demo["token"])
            assert r.status_code == 403, f"expected 403 for blocked IP, got {r.status_code} {r.text}"
            # Also assert message contains 'IP blocked'
            body = r.json()
            assert "IP blocked" in (body.get("detail") or ""), body
        finally:
            _db.ip_blocks.delete_one({"id": block_id})

        # Sanity: after removing the block, demo /me works again
        r = _get("/auth/me", demo["token"])
        assert r.status_code == 200, f"post-cleanup /me should be 200, got {r.status_code} {r.text}"
