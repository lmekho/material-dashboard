"""Iteration 47 (post iter-46) — validate 10-bug batch backend items:
  1. MB Admin mute + unmute of a user in multi-beam-1.
  2. Model unmute in live (isil): mute -> unmute cycle for demo.
  3. MB top_viewers now includes seated MODELS with kind='model'+on_stage=True.
  4. Avatar frame_key surfaces on MB + Live top_viewers rows when set.
  5. Security regression: /api/models/live/all does NOT leak password_hash/login_email.
"""
import os
import time
import requests
import pytest

BASE = os.environ["REACT_APP_BACKEND_URL"].rstrip("/")
ROOM_ID = "multi-beam-1"


def _login_user(email, password):
    r = requests.post(f"{BASE}/api/auth/login", json={"email": email, "password": password})
    assert r.status_code == 200, r.text
    return r.json()


def _login_model(email, password):
    r = requests.post(f"{BASE}/api/model/auth/login", json={"email": email, "password": password})
    assert r.status_code == 200, r.text
    return r.json()


@pytest.fixture(scope="module")
def demo():
    return _login_user("demo@gomeet.com", "Demo@123")


@pytest.fixture(scope="module")
def isil():
    return _login_model("isil@gomeet.com", "Model@123")


@pytest.fixture(scope="module")
def mally():
    return _login_model("mally@gomeet.com", "Model@123")


@pytest.fixture(scope="module")
def bebel():
    return _login_model("bebel@gomeet.com", "Model@123")


def _auth(token):
    return {"Authorization": f"Bearer {token}"}


# ---------- 5. Security regression --------------------------------------
def test_models_live_all_no_sensitive_fields(demo):
    r = requests.get(f"{BASE}/api/models/live/all", headers=_auth(demo["token"]))
    assert r.status_code == 200, r.text
    data = r.json()
    for m in data:
        assert "password_hash" not in m, f"password_hash leaked: {m}"
        assert "login_email" not in m, f"login_email leaked: {m}"


# ---------- 1 + 3 + 4. MB Admin mute/unmute + seated models in top_viewers ----
def test_mb_admin_mute_unmute_and_top_viewers_includes_seated_model(demo, mally, bebel):
    # Ensure mally is not seated as admin anywhere first
    # Claim admin in multi-beam-1
    r = requests.post(
        f"{BASE}/api/multi_beam/rooms/{ROOM_ID}/claim",
        json={"kind": "admin"},
        headers=_auth(mally["token"]),
    )
    # 200 first time, 409 if already admin somewhere else -> release then retry
    if r.status_code == 409:
        # Attempt release by ending stream on any room mally admins in.
        # Best-effort: try ending stream on this room in case a stale slot.
        requests.post(f"{BASE}/api/multi_beam/rooms/{ROOM_ID}/mod/end_stream", headers=_auth(mally["token"]))
        r = requests.post(
            f"{BASE}/api/multi_beam/rooms/{ROOM_ID}/claim",
            json={"kind": "admin"},
            headers=_auth(mally["token"]),
        )
    assert r.status_code == 200, f"admin claim failed: {r.status_code} {r.text}"

    # Demo user sends heartbeat to be considered present
    hb = requests.post(
        f"{BASE}/api/multi_beam/rooms/{ROOM_ID}/heartbeat",
        json={"session_id": "test-session-47"},
        headers=_auth(demo["token"]),
    )
    assert hb.status_code == 200, hb.text

    demo_id = demo["user"]["id"]

    # Mute demo
    mr = requests.post(
        f"{BASE}/api/multi_beam/rooms/{ROOM_ID}/mod/mute_user/{demo_id}",
        headers=_auth(mally["token"]),
    )
    assert mr.status_code == 200, mr.text
    assert mr.json().get("muted") is True

    # Unmute demo
    ur = requests.post(
        f"{BASE}/api/multi_beam/rooms/{ROOM_ID}/mod/unmute_user/{demo_id}",
        headers=_auth(mally["token"]),
    )
    assert ur.status_code == 200, ur.text
    assert ur.json().get("unmuted") is True

    # Have bebel request a slot -> mally approves
    rs = requests.post(
        f"{BASE}/api/multi_beam/rooms/{ROOM_ID}/request_slot",
        headers=_auth(bebel["token"]),
    )
    assert rs.status_code == 200, rs.text
    rs_data = rs.json()
    if rs_data.get("pending"):
        req_id = rs_data["request_id"]
        ap = requests.post(
            f"{BASE}/api/multi_beam/rooms/{ROOM_ID}/slot_requests/{req_id}/approve",
            headers=_auth(mally["token"]),
        )
        assert ap.status_code == 200, ap.text
    # seated instantly (no admin path fallback) also OK

    # Now top_viewers should include bebel (kind=model, on_stage=True)
    tv = requests.get(
        f"{BASE}/api/multi_beam/rooms/{ROOM_ID}/top_viewers",
        headers=_auth(mally["token"]),
    )
    assert tv.status_code == 200, tv.text
    viewers = tv.json().get("viewers", [])
    bebel_id = bebel["model"]["id"] if "model" in bebel else bebel.get("id")
    # Some backends return {'token','model':{...}} - guard
    if not bebel_id:
        me = requests.get(f"{BASE}/api/model/me", headers=_auth(bebel["token"]))
        bebel_id = me.json()["id"] if me.status_code == 200 else None
    model_rows = [v for v in viewers if v.get("kind") == "model"]
    assert len(model_rows) >= 1, f"expected at least one seated model row; got {viewers}"
    assert all(v.get("on_stage") is True for v in model_rows), model_rows

    # frame_key key optionally present on user rows (schema check only)
    for v in viewers:
        if v.get("kind") == "user" and "frame_key" in v:
            assert v["frame_key"] is None or isinstance(v["frame_key"], str)

    # cleanup: end stream so future test runs are clean
    requests.post(f"{BASE}/api/multi_beam/rooms/{ROOM_ID}/mod/end_stream", headers=_auth(mally["token"]))


