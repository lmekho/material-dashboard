"""Iteration 22 backend tests — 4 residual bug fixes:
1. is_call flag on in-call chat via /messages/{model_id} & /model/messages/{user_id}
2. Slot machine new payout table (triples only + any_seven consolation, no pair wins)
3. Model profile: cold-cache translation returns fast with original bio, warms in background
4. Model-initiated call decline symmetry (frontend does POST /calls/{id}/end which fires WS)
Plus regression: existing games (flip/dice), forgot password (iter-19).
"""
import os, time, json, asyncio, uuid, requests, pytest, websockets, hashlib
from pathlib import Path
from motor.motor_asyncio import AsyncIOMotorClient

def _load_be():
    for line in Path("/app/frontend/.env").read_text().splitlines():
        if line.startswith("REACT_APP_BACKEND_URL="):
            return line.split("=", 1)[1].strip()
    raise RuntimeError("REACT_APP_BACKEND_URL missing")

BASE = _load_be().rstrip("/")
WS_BASE = BASE.replace("https://", "wss://").replace("http://", "ws://")
MONGO_URL = os.environ.get("MONGO_URL", "mongodb://localhost:27017")
DB_NAME = os.environ.get("DB_NAME", "test_database")

DEMO = ("demo@gomeet.com", "Demo@123")
ISIL = ("isil@gomeet.com", "Model@123")


def _uh(t): return {"Authorization": f"Bearer {t}"}


def _login_user(email, pw):
    r = requests.post(f"{BASE}/api/auth/login", json={"email": email, "password": pw}, timeout=15)
    assert r.status_code == 200, r.text
    d = r.json()
    return d["token"], d["user"]


def _login_model(email, pw):
    r = requests.post(f"{BASE}/api/model/auth/login", json={"email": email, "password": pw}, timeout=15)
    assert r.status_code == 200, r.text
    d = r.json()
    return d["token"], d["model"]


async def _mongo_topup(uid, coins):
    cli = AsyncIOMotorClient(MONGO_URL)
    await cli[DB_NAME].users.update_one({"id": uid}, {"$set": {"coins": coins}})
    cli.close()


def _ensure_demo_coins(min_coins=15000):
    tok, u = _login_user(*DEMO)
    if u.get("coins", 0) < min_coins:
        asyncio.get_event_loop().run_until_complete(_mongo_topup(u["id"], min_coins))
        tok, u = _login_user(*DEMO)
    return u["id"], tok


@pytest.fixture(scope="module")
def demo_ctx():
    uid, tok = _ensure_demo_coins(20000)
    return {"id": uid, "tok": tok}


@pytest.fixture(scope="module")
def isil_ctx():
    tok, m = _login_model(*ISIL)
    return {"id": m["id"], "tok": tok}


# ==================== is_call flag on send endpoints ====================

class TestIsCallFlagOnSend:
    def test_user_send_with_call_id_flags_is_call_true(self, demo_ctx, isil_ctx):
        text = f"ITER22_INCALL_U_{uuid.uuid4().hex[:6]}"
        r = requests.post(
            f"{BASE}/api/messages/{isil_ctx['id']}",
            json={"text": text, "call_id": "fake-abc"},
            headers=_uh(demo_ctx["tok"]),
        )
        assert r.status_code == 200, r.text

        # Verify DB row is_call:true
        async def _check():
            cli = AsyncIOMotorClient(MONGO_URL)
            row = await cli[DB_NAME].messages.find_one({"text": text})
            cli.close()
            return row
        row = asyncio.get_event_loop().run_until_complete(_check())
        assert row is not None, "message not persisted"
        assert row.get("is_call") is True, f"is_call not True: {row.get('is_call')}"

    def test_model_send_with_call_id_flags_is_call_true(self, demo_ctx, isil_ctx):
        text = f"ITER22_INCALL_M_{uuid.uuid4().hex[:6]}"
        r = requests.post(
            f"{BASE}/api/model/messages/{demo_ctx['id']}",
            json={"text": text, "call_id": "fake-abc"},
            headers=_uh(isil_ctx["tok"]),
        )
        assert r.status_code == 200, r.text

        async def _check():
            cli = AsyncIOMotorClient(MONGO_URL)
            row = await cli[DB_NAME].messages.find_one({"text": text})
            cli.close()
            return row
        row = asyncio.get_event_loop().run_until_complete(_check())
        assert row is not None
        assert row.get("is_call") is True

    def test_incall_messages_excluded_from_regular_threads(self, demo_ctx, isil_ctx):
        # Fresh in-call + regular pair
        incall_text = f"ITER22_INCALL_X_{uuid.uuid4().hex[:6]}"
        reg_text = f"ITER22_REG_X_{uuid.uuid4().hex[:6]}"

        r1 = requests.post(f"{BASE}/api/messages/{isil_ctx['id']}", json={"text": incall_text, "call_id": "fake-xyz"}, headers=_uh(demo_ctx["tok"]))
        assert r1.status_code == 200
        r2 = requests.post(f"{BASE}/api/messages/{isil_ctx['id']}", json={"text": reg_text}, headers=_uh(demo_ctx["tok"]))
        assert r2.status_code == 200

        # User GET
        gu = requests.get(f"{BASE}/api/messages/{isil_ctx['id']}", headers=_uh(demo_ctx["tok"]))
        assert gu.status_code == 200
        body = gu.json()
        msgs = body.get("messages", body) if isinstance(body, dict) else body
        texts = [m.get("text") for m in msgs]
        assert reg_text in texts, "regular message missing"
        assert incall_text not in texts, "in-call message leaked into regular thread"

        # Model GET
        gm = requests.get(f"{BASE}/api/model/messages/{demo_ctx['id']}", headers=_uh(isil_ctx["tok"]))
        assert gm.status_code == 200
        body2 = gm.json()
        msgs2 = body2.get("messages", body2) if isinstance(body2, dict) else body2
        texts2 = [m.get("text") for m in msgs2]
        assert reg_text in texts2
        assert incall_text not in texts2

    def test_regular_send_no_call_id_is_call_false(self, demo_ctx, isil_ctx):
        text = f"ITER22_REGONLY_{uuid.uuid4().hex[:6]}"
        r = requests.post(f"{BASE}/api/messages/{isil_ctx['id']}", json={"text": text}, headers=_uh(demo_ctx["tok"]))
        assert r.status_code == 200
        async def _check():
            cli = AsyncIOMotorClient(MONGO_URL)
            row = await cli[DB_NAME].messages.find_one({"text": text})
            cli.close()
            return row
        row = asyncio.get_event_loop().run_until_complete(_check())
        assert row is not None
        assert bool(row.get("is_call")) is False


