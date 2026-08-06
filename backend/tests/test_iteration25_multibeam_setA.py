"""Iter-25 Set A backend tests: viewer heartbeat/leave_viewer + chat endpoints.

Covers:
  • POST /api/multi_beam/rooms/{id}/heartbeat  (upserts mb_presence row)
  • GET  /api/multi_beam/rooms/{id}            (viewer_count from mb_presence, 30s TTL)
  • POST /api/multi_beam/rooms/{id}/leave_viewer (deletes row + count drop)
  • Viewer count decay (rewind last_seen >30s -> not counted)
  • POST /api/multi_beam/rooms/{id}/chat  (auth required, user + model roles)
  • Chat validations: empty=400, >300 truncated, unauth=401
  • GET  /api/multi_beam/rooms/{id}/chat  (chronological order, most recent 50)
"""
import os
import uuid
import asyncio
from datetime import datetime, timezone, timedelta

import pytest
import requests

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL", "https://model-live.preview.emergentagent.com").rstrip("/")
ROOM_ID = "multi-beam-1"

USER_EMAIL = "demo@gomeet.com"; USER_PASS = "Demo@123"
MODEL_EMAIL = "isil@gomeet.com"; MODEL_PASS = "Model@123"


# ---------- fixtures ----------
@pytest.fixture(scope="module")
def user_token():
    r = requests.post(f"{BASE_URL}/api/auth/login", json={"email": USER_EMAIL, "password": USER_PASS}, timeout=20)
    assert r.status_code == 200, r.text
    return r.json()["token"]


@pytest.fixture(scope="module")
def model_token():
    r = requests.post(f"{BASE_URL}/api/model/auth/login", json={"email": MODEL_EMAIL, "password": MODEL_PASS}, timeout=20)
    assert r.status_code == 200, r.text
    data = r.json()
    return data.get("token") or data.get("access_token")


def _hdr(tok):
    return {"Authorization": f"Bearer {tok}"}


# ---------- Direct DB helpers (for decay test + cleanup) ----------
@pytest.fixture(scope="module")
def db():
    from motor.motor_asyncio import AsyncIOMotorClient
    mongo_url = os.environ.get("MONGO_URL", "mongodb://localhost:27017")
    db_name = os.environ.get("DB_NAME", "test_database")
    client = AsyncIOMotorClient(mongo_url)
    return client[db_name]


def _run(coro):
    return asyncio.get_event_loop().run_until_complete(coro)


# ============ VIEWER PRESENCE ============
class TestViewerPresence:
    def test_heartbeat_single_and_count(self, db):
        sess = f"TEST_sess_{uuid.uuid4().hex[:8]}"
        # Clean any leftovers for this room from prior test runs
        _run(db.mb_presence.delete_many({"room_id": ROOM_ID}))

        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/heartbeat",
                          json={"session_id": sess}, timeout=15)
        assert r.status_code == 200, r.text
        assert r.json().get("ok") is True

        # Row exists
        row = _run(db.mb_presence.find_one({"room_id": ROOM_ID, "session_id": sess}))
        assert row is not None
        assert "last_seen" in row

        # viewer_count >= 1
        g = requests.get(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}", timeout=15)
        assert g.status_code == 200
        assert g.json()["viewer_count"] >= 1

        # cleanup
        _run(db.mb_presence.delete_one({"room_id": ROOM_ID, "session_id": sess}))

    def test_three_sessions_count_three(self, db):
        _run(db.mb_presence.delete_many({"room_id": ROOM_ID}))
        sessions = [f"TEST_sess_{uuid.uuid4().hex[:8]}" for _ in range(3)]
        for s in sessions:
            r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/heartbeat",
                              json={"session_id": s}, timeout=15)
            assert r.status_code == 200
        g = requests.get(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}", timeout=15)
        assert g.status_code == 200
        assert g.json()["viewer_count"] == 3, g.json()
        _run(db.mb_presence.delete_many({"room_id": ROOM_ID}))

    def test_decay_stale_presence_not_counted(self, db):
        _run(db.mb_presence.delete_many({"room_id": ROOM_ID}))
        active = f"TEST_active_{uuid.uuid4().hex[:6]}"
        stale = f"TEST_stale_{uuid.uuid4().hex[:6]}"
        requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/heartbeat",
                      json={"session_id": active}, timeout=15).raise_for_status()
        requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/heartbeat",
                      json={"session_id": stale}, timeout=15).raise_for_status()
        # Rewind stale row's last_seen to >30s ago
        old = (datetime.now(timezone.utc) - timedelta(seconds=60)).isoformat()
        _run(db.mb_presence.update_one({"room_id": ROOM_ID, "session_id": stale},
                                       {"$set": {"last_seen": old}}))
        g = requests.get(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}", timeout=15)
        assert g.status_code == 200
        vc = g.json()["viewer_count"]
        assert vc == 1, f"expected 1 active, got {vc}"
        _run(db.mb_presence.delete_many({"room_id": ROOM_ID}))

    def test_leave_viewer_removes_row(self, db):
        _run(db.mb_presence.delete_many({"room_id": ROOM_ID}))
        s = f"TEST_leave_{uuid.uuid4().hex[:6]}"
        requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/heartbeat",
                      json={"session_id": s}, timeout=15).raise_for_status()
        assert requests.get(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}", timeout=15).json()["viewer_count"] == 1

        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/leave_viewer",
                          json={"session_id": s}, timeout=15)
        assert r.status_code == 200
        assert _run(db.mb_presence.find_one({"room_id": ROOM_ID, "session_id": s})) is None
        assert requests.get(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}", timeout=15).json()["viewer_count"] == 0