# ---------- 2. Model unmute in live ------------------------------------
def test_model_live_mute_and_unmute(demo, isil):
    # isil goes live
    r = requests.post(f"{BASE}/api/model/live/toggle", headers=_auth(isil["token"]))
    assert r.status_code == 200, r.text
    body = r.json()
    # ensure live=true (toggle may have flipped off). If not live, toggle again.
    if not body.get("is_live"):
        r = requests.post(f"{BASE}/api/model/live/toggle", headers=_auth(isil["token"]))
        assert r.status_code == 200
        body = r.json()
    assert body.get("is_live") is True, body

    model_id = isil["model"]["id"] if "model" in isil else body.get("model_id") or body.get("id")
    if not model_id:
        me = requests.get(f"{BASE}/api/model/me", headers=_auth(isil["token"]))
        model_id = me.json()["id"]

    # demo joins
    j = requests.post(f"{BASE}/api/live/{model_id}/join", headers=_auth(demo["token"]))
    assert j.status_code in (200, 402, 403, 409), j.text  # 402 = need coins for entry fee
    # if not joined due to entry-fee, skip mute test.
    demo_id = demo["user"]["id"]

    # Mute
    mr = requests.post(
        f"{BASE}/api/model/live/mute_user/{demo_id}",
        headers=_auth(isil["token"]),
    )
    assert mr.status_code == 200, f"mute failed: {mr.status_code} {mr.text}"

    # Unmute
    ur = requests.post(
        f"{BASE}/api/model/live/unmute_user/{demo_id}",
        headers=_auth(isil["token"]),
    )
    assert ur.status_code == 200, f"unmute failed: {ur.status_code} {ur.text}"
    body = ur.json()
    # Backend returns {"unmuted": <user_id>} — must be non-None (not False).
    assert body.get("unmuted") not in (None, False), body

    # End live
    requests.post(f"{BASE}/api/model/live/toggle", headers=_auth(isil["token"]))


# ---------- 4b. /api/live/{model_id}/top_viewers frame_key key ---------
def test_live_top_viewers_schema(demo, isil):
    # go live, join, fetch top_viewers, assert frame_key key allowed
    r = requests.post(f"{BASE}/api/model/live/toggle", headers=_auth(isil["token"]))
    assert r.status_code == 200
    if not r.json().get("is_live"):
        r = requests.post(f"{BASE}/api/model/live/toggle", headers=_auth(isil["token"]))
    model_id = None
    me = requests.get(f"{BASE}/api/model/me", headers=_auth(isil["token"]))
    if me.status_code == 200:
        model_id = me.json()["id"]
    requests.post(f"{BASE}/api/live/{model_id}/join", headers=_auth(demo["token"]))

    tv = requests.get(
        f"{BASE}/api/live/{model_id}/top_viewers",
        headers=_auth(demo["token"]),
    )
    assert tv.status_code == 200, tv.text
    viewers = tv.json().get("viewers", [])
    # frame_key is optional but if present must be str or null
    for v in viewers:
        if "frame_key" in v:
            assert v["frame_key"] is None or isinstance(v["frame_key"], str)

    # End live
    requests.post(f"{BASE}/api/model/live/toggle", headers=_auth(isil["token"]))