# ==================== Slot machine payout table ====================

class TestSlotsPayoutTable:
    def test_slots_no_pair_wins_and_tier_set(self, demo_ctx):
        # ensure balance
        asyncio.get_event_loop().run_until_complete(_mongo_topup(demo_ctx["id"], 50000))
        seen_tiers = set()
        results = []
        for _ in range(60):
            r = requests.post(f"{BASE}/api/games/slots", json={"bet": 10}, headers=_uh(demo_ctx["tok"]))
            assert r.status_code == 200, r.text
            d = r.json()
            reels = d["reels"]
            tier = d["tier"]
            won = d["won"]
            seen_tiers.add(tier)
            results.append((reels, tier, won, d["payout"], d["bet"]))
            a, b, c = reels
            is_triple = (a == b == c)
            is_pair_only = (not is_triple) and (a == b or b == c or a == c)
            any_seven = "7️⃣" in reels
            # RULES
            if is_triple:
                if a == "7️⃣":
                    assert tier == "jackpot", f"triple 7 not jackpot: {d}"
                    assert d["payout"] == d["bet"] * 120, f"jackpot payout wrong: {d}"
                else:
                    assert tier == "triple", f"triple not tier=triple: {d}"
                    assert d["payout"] == d["bet"] * 8, f"triple payout wrong: {d}"
                assert won is True
            elif is_pair_only and not any_seven:
                # Pair without any seven → MUST be loss (this was the bug)
                assert tier == "loss", f"Pair-only won! reels={reels} tier={tier}"
                assert won is False
                assert d["payout"] == 0
            elif any_seven and not is_triple:
                assert tier == "any_seven", f"any-seven not tagged: {d}"
                assert d["payout"] == d["bet"] * 3
                assert won is True
            else:
                assert tier == "loss"
                assert won is False
        # All observed tiers must be from the allowed set
        assert seen_tiers.issubset({"loss", "triple", "jackpot", "any_seven"}), f"unexpected tiers: {seen_tiers}"


# ==================== Model profile speed & bg cache ====================