# ============ CHAT ============
class TestChat:
    def test_chat_unauth_401(self):
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/chat",
                          json={"text": "no auth here"}, timeout=15)
        assert r.status_code == 401, r.text

    def test_chat_empty_400(self, user_token):
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/chat",
                          json={"text": "   "}, headers=_hdr(user_token), timeout=15)
        assert r.status_code == 400
        assert "empty" in r.text.lower()

    def test_chat_user_send_and_persist(self, user_token, db):
        text = f"TEST_hello_{uuid.uuid4().hex[:6]}"
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/chat",
                          json={"text": text}, headers=_hdr(user_token), timeout=15)
        assert r.status_code == 200, r.text
        d = r.json()
        for k in ("id", "room_id", "from_id", "from_role", "from_name", "text", "created_at"):
            assert k in d, f"missing key {k} in {d}"
        assert d["room_id"] == ROOM_ID
        assert d["from_role"] == "user"
        assert d["text"] == text

        # Row exists in DB
        row = _run(db.mb_chat.find_one({"id": d["id"]}))
        assert row is not None
        assert row["text"] == text

    def test_chat_model_send(self, model_token):
        text = f"TEST_model_{uuid.uuid4().hex[:6]}"
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/chat",
                          json={"text": text}, headers=_hdr(model_token), timeout=15)
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["from_role"] == "model"
        assert d["text"] == text

    def test_chat_truncated_at_300(self, user_token, db):
        long_text = "A" * 500
        r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/chat",
                          json={"text": long_text}, headers=_hdr(user_token), timeout=15)
        assert r.status_code == 200
        d = r.json()
        assert len(d["text"]) <= 300, f"expected <=300, got {len(d['text'])}"
        assert len(d["text"]) == 300
        row = _run(db.mb_chat.find_one({"id": d["id"]}))
        assert row is not None and len(row["text"]) <= 300

    def test_chat_get_returns_chronological(self, user_token, db):
        # Clean and send 3 messages
        _run(db.mb_chat.delete_many({"room_id": ROOM_ID, "text": {"$regex": "^TEST_order_"}}))
        texts = [f"TEST_order_{i}_{uuid.uuid4().hex[:4]}" for i in range(3)]
        for t in texts:
            r = requests.post(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/chat",
                              json={"text": t}, headers=_hdr(user_token), timeout=15)
            assert r.status_code == 200

        g = requests.get(f"{BASE_URL}/api/multi_beam/rooms/{ROOM_ID}/chat", timeout=15)
        assert g.status_code == 200
        rows = g.json()
        assert isinstance(rows, list)
        assert len(rows) <= 50
        # Filter our tests + verify chronological ascending
        ours = [r for r in rows if r.get("text", "").startswith("TEST_order_")]
        assert [r["text"] for r in ours] == texts, f"order wrong: {[r['text'] for r in ours]}"
        # created_at ascending
        ts = [r["created_at"] for r in ours]
        assert ts == sorted(ts)


# ============ CLEANUP ============
@pytest.fixture(scope="module", autouse=True)
def _cleanup(db):
    yield
    try:
        _run(db.mb_presence.delete_many({"session_id": {"$regex": "^TEST_"}}))
        _run(db.mb_chat.delete_many({"text": {"$regex": "^TEST_"}}))
    except Exception:
        pass
