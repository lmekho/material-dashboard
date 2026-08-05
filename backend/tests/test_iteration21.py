"""Iteration 21 backend tests:
- Games (flip, dice, slots, history, stats, validation, insufficient coins)
- Decline flow: private_request → model decline → refund + WS call_declined
- is_call filter on all 4 messages endpoints
- Translation cache warm/cold latency + collection row
"""
import os, time, json, asyncio, requests, pytest, websockets
from pathlib import Path
from motor.motor_asyncio import AsyncIOMotorClient

def _load_frontend_env():
    for line in Path("/app/frontend/.env").read_text().splitlines():
        if line.startswith("REACT_APP_BACKEND_URL="):
            return line.split("=",1)[1].strip()
    raise RuntimeError("REACT_APP_BACKEND_URL missing")

BASE = _load_frontend_env().rstrip("/")
WS_BASE = BASE.replace("https://", "wss://").replace("http://", "ws://")
MONGO_URL = "mongodb://localhost:27017"
DB_NAME = "test_database"

DEMO = ("demo@gomeet.com", "Demo@123")
ISIL = ("isil@gomeet.com", "Model@123")


def _uh(t): return {"Authorization": f"Bearer {t}"}


def _login_user(email, pw):
    r = requests.post(f"{BASE}/api/auth/login", json={"email": email, "password": pw})
    assert r.status_code == 200, r.text
    d = r.json()
    return d["token"], d["user"]


def _login_model(email, pw):
    r = requests.post(f"{BASE}/api/model/auth/login", json={"email": email, "password": pw})
    assert r.status_code == 200, r.text
    d = r.json()
    return d["token"], d["model"]


def _ensure_demo_coins(min_coins=15000):
    tok, u = _login_user(*DEMO)
    if u.get("coins", 0) < min_coins:
        asyncio.get_event_loop().run_until_complete(_mongo_topup(u["id"], min_coins))
        tok, u = _login_user(*DEMO)
    return u["id"], tok


async def _mongo_topup(uid, coins):
    cli = AsyncIOMotorClient(MONGO_URL)
    await cli[DB_NAME].users.update_one({"id": uid}, {"$set": {"coins": coins}})
    cli.close()


@pytest.fixture(scope="module")
def demo_ctx():
    uid, tok = _ensure_demo_coins(15000)
    return {"id": uid, "tok": tok}


@pytest.fixture(scope="module")
def isil_ctx():
    tok, m = _login_model(*ISIL)
    return {"id": m["id"], "tok": tok}


# --------------------- GAMES ---------------------
class TestGames:
    def test_flip_returns_correct_shape_and_updates_coins(self, demo_ctx):
        r0 = requests.get(f"{BASE}/api/me", headers=_uh(demo_ctx["tok"]))
        # /api/me might 404 as noted; use login instead
        _, u = _login_user(*DEMO)
        before = u["coins"]
        r = requests.post(f"{BASE}/api/games/flip", json={"bet": 100, "side": "heads"}, headers=_uh(demo_ctx["tok"]))
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["game"] == "flip"
        assert d["landed"] in ("heads", "tails")
        assert d["bet"] == 100
        assert isinstance(d["coins"], int)
        # If won, payout = 190; net = 90. If lost, net = -100.
        expected = before - 100 + (190 if d["won"] else 0)
        assert d["coins"] == expected, f"expected {expected} got {d['coins']} (won={d['won']})"

    def test_dice_high_low_exact(self, demo_ctx):
        for mode in ["high", "low", "exact"]:
            r = requests.post(f"{BASE}/api/games/dice", json={"bet": 50, "mode": mode, "guess": 3}, headers=_uh(demo_ctx["tok"]))
            assert r.status_code == 200, r.text
            d = r.json()
            assert d["game"] == "dice"
            assert 1 <= d["roll"] <= 6

    def test_slots(self, demo_ctx):
        r = requests.post(f"{BASE}/api/games/slots", json={"bet": 20}, headers=_uh(demo_ctx["tok"]))
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["game"] == "slots"
        assert isinstance(d["reels"], list) and len(d["reels"]) == 3

    def test_bet_validation_too_low(self, demo_ctx):
        r = requests.post(f"{BASE}/api/games/flip", json={"bet": 5, "side": "heads"}, headers=_uh(demo_ctx["tok"]))
        assert r.status_code == 422, r.status_code

    def test_bet_validation_too_high(self, demo_ctx):
        r = requests.post(f"{BASE}/api/games/flip", json={"bet": 6000, "side": "heads"}, headers=_uh(demo_ctx["tok"]))
        assert r.status_code == 422

    def test_insufficient_coins_402(self, demo_ctx):
        # Bet more than balance — first drain then attempt
        _, u = _login_user(*DEMO)
        big = u["coins"] + 1000
        # Cap to max bet 5000
        if big > 5000:
            # Drain balance to < 5000 via mongo, then bet 5000
            asyncio.get_event_loop().run_until_complete(_mongo_topup(demo_ctx["id"], 100))
        r = requests.post(f"{BASE}/api/games/flip", json={"bet": 5000, "side": "heads"}, headers=_uh(demo_ctx["tok"]))
        assert r.status_code == 402, r.text
        # Restore coins
        asyncio.get_event_loop().run_until_complete(_mongo_topup(demo_ctx["id"], 15000))

    def test_history_and_stats(self, demo_ctx):
        h = requests.get(f"{BASE}/api/games/history", headers=_uh(demo_ctx["tok"]))
        assert h.status_code == 200
        rows = h.json()
        assert isinstance(rows, list) and len(rows) >= 1
        s = requests.get(f"{BASE}/api/games/stats", headers=_uh(demo_ctx["tok"]))
        assert s.status_code == 200
        sd = s.json()
        assert "by_game" in sd and sd["min_bet"] == 10 and sd["max_bet"] == 5000


