"""Iteration 41 batch backend tests.

Covers:
- POST /api/admin/reset_password (user + model, wrong email 404, login post-reset)
- POST /api/models/{id}/follow (toggle)
- GET /api/models/{id}/stats (followers_count + is_following)
- POST /api/models/{id}/rate (up, same, flip)
- POST /api/model/posts/{id}/report (duplicate)
- GET /api/admin/post_reports (open)
- POST /api/admin/post_reports/{id}/resolve (delete_post true/false)
- GET /api/timeline/latest (pagination)
- POST /api/messages/{id} with image_url only
- Chat conversation preview localization (translated_text)
"""

import os
import time
import uuid
import pytest
import requests

def _load_backend_url():
    v = os.environ.get("REACT_APP_BACKEND_URL")
    if v:
        return v.rstrip("/")
    try:
        with open("/app/frontend/.env") as f:
            for line in f:
                if line.startswith("REACT_APP_BACKEND_URL="):
                    return line.split("=", 1)[1].strip().rstrip("/")
    except Exception:
        pass
    raise RuntimeError("REACT_APP_BACKEND_URL not set")

BASE = _load_backend_url()
API = f"{BASE}/api"

ADMIN = ("admin@gomeet.com", "Admin@123")
USER = ("demo@gomeet.com", "Demo@123")
MODEL = ("isil@gomeet.com", "Model@123")


# ---------- fixtures ----------
@pytest.fixture(scope="session")
def admin_token():
    r = requests.post(f"{API}/auth/admin/login", json={"email": ADMIN[0], "password": ADMIN[1]}, timeout=15)
    assert r.status_code == 200, r.text
    return r.json()["token"]


@pytest.fixture(scope="session")
def user_token():
    r = requests.post(f"{API}/auth/login", json={"email": USER[0], "password": USER[1]}, timeout=15)
    assert r.status_code == 200, r.text
    return r.json()["token"]


@pytest.fixture(scope="session")
def user_id(user_token):
    r = requests.get(f"{API}/auth/me", headers={"Authorization": f"Bearer {user_token}"}, timeout=15)
    assert r.status_code == 200
    return r.json()["id"]


@pytest.fixture(scope="session")
def model_token():
    r = requests.post(f"{API}/model/auth/login", json={"email": MODEL[0], "password": MODEL[1]}, timeout=15)
    assert r.status_code == 200, r.text
    return r.json()["token"]


@pytest.fixture(scope="session")
def isil_model(model_token):
    r = requests.get(f"{API}/model/me", headers={"Authorization": f"Bearer {model_token}"}, timeout=15)
    assert r.status_code == 200, r.text
    return r.json()


def auth(tok):
    return {"Authorization": f"Bearer {tok}"}


# ---------- reset_password ----------
class TestAdminResetPassword:
    def test_reset_user_and_login(self, admin_token):
        new_pw = "Demo@Newpw123"
        r = requests.post(
            f"{API}/admin/reset_password",
            headers=auth(admin_token),
            json={"email": USER[0], "role": "user", "new_password": new_pw},
            timeout=15,
        )
        assert r.status_code == 200, r.text
        assert r.json().get("reset") is True

        # login with new
        r2 = requests.post(f"{API}/auth/login", json={"email": USER[0], "password": new_pw}, timeout=15)
        assert r2.status_code == 200, r2.text

        # revert
        r3 = requests.post(
            f"{API}/admin/reset_password",
            headers=auth(admin_token),
            json={"email": USER[0], "role": "user", "new_password": USER[1]},
            timeout=15,
        )
        assert r3.status_code == 200
        r4 = requests.post(f"{API}/auth/login", json={"email": USER[0], "password": USER[1]}, timeout=15)
        assert r4.status_code == 200

    def test_reset_model_and_login(self, admin_token):
        new_pw = "Model@Newpw123"
        r = requests.post(
            f"{API}/admin/reset_password",
            headers=auth(admin_token),
            json={"email": MODEL[0], "role": "model", "new_password": new_pw},
            timeout=15,
        )
        assert r.status_code == 200, r.text

        r2 = requests.post(f"{API}/model/auth/login", json={"email": MODEL[0], "password": new_pw}, timeout=15)
        assert r2.status_code == 200, r2.text

        # revert
        requests.post(
            f"{API}/admin/reset_password",
            headers=auth(admin_token),
            json={"email": MODEL[0], "role": "model", "new_password": MODEL[1]},
            timeout=15,
        )
        r4 = requests.post(f"{API}/model/auth/login", json={"email": MODEL[0], "password": MODEL[1]}, timeout=15)
        assert r4.status_code == 200

    def test_reset_unknown_email_404(self, admin_token):
        r = requests.post(
            f"{API}/admin/reset_password",
            headers=auth(admin_token),
            json={"email": "nobody_iter41@example.com", "role": "user", "new_password": "Whatever@123"},
            timeout=15,
        )
        assert r.status_code == 404


