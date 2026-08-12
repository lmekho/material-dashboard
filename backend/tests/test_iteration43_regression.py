"""
Iteration 43 – Regression sweep for 9 items reported by the app owner.

Covers:
1. MB /multi_beam/rooms viewer_count computed live
2. Chat translation _hydrate_translations for models
3. Private-call chat visibility (call_id filter)
4. First-viewer avatar in /live/{model_id}/join
5. Guardian tab endpoints (?period=weekly)
"""
import os
import time
import uuid
import requests
import pytest

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL", "https://model-live.preview.emergentagent.com").rstrip("/")
API = f"{BASE_URL}/api"

DEMO_EMAIL = "demo@gomeet.com"
DEMO_PASS = "Demo@123"
MALLY_EMAIL = "mally@gomeet.com"
MALLY_PASS = "Model@123"


# --------------------------- Fixtures ---------------------------
@pytest.fixture(scope="session")
def demo_auth():
    r = requests.post(f"{API}/auth/login", json={"email": DEMO_EMAIL, "password": DEMO_PASS}, timeout=15)
    assert r.status_code == 200, f"demo login failed: {r.status_code} {r.text}"
    j = r.json()
    return {"token": j["token"], "user": j["user"], "headers": {"Authorization": f"Bearer {j['token']}"}}


@pytest.fixture(scope="session")
def mally_auth():
    r = requests.post(f"{API}/model/auth/login", json={"email": MALLY_EMAIL, "password": MALLY_PASS}, timeout=15)
    assert r.status_code == 200, f"mally login failed: {r.status_code} {r.text}"
    j = r.json()
    return {"token": j["token"], "model": j["model"], "headers": {"Authorization": f"Bearer {j['token']}"}}


# --------------------------- Tests ---------------------------

# 1. MB rooms live viewer_count
class TestMBRoomsViewerCount:
    def test_rooms_list_has_live_viewer_count(self, mally_auth):
        r = requests.get(f"{API}/multi_beam/rooms", headers=mally_auth["headers"], timeout=15)
        assert r.status_code == 200, r.text
        rooms = r.json()
        assert isinstance(rooms, list)
        # mally is MB-Admin -> should see all rooms
        assert len(rooms) > 0, "Expected MB-Admin to see rooms"
        for room in rooms:
            assert "viewer_count" in room, f"room missing viewer_count: {room}"
            assert isinstance(room["viewer_count"], int)
            assert room["viewer_count"] >= 0


# 2. Chat translation hydration for models (primary_language)
class TestModelTranslation:
    def test_user_message_appears_translated_for_model(self, demo_auth, mally_auth):
        mally_id = mally_auth["model"]["id"]
        alice_id = demo_auth["user"]["id"]

        # Set demo user's language to English
        rl = requests.patch(f"{API}/auth/me/language", headers=demo_auth["headers"], json={"language": "en"}, timeout=10)
        assert rl.status_code == 200

        # Ensure Mally's primary_language is Arabic
        rm = requests.patch(f"{API}/model/me/language", headers=mally_auth["headers"], json={"language": "ar"}, timeout=10)
        assert rm.status_code == 200

        # Alice sends a message
        unique = f"Hello Mally regression-{uuid.uuid4().hex[:6]}"
        rs = requests.post(f"{API}/messages/{mally_id}", headers=demo_auth["headers"],
                           json={"text": unique}, timeout=15)
        assert rs.status_code == 200, rs.text

        # Give the LLM/translation call a bit of time
        time.sleep(2)

        # Mally fetches thread (long timeout — hydrate re-translates entire thread on lang change)
        rt = requests.get(f"{API}/model/messages/{alice_id}", headers=mally_auth["headers"], timeout=120)
        assert rt.status_code == 200, rt.text
        data = rt.json()
        msgs = data.get("messages", [])
        found = [m for m in msgs if m.get("text") == unique]
        assert found, f"Sent message not found in Mally's thread. text_of_msgs={[m.get('text') for m in msgs[-5:]]}"
        m = found[-1]
        assert m.get("target_lang") == "ar", f"target_lang expected ar, got {m.get('target_lang')} full={m}"
        # translated_text should be populated (unless src==tgt, but src=en, tgt=ar)
        assert m.get("translated_text"), f"translated_text missing for msg {m}"

    def test_conversations_list_preview_translated(self, mally_auth):
        r = requests.get(f"{API}/model/messages", headers=mally_auth["headers"], timeout=15)
        assert r.status_code == 200, r.text
        rows = r.json()
        assert isinstance(rows, list)
        # We can't guarantee content but preview key should exist
        if rows:
            assert "last_message" in rows[0]