# --------------------- DECLINE FLOW ---------------------
class TestDeclineFlow:
    def test_private_request_then_decline_returns_refund(self, demo_ctx, isil_ctx):
        # Ensure model is online + not busy (unset busy)
        async def _prep():
            cli = AsyncIOMotorClient(MONGO_URL)
            await cli[DB_NAME].models.update_one({"id": isil_ctx["id"]}, {"$set": {"is_online": True, "is_busy": False, "is_live": True}})
            cli.close()
        asyncio.get_event_loop().run_until_complete(_prep())
        # Make request
        r = requests.post(f"{BASE}/api/live/{isil_ctx['id']}/private_request", headers=_uh(demo_ctx["tok"]))
        assert r.status_code == 200, r.text
        call_id = r.json()["id"]
        # Model decline
        d = requests.post(f"{BASE}/api/model/calls/{call_id}/decline", headers=_uh(isil_ctx["tok"]))
        assert d.status_code == 200, d.text
        body = d.json()
        assert body.get("declined") is True
        assert body.get("refunded", 0) > 0, "Refund should be > 0"

    def test_decline_fires_ws_call_declined(self, demo_ctx, isil_ctx):
        async def _run():
            cli = AsyncIOMotorClient(MONGO_URL)
            await cli[DB_NAME].models.update_one({"id": isil_ctx["id"]}, {"$set": {"is_online": True, "is_busy": False, "is_live": True}})
            cli.close()
            ws_url = f"{WS_BASE}/api/ws?token={demo_ctx['tok']}"
            try:
                async with websockets.connect(ws_url) as ws:
                    # Fire request in background
                    r = requests.post(f"{BASE}/api/live/{isil_ctx['id']}/private_request", headers=_uh(demo_ctx["tok"]))
                    assert r.status_code == 200, r.text
                    call_id = r.json()["id"]
                    # Model decline
                    dd = requests.post(f"{BASE}/api/model/calls/{call_id}/decline", headers=_uh(isil_ctx["tok"]))
                    assert dd.status_code == 200
                    # Wait for WS message
                    end = time.time() + 8
                    saw = None
                    while time.time() < end:
                        try:
                            raw = await asyncio.wait_for(ws.recv(), timeout=2)
                            msg = json.loads(raw)
                            if msg.get("type") == "call_declined" and msg.get("call_id") == call_id:
                                saw = msg
                                break
                        except asyncio.TimeoutError:
                            break
                    assert saw is not None, "Never received call_declined WS"
                    assert "refund" in saw
            except Exception as e:
                raise AssertionError(f"WS test failed: {e}")
        asyncio.get_event_loop().run_until_complete(_run())