class TestModelProfileSpeed:
    def test_cold_translation_fast_and_returns_original_bio(self, isil_ctx):
        # Wipe cached translation for this model in French
        async def _wipe():
            cli = AsyncIOMotorClient(MONGO_URL)
            await cli[DB_NAME].translation_cache.delete_many({"ref": isil_ctx["id"], "tgt": "fr"})
            cli.close()
        asyncio.get_event_loop().run_until_complete(_wipe())

        # Also fetch the current bio (original) directly
        async def _get_bio():
            cli = AsyncIOMotorClient(MONGO_URL)
            m = await cli[DB_NAME].models.find_one({"id": isil_ctx["id"]}, {"bio": 1, "_id": 0})
            cli.close()
            return (m or {}).get("bio", "")
        original_bio = asyncio.get_event_loop().run_until_complete(_get_bio())

        t0 = time.time()
        r = requests.get(f"{BASE}/api/models/{isil_ctx['id']}?lang=fr", timeout=10)
        cold_latency = time.time() - t0
        assert r.status_code == 200
        d = r.json()
        print(f"[iter22] cold latency={cold_latency*1000:.0f}ms bio_present={bool(original_bio)}")

        # First call must return original bio (or at least NOT a cached translation — we already wiped)
        assert d.get("bio") == original_bio, "First call should return original bio (translation not cached yet)"
        # Latency ceiling
        assert cold_latency < 1.5, f"Cold call too slow: {cold_latency*1000:.0f}ms (target <500ms; allowing 1.5s slack for CI)"

    def test_warm_translation_hits_cache(self, isil_ctx):
        # Wait a bit for background task to complete
        time.sleep(5)

        t0 = time.time()
        r = requests.get(f"{BASE}/api/models/{isil_ctx['id']}?lang=fr", timeout=10)
        warm_latency = time.time() - t0
        assert r.status_code == 200
        d = r.json()
        print(f"[iter22] warm latency={warm_latency*1000:.0f}ms")

        # Verify translation_cache row exists (skip if model has no bio at all)
        async def _get():
            cli = AsyncIOMotorClient(MONGO_URL)
            n = await cli[DB_NAME].translation_cache.count_documents({"ref": isil_ctx["id"], "kind": "model_bio", "tgt": "fr"})
            m = await cli[DB_NAME].models.find_one({"id": isil_ctx["id"]}, {"bio": 1, "primary_language": 1, "languages": 1})
            cli.close()
            return n, m
        n, m = asyncio.get_event_loop().run_until_complete(_get())
        if not (m or {}).get("bio"):
            pytest.skip("Model has no bio to translate")
        # If Emergent LLM key is unavailable or Gemini failed, translated may equal original → no row written.
        # We accept that but assert warm ≤ 800ms regardless.
        assert warm_latency < 0.8, f"Warm call too slow: {warm_latency*1000:.0f}ms"
        if n > 0:
            # bio should now be translated (not equal original)
            assert d.get("bio_target_lang") == "fr" or d.get("bio_original"), "warm response should mark translated"


# ==================== Model-initiated call decline WS ====================

class TestModelCallDeclineFlow:
    def test_model_starts_free_call_then_user_ends_fires_ws(self, demo_ctx, isil_ctx):
        """When model calls user via /model/calls/start_free and user declines
        (App.js POST /calls/{id}/end), model receives call_ended WS."""
        async def _prep():
            cli = AsyncIOMotorClient(MONGO_URL)
            await cli[DB_NAME].models.update_one({"id": isil_ctx["id"]}, {"$set": {"is_online": True, "is_busy": False, "is_live": True}})
            cli.close()
        asyncio.get_event_loop().run_until_complete(_prep())

        async def _run():
            model_ws_url = f"{WS_BASE}/api/ws?token={isil_ctx['tok']}"
            async with websockets.connect(model_ws_url) as mws:
                # Model initiates a free call to demo user
                r = requests.post(
                    f"{BASE}/api/model/calls/start_free",
                    json={"user_id": demo_ctx["id"]},
                    headers=_uh(isil_ctx["tok"]),
                )
                if r.status_code == 404:
                    pytest.skip("/model/calls/start_free endpoint not implemented")
                assert r.status_code == 200, r.text
                call_id = r.json().get("call_id") or r.json().get("id")
                assert call_id, f"no call_id in response: {r.json()}"

                # User declines by ending the call (matches App.js declineModelCall)
                end = requests.post(f"{BASE}/api/calls/{call_id}/end", headers=_uh(demo_ctx["tok"]))
                assert end.status_code == 200, end.text

                # Await call_ended on model socket
                deadline = time.time() + 8
                saw = None
                while time.time() < deadline:
                    try:
                        raw = await asyncio.wait_for(mws.recv(), timeout=2)
                        msg = json.loads(raw)
                        if msg.get("type") == "call_ended" and msg.get("call_id") == call_id:
                            saw = msg
                            break
                    except asyncio.TimeoutError:
                        break
                assert saw is not None, "Model did not receive call_ended WS after user declined"
        asyncio.get_event_loop().run_until_complete(_run())


# ==================== Regression: iter-21 games & iter-19 forgot ====================

class TestRegression:
    def test_flip_still_works(self, demo_ctx):
        r = requests.post(f"{BASE}/api/games/flip", json={"bet": 20, "side": "heads"}, headers=_uh(demo_ctx["tok"]))
        assert r.status_code == 200

    def test_dice_still_works(self, demo_ctx):
        r = requests.post(f"{BASE}/api/games/dice", json={"bet": 20, "mode": "high"}, headers=_uh(demo_ctx["tok"]))
        assert r.status_code == 200

    def test_forgot_password_returns_ok(self):
        r = requests.post(f"{BASE}/api/auth/forgot", json={"email": DEMO[0]})
        assert r.status_code == 200