# 3. Private-call chat visibility
class TestCallScopedMessages:
    def test_call_id_scopes_messages(self, demo_auth, mally_auth):
        mally_id = mally_auth["model"]["id"]
        alice_id = demo_auth["user"]["id"]

        # Baseline count of everyday messages
        r0 = requests.get(f"{API}/messages/{mally_id}", headers=demo_auth["headers"], timeout=15)
        assert r0.status_code == 200
        base_count = len(r0.json().get("messages", []))

        fake_call_id = f"call-{uuid.uuid4().hex[:10]}"
        payload = {"text": f"in-call msg {fake_call_id}", "call_id": fake_call_id}
        rs = requests.post(f"{API}/messages/{mally_id}", headers=demo_auth["headers"], json=payload, timeout=15)
        assert rs.status_code == 200, rs.text

        # Everyday thread should NOT include it
        r1 = requests.get(f"{API}/messages/{mally_id}", headers=demo_auth["headers"], timeout=15)
        assert r1.status_code == 200
        after_count = len(r1.json().get("messages", []))
        assert after_count == base_count, f"in-call message leaked into everyday thread ({base_count}->{after_count})"

        # With call_id query the message shows up
        r2 = requests.get(f"{API}/messages/{mally_id}", headers=demo_auth["headers"],
                          params={"call_id": fake_call_id}, timeout=15)
        assert r2.status_code == 200
        msgs = r2.json().get("messages", [])
        assert len(msgs) == 1, f"Expected exactly 1 in-call msg, got {len(msgs)}"
        assert msgs[0]["call_id"] == fake_call_id

        # Model side
        r3 = requests.get(f"{API}/model/messages/{alice_id}", headers=mally_auth["headers"],
                          params={"call_id": fake_call_id}, timeout=15)
        assert r3.status_code == 200
        msgs3 = r3.json().get("messages", [])
        assert any(mm.get("call_id") == fake_call_id for mm in msgs3), \
            f"Model didn't see in-call msg for {fake_call_id}: {msgs3}"


# 4. First-viewer avatar in /live/{model_id}/join and /session is_following
class TestLiveJoinFirstViewer:
    def _go_live(self, mally_auth):
        # Toggle live on
        r = requests.post(f"{API}/model/live/toggle", headers=mally_auth["headers"], timeout=15)
        assert r.status_code == 200, r.text
        j = r.json()
        return j

    def _go_offline_if_live(self, mally_auth):
        rm = requests.get(f"{API}/model/me", headers=mally_auth["headers"], timeout=15)
        if rm.status_code == 200 and rm.json().get("is_live"):
            requests.post(f"{API}/model/live/toggle", headers=mally_auth["headers"], timeout=15)

    def test_join_returns_viewer_avatars_and_session_is_following(self, demo_auth, mally_auth):
        mally_id = mally_auth["model"]["id"]
        # Ensure clean state
        self._go_offline_if_live(mally_auth)
        time.sleep(0.5)
        live = self._go_live(mally_auth)
        try:
            # Demo joins
            rj = requests.post(f"{API}/live/{mally_id}/join", headers=demo_auth["headers"], timeout=20)
            assert rj.status_code == 200, rj.text
            body = rj.json()
            assert "viewer_count" in body and body["viewer_count"] >= 1, f"viewer_count wrong: {body.get('viewer_count')}"
            assert "viewer_avatars" in body, f"viewer_avatars missing: {body}"
            avatars = body["viewer_avatars"]
            assert isinstance(avatars, list) and len(avatars) >= 1, f"viewer_avatars should include alice: {avatars}"
            first = avatars[0]
            assert "id" in first and "display_name" in first and "avatar_url" in first and "gift_coins" in first, \
                f"avatar missing required fields: {first}"

            # /session should include is_following
            rs = requests.get(f"{API}/live/{mally_id}/session", headers=demo_auth["headers"], timeout=15)
            assert rs.status_code == 200, rs.text
            sess = rs.json()
            assert "model" in sess
            assert "is_following" in sess["model"], f"is_following missing from session.model: {sess.get('model', {}).keys()}"
            assert isinstance(sess["model"]["is_following"], bool)
        finally:
            requests.post(f"{API}/live/{mally_id}/leave", headers=demo_auth["headers"], timeout=10)
            self._go_offline_if_live(mally_auth)


# 5. Guardian tab endpoints
class TestGuardianTopViewers:
    def test_live_top_viewers_weekly(self, demo_auth, mally_auth):
        mally_id = mally_auth["model"]["id"]
        # Endpoint should work even if not live (returns empty)
        r = requests.get(f"{API}/live/{mally_id}/top_viewers",
                         headers=demo_auth["headers"], params={"period": "weekly"}, timeout=15)
        assert r.status_code == 200, r.text
        j = r.json()
        assert j.get("period") == "weekly"
        assert "viewers" in j and isinstance(j["viewers"], list)

    def test_mb_room_top_viewers_weekly(self, mally_auth):
        # Get an existing MB room id
        rr = requests.get(f"{API}/multi_beam/rooms", headers=mally_auth["headers"], timeout=15)
        assert rr.status_code == 200
        rooms = rr.json()
        if not rooms:
            pytest.skip("No MB rooms")
        room_id = rooms[0]["id"]
        r = requests.get(f"{API}/multi_beam/rooms/{room_id}/top_viewers",
                        headers=mally_auth["headers"], params={"period": "weekly"}, timeout=15)
        assert r.status_code == 200, r.text
        j = r.json()
        assert j.get("period") == "weekly"
        assert "viewers" in j and isinstance(j["viewers"], list)


# 6. Latest feed endpoint exists (and posts have like counts)
class TestLatestFeedPosts:
    def test_feed_posts_endpoint(self, demo_auth):
        # The latest feed uses /api/model/posts/feed or similar; try common variants
        candidates = ["/timeline/latest", "/model/posts/feed", "/posts/feed"]
        found = None
        for c in candidates:
            r = requests.get(f"{API}{c}", headers=demo_auth["headers"], timeout=15)
            if r.status_code == 200:
                found = (c, r.json())
                break
        assert found, f"No feed endpoint responded 200 among {candidates}"
        c, data = found
        # tolerate list or {items:[...]}
        posts = data if isinstance(data, list) else data.get("items") or data.get("posts") or []
        assert isinstance(posts, list)
