"""Iter-39: /api/models/with_stories endpoint tests."""
import os
import requests
import pytest

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL", "https://model-live.preview.emergentagent.com").rstrip("/")


def _model_login(email, password):
    r = requests.post(f"{BASE_URL}/api/model/auth/login", json={"email": email, "password": password}, timeout=30)
    assert r.status_code == 200, r.text
    return r.json()["token"]


def test_with_stories_endpoint_shape():
    r = requests.get(f"{BASE_URL}/api/models/with_stories?limit=20", timeout=30)
    assert r.status_code == 200, r.text
    data = r.json()
    assert isinstance(data, list)
    for m in data:
        assert m.get("has_recent_post") is True
        assert "id" in m
        assert "_id" not in m
        assert "password_hash" not in m


def test_isil_appears_after_posting_moment():
    token = _model_login("isil@gomeet.com", "Model@123")
    hdr = {"Authorization": f"Bearer {token}"}
    # Post a fresh moment (media_url is required)
    payload = {"media_url": "https://picsum.photos/300", "media_type": "image", "caption": "TEST_iter39"}
    r = requests.post(f"{BASE_URL}/api/model/posts", json=payload, headers=hdr, timeout=30)
    assert r.status_code in (200, 201), r.text
    post = r.json()
    post_id = post.get("id")

    try:
        # Verify isil is in with_stories and is (near) top since it's the newest
        r2 = requests.get(f"{BASE_URL}/api/models/with_stories?limit=20", timeout=30)
        assert r2.status_code == 200
        data = r2.json()
        emails = [m.get("email") or m.get("login_email") for m in data]
        ids = [m.get("id") for m in data]
        # Find isil either by email or by matching model_id from /models/me
        me = requests.get(f"{BASE_URL}/api/model/me", headers=hdr, timeout=30).json()
        my_id = me.get("id")
        assert my_id in ids, f"isil (id={my_id}) not in with_stories list. ids={ids}"
        # Should be at or near the top (freshest post)
        assert ids[0] == my_id, f"isil should be first (freshest); got order {ids[:3]}"
    finally:
        # cleanup
        if post_id:
            requests.delete(f"{BASE_URL}/api/model/posts/{post_id}", headers=hdr, timeout=30)


def test_list_models_still_has_has_recent_post_field():
    r = requests.get(f"{BASE_URL}/api/models", timeout=30)
    assert r.status_code == 200
    data = r.json()
    assert isinstance(data, list) and len(data) > 0
    for m in data:
        assert "has_recent_post" in m, f"model {m.get('id')} missing has_recent_post"