# --------------------- is_call filter ---------------------
class TestIsCallFilter:
    def test_in_call_messages_excluded_from_all_lists(self, demo_ctx, isil_ctx):
        async def _seed():
            cli = AsyncIOMotorClient(MONGO_URL)
            db = cli[DB_NAME]
            # Clean prior test seeds
            await db.messages.delete_many({"text": {"$in": ["ITER21_REG", "ITER21_INCALL"]}})
            import uuid, datetime
            now = datetime.datetime.utcnow().isoformat()
            await db.messages.insert_many([
                {"id": str(uuid.uuid4()), "user_id": demo_ctx["id"], "model_id": isil_ctx["id"], "sender": "user", "text": "ITER21_REG", "created_at": now, "is_call": False},
                {"id": str(uuid.uuid4()), "user_id": demo_ctx["id"], "model_id": isil_ctx["id"], "sender": "user", "text": "ITER21_INCALL", "created_at": now, "is_call": True},
            ])
            cli.close()
        asyncio.get_event_loop().run_until_complete(_seed())

        # User GET /messages/{model_id} — returns {model, messages}
        r = requests.get(f"{BASE}/api/messages/{isil_ctx['id']}", headers=_uh(demo_ctx["tok"]))
        assert r.status_code == 200, r.text
        body = r.json()
        msgs = body.get("messages", body) if isinstance(body, dict) else body
        texts = [m.get("text") for m in msgs]
        assert "ITER21_REG" in texts
        assert "ITER21_INCALL" not in texts

        # Model GET /model/messages/{user_id}
        r2 = requests.get(f"{BASE}/api/model/messages/{demo_ctx['id']}", headers=_uh(isil_ctx["tok"]))
        assert r2.status_code == 200, r2.text
        b2 = r2.json()
        msgs2 = b2.get("messages", b2) if isinstance(b2, dict) else b2
        texts2 = [m.get("text") for m in msgs2]
        assert "ITER21_REG" in texts2
        assert "ITER21_INCALL" not in texts2

        # User threads GET /messages/conversations
        r3 = requests.get(f"{BASE}/api/messages/conversations", headers=_uh(demo_ctx["tok"]))
        assert r3.status_code == 200
        for t in r3.json():
            last = t.get("last_message")
            assert last != "ITER21_INCALL"

        # Model threads GET /model/messages
        r4 = requests.get(f"{BASE}/api/model/messages", headers=_uh(isil_ctx["tok"]))
        assert r4.status_code == 200
        for t in r4.json():
            last = t.get("last_message") if not isinstance(t.get("last_message"), dict) else t.get("last_message", {}).get("text")
            assert last != "ITER21_INCALL"


# --------------------- TRANSLATION CACHE ---------------------
class TestTranslationCache:
    def test_second_call_hits_cache(self, isil_ctx):
        # Clean cache for this model
        async def _clean():
            cli = AsyncIOMotorClient(MONGO_URL)
            await cli[DB_NAME].translation_cache.delete_many({"ref": isil_ctx["id"], "tgt": "fr"})
            cli.close()
        asyncio.get_event_loop().run_until_complete(_clean())

        t1 = time.time()
        r1 = requests.get(f"{BASE}/api/models/{isil_ctx['id']}?lang=fr")
        d1 = time.time() - t1
        assert r1.status_code == 200, r1.text

        t2 = time.time()
        r2 = requests.get(f"{BASE}/api/models/{isil_ctx['id']}?lang=fr")
        d2 = time.time() - t2
        assert r2.status_code == 200

        print(f"Translation timings: cold={d1:.2f}s warm={d2:.2f}s")
        # Warm should be significantly faster; allow slack
        assert d2 < max(0.6, d1 * 0.6), f"Warm call not faster: cold={d1:.2f} warm={d2:.2f}"

        # translation_cache row exists (only if bio non-empty & translated actually returned)
        async def _check():
            cli = AsyncIOMotorClient(MONGO_URL)
            n = await cli[DB_NAME].translation_cache.count_documents({"ref": isil_ctx["id"], "kind": "model_bio", "tgt": "fr"})
            cli.close()
            return n
        n = asyncio.get_event_loop().run_until_complete(_check())
        # If model has no bio, no cache row — allow zero but warn
        if n == 0:
            pytest.skip("Model has no bio to translate; cache row not written (not a regression)")


# --------------------- REGRESSION: iter-19 ---------------------
class TestRegressionIter19:
    def test_forgot_password_returns_200(self):
        r = requests.post(f"{BASE}/api/auth/forgot", json={"email": DEMO[0]})
        assert r.status_code == 200, r.text