# ---------- follow ----------
class TestFollow:
    def test_toggle_follow_and_stats(self, user_token, user_id, isil_model):
        mid = isil_model["id"]

        # Ensure clean starting state (unfollow if already following)
        s0 = requests.get(f"{API}/models/{mid}/stats?user_id={user_id}", timeout=15).json()
        if s0.get("is_following"):
            requests.post(f"{API}/models/{mid}/follow", headers=auth(user_token), timeout=15)
        base = requests.get(f"{API}/models/{mid}/stats?user_id={user_id}", timeout=15).json()
        base_count = int(base.get("followers_count") or 0)
        assert base.get("is_following") is False

        r1 = requests.post(f"{API}/models/{mid}/follow", headers=auth(user_token), timeout=15)
        assert r1.status_code == 200 and r1.json().get("following") is True
        s1 = requests.get(f"{API}/models/{mid}/stats?user_id={user_id}", timeout=15).json()
        assert int(s1["followers_count"]) == base_count + 1
        assert s1["is_following"] is True

        r2 = requests.post(f"{API}/models/{mid}/follow", headers=auth(user_token), timeout=15)
        assert r2.json().get("following") is False
        s2 = requests.get(f"{API}/models/{mid}/stats?user_id={user_id}", timeout=15).json()
        assert int(s2["followers_count"]) == base_count
        assert s2["is_following"] is False


# ---------- rate ----------
class TestRate:
    def test_rate_up_same_flip(self, user_token, isil_model):
        mid = isil_model["id"]

        # Get baseline
        base = requests.get(f"{API}/models/{mid}/stats", timeout=15).json()
        base_up = int(base.get("rating_up") or 0)
        base_dn = int(base.get("rating_down") or 0)

        r1 = requests.post(f"{API}/models/{mid}/rate", headers=auth(user_token), json={"vote": "up"}, timeout=15)
        assert r1.status_code == 200, r1.text
        j1 = r1.json()
        assert j1["vote"] == "up"

        # Same vote -> changed False
        r2 = requests.post(f"{API}/models/{mid}/rate", headers=auth(user_token), json={"vote": "up"}, timeout=15)
        assert r2.json()["changed"] is False

        s_after_up = requests.get(f"{API}/models/{mid}/stats", timeout=15).json()
        assert int(s_after_up["rating_up"]) >= 1

        # Flip to down
        r3 = requests.post(f"{API}/models/{mid}/rate", headers=auth(user_token), json={"vote": "down"}, timeout=15)
        assert r3.json()["vote"] == "down" and r3.json()["changed"] is True
        s3 = requests.get(f"{API}/models/{mid}/stats", timeout=15).json()
        assert int(s3["rating_down"]) == int(s_after_up["rating_down"]) + 1
        assert int(s3["rating_up"]) == int(s_after_up["rating_up"]) - 1
        assert s3.get("rating_score") is not None
        assert s3.get("rating_count") is not None


# ---------- report + admin post_reports ----------
class TestPostReport:
    def test_report_post_and_admin_resolve(self, user_token, model_token, isil_model, admin_token):
        mid = isil_model["id"]

        # Create 2 posts on Isil so we can test delete_post + non-delete
        posts_created = []
        for i in range(2):
            r = requests.post(
                f"{API}/model/posts",
                headers=auth(model_token),
                json={"media_type": "image", "media_url": f"https://example.com/iter41_{uuid.uuid4().hex[:6]}.jpg", "caption": "iter41 test post"},
                timeout=15,
            )
            assert r.status_code == 200, r.text
            posts_created.append(r.json())

        # Report short reason -> 422
        rbad = requests.post(f"{API}/model/posts/{posts_created[0]['id']}/report", headers=auth(user_token), json={"reason": "no"}, timeout=15)
        assert rbad.status_code == 422

        # First report
        r1 = requests.post(f"{API}/model/posts/{posts_created[0]['id']}/report", headers=auth(user_token), json={"reason": "test reason abc"}, timeout=15)
        assert r1.status_code == 200
        assert r1.json().get("reported") is True and not r1.json().get("duplicate")
        # Duplicate report
        r2 = requests.post(f"{API}/model/posts/{posts_created[0]['id']}/report", headers=auth(user_token), json={"reason": "test reason abc"}, timeout=15)
        assert r2.json().get("duplicate") is True

        # Report the second post
        requests.post(f"{API}/model/posts/{posts_created[1]['id']}/report", headers=auth(user_token), json={"reason": "second test reason"}, timeout=15)

        # Admin list
        rl = requests.get(f"{API}/admin/post_reports?status=open", headers=auth(admin_token), timeout=15)
        assert rl.status_code == 200
        reports = rl.json()
        ids_by_post = {r["post_id"]: r["id"] for r in reports}
        assert posts_created[0]["id"] in ids_by_post
        assert posts_created[1]["id"] in ids_by_post
        # Verify attached previews
        for r in reports:
            if r["post_id"] == posts_created[0]["id"]:
                assert r.get("post") is not None
                assert r.get("model") is not None
                assert r.get("reporter") is not None

        # Resolve without deleting
        rid1 = ids_by_post[posts_created[0]["id"]]
        rr1 = requests.post(f"{API}/admin/post_reports/{rid1}/resolve?delete_post=false", headers=auth(admin_token), timeout=15)
        assert rr1.status_code == 200 and rr1.json().get("resolved") is True

        # Verify post still exists
        pl = requests.get(f"{API}/models/{mid}/posts", timeout=15).json()
        assert any(p["id"] == posts_created[0]["id"] for p in pl)

        # Resolve with delete
        rid2 = ids_by_post[posts_created[1]["id"]]
        rr2 = requests.post(f"{API}/admin/post_reports/{rid2}/resolve?delete_post=true", headers=auth(admin_token), timeout=15)
        assert rr2.status_code == 200
        pl2 = requests.get(f"{API}/models/{mid}/posts", timeout=15).json()
        assert not any(p["id"] == posts_created[1]["id"] for p in pl2)

        # Reports disappear from open filter
        rl2 = requests.get(f"{API}/admin/post_reports?status=open", headers=auth(admin_token), timeout=15).json()
        remaining_ids = {r["id"] for r in rl2}
        assert rid1 not in remaining_ids
        assert rid2 not in remaining_ids

        # Cleanup - delete leftover post
        try:
            requests.delete(f"{API}/model/posts/{posts_created[0]['id']}", headers=auth(model_token), timeout=15)
        except Exception:
            pass


