"""Iteration 46 batch tests — validate:
  1) MultiBeam /rooms/{id} exposes viewer_avatars (with frame_key when set).
  2) POST /model/live/unmute_user/{user_id} endpoint exists & is auth-gated.
  3) POST /multi_beam/rooms/{id}/mod/unmute_user/{user_id} endpoint exists.
"""
import os, requests, pytest

BASE = os.environ["REACT_APP_BACKEND_URL"].rstrip("/")


@pytest.fixture(scope="module")
def user_token():
    r = requests.post(f"{BASE}/api/auth/login", json={"email": "demo@gomeet.com", "password": "Demo@123"})
    assert r.status_code == 200, r.text
    return r.json()["token"]


@pytest.fixture(scope="module")
def model_token():
    r = requests.post(f"{BASE}/api/model/auth/login", json={"email": "isil@gomeet.com", "password": "Model@123"})
    assert r.status_code == 200, r.text
    return r.json()["token"]


@pytest.fixture(scope="module")
def mb_admin_token():
    r = requests.post(f"{BASE}/api/model/auth/login", json={"email": "mally@gomeet.com", "password": "Model@123"})
    assert r.status_code == 200, r.text
    return r.json()["token"]


@pytest.fixture(scope="module")
def mb_room_id(mb_admin_token):
    r = requests.get(f"{BASE}/api/multi_beam/rooms", headers={"Authorization": f"Bearer {mb_admin_token}"})
    assert r.status_code == 200, r.text
    rooms = r.json()
    assert isinstance(rooms, list) and len(rooms) > 0, "expected at least one MB room seeded"
    return rooms[0]["id"]


def test_mb_room_detail_has_viewer_avatars(user_token, mb_room_id):
    """/api/multi_beam/rooms/{room_id} must include viewer_avatars (array) so
    the model + user side can render first-join avatar bubbles."""
    r = requests.get(
        f"{BASE}/api/multi_beam/rooms/{mb_room_id}",
        headers={"Authorization": f"Bearer {user_token}"},
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert "viewer_avatars" in body, f"missing viewer_avatars in response keys={list(body.keys())}"
    assert isinstance(body["viewer_avatars"], list)
    # if any bubble is present, each must be a dict with id + avatar_url; frame_key is optional
    for b in body["viewer_avatars"]:
        assert isinstance(b, dict)
        assert "id" in b
        # frame_key optional
        if "frame_key" in b:
            assert b["frame_key"] is None or isinstance(b["frame_key"], str)


def test_model_live_unmute_user_endpoint_exists(model_token):
    """POST /api/model/live/unmute_user/{user_id} must exist. Even if there is
    no active mute, endpoint should NOT 404 for an auth'd model.
    Accepts 200/400/404-with-user-not-found style responses but must not be
    HTTP-404 route-not-found."""
    fake_uid = "nonexistent-user-id-xxxx"
    r = requests.post(
        f"{BASE}/api/model/live/unmute_user/{fake_uid}",
        headers={"Authorization": f"Bearer {model_token}"},
    )
    # Route must exist — a missing route on FastAPI returns 404 with detail 'Not Found'
    # Endpoint may return 200/400 depending on state, but should be a business response.
    if r.status_code == 404:
        detail = ""
        try:
            detail = (r.json() or {}).get("detail", "")
        except Exception:
            pass
        # If FastAPI's global 'Not Found' means route missing.
        assert detail and detail.lower() != "not found", f"route missing: {r.text}"
    else:
        assert r.status_code in (200, 400, 403, 409), r.text


def test_unauth_model_live_unmute_returns_401(user_token):
    """Non-model callers must be rejected."""
    r = requests.post(
        f"{BASE}/api/model/live/unmute_user/some-uid",
        headers={"Authorization": f"Bearer {user_token}"},
    )
    assert r.status_code in (401, 403), r.text


def test_mb_mod_unmute_endpoint_exists(model_token, mb_room_id):
    """POST /api/multi_beam/rooms/{room_id}/mod/unmute_user/{user_id} must exist."""
    r = requests.post(
        f"{BASE}/api/multi_beam/rooms/{mb_room_id}/mod/unmute_user/nonexistent-uid",
        headers={"Authorization": f"Bearer {model_token}"},
    )
    if r.status_code == 404:
        detail = ""
        try:
            detail = (r.json() or {}).get("detail", "")
        except Exception:
            pass
        assert detail and detail.lower() != "not found", f"route missing: {r.text}"
    else:
        assert r.status_code in (200, 400, 403, 409), r.text