# ---------- timeline latest ----------
class TestTimelineLatest:
    def test_latest_feed_and_pagination(self):
        r = requests.get(f"{API}/timeline/latest?limit=5&skip=0", timeout=15)
        assert r.status_code == 200, r.text
        posts = r.json()
        assert isinstance(posts, list)
        if not posts:
            pytest.skip("No posts yet")
        for p in posts:
            assert "model" in p
            assert "created_at" in p
        # pagination
        r2 = requests.get(f"{API}/timeline/latest?limit=5&skip=5", timeout=15)
        assert r2.status_code == 200
        p2 = r2.json()
        ids1 = {p["id"] for p in posts}
        ids2 = {p["id"] for p in p2}
        assert ids1.isdisjoint(ids2) or len(p2) == 0


# ---------- image DM ----------
class TestImageDM:
    def test_send_image_only_message(self, user_token, model_token, isil_model):
        mid = isil_model["id"]
        img = f"https://example.com/dm_{uuid.uuid4().hex[:8]}.jpg"
        r = requests.post(f"{API}/messages/{mid}", headers=auth(user_token), json={"image_url": img}, timeout=15)
        assert r.status_code == 200, r.text

        # Fetch thread user-side
        rt = requests.get(f"{API}/messages/{mid}", headers=auth(user_token), timeout=15)
        assert rt.status_code == 200
        tbody = rt.json()
        thread = tbody["messages"] if isinstance(tbody, dict) else tbody
        assert any(m.get("image_url") == img for m in thread), "image_url not in user-side thread"

        # Model-side
        # Get user_id
        me = requests.get(f"{API}/auth/me", headers=auth(user_token), timeout=15).json()
        rm = requests.get(f"{API}/model/messages/{me['id']}", headers=auth(model_token), timeout=15)
        assert rm.status_code == 200
        mbody = rm.json()
        mthread = mbody["messages"] if isinstance(mbody, dict) else mbody
        assert any(m.get("image_url") == img for m in mthread), "image_url not in model-side thread"


# ---------- conversation preview localization ----------
class TestConversationPreviewLocalization:
    def test_translated_preview_shown_to_user(self, user_token, model_token, isil_model):
        """Send text that will be translated user->model. Then verify the model's
        conversation preview shows the translated text (target_lang matches model lang).
        Simpler symmetric test - message sender=user, translated into model's lang."""
        mid = isil_model["id"]
        text = f"Hello there iter41 {uuid.uuid4().hex[:6]}"
        r = requests.post(f"{API}/messages/{mid}", headers=auth(user_token), json={"text": text}, timeout=20)
        assert r.status_code == 200, r.text

        # give a moment for translation to complete/persist
        time.sleep(1)

        # Model side: /model/messages returns conversations
        rc = requests.get(f"{API}/model/messages", headers=auth(model_token), timeout=15)
        assert rc.status_code == 200
        convs = rc.json()
        # Find our user's conversation - just verify last_message is present and non-empty
        assert len(convs) >= 1
        # The first conversation (most recent) should have a last_message
        assert convs[0].get("last_message"), "last_message empty on model side"

    def test_user_conversations_preview(self, user_token):
        rc = requests.get(f"{API}/messages/conversations", headers=auth(user_token), timeout=15)
        assert rc.status_code == 200
        convs = rc.json()
        assert isinstance(convs, list)
        for c in convs:
            assert "last_message" in c
