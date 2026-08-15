# GoMeet - Video Call Coin App - Product Requirements

## Original Problem Statement
Build a video-call marketplace where **users** can (a) buy coin bundles, (b) video-call **models** at 120 coins/min, (c) gift coins in chat/on call, (d) watch **live broadcasts**, (e) take a live model **private**, and (f) sign in as user (Google/email) or **model** or **admin**. Includes chat/messaging, model profile browsing wall, "First Impressions" speed match. Model onboarding/KYC, Agora WebRTC video, Stripe Payments, WebSockets for notifications/chat.

## Personas
- **User (male)** — buys coins, calls models, gifts, watches lives
- **Model (female)** — KYC, goes live/online, receives calls & tips, earns 50%
- **Admin** — approves KYC, manages users/models, chargebacks, IP blacklist, tickets

## Feb-2026 iteration 56 (Native Google Sign-In / GIS — no Emergent branding) — DONE (Feb 14 2026)
- **User feedback**: The Emergent Auth consent screen showed the Emergent logo. Switched to **native Google Identity Services** so the consent screen is 100% Google-branded.
- **`@react-oauth/google` v0.13.5** added to package.json. `<GoogleOAuthProvider clientId={...}>` wraps the whole app in `App.js`.
- **Login.jsx** — replaced the custom "Sign in with Google" button with `<GoogleLogin theme="filled_black" text="signin_with" shape="pill" size="large" width="320">`. `handleGoogle` now receives the GIS `credentialResponse` (contains `credential` = id_token JWT) and POSTs `{id_token}` to existing `/api/auth/google`.
- **Backend already had id_token verification** (server.py L996-1003) — it now verifies via `google.oauth2.id_token.verify_oauth2_token()` since `GOOGLE_CLIENT_ID` env is populated.
- **Client ID configured**: `GOOGLE_CLIENT_ID` in backend/.env + `REACT_APP_GOOGLE_CLIENT_ID` in frontend/.env (both = `992136814249-jek6te6mnuv4vu86uifmm7tl61mlf05d.apps.googleusercontent.com`).
- **Google Cloud Console setup required** (user completed): OAuth Client ID Web app with Authorized JavaScript Origins = preview URL + `https://live-model-connect.emergent.host`.
- Emergent Auth code path (AuthCallback + /api/auth/emergent/session) kept in place but no longer wired to the button — harmless dead code.
- Verified: GSI iframe renders with `client_id=992...`, backend picks up env, frontend build compiles clean.


## Feb-2026 iteration 55 (Real Gmail sign-in via Emergent-managed Google Auth) — DONE (Feb 14 2026)
- **Removed mocked Google button** — Login.jsx `handleGoogle` no longer fabricates a `${nick}.${seed}@gmail.com` email. It now redirects to `https://auth.emergentagent.com/?redirect=<origin>/app/auth/callback` (dynamic origin — no hardcoded URLs).
- **New AuthCallback.jsx** — mounted at `/app/auth/callback`. Reads `session_id` from `useLocation().hash`, POSTs to `/api/auth/emergent/session`, stores our JWT via existing `setSession`, navigates to `/app/discover`. `useRef` StrictMode guard prevents double-consumption.
- **New backend endpoint** `POST /api/auth/emergent/session` — server-side call to `https://demobackend.emergentagent.com/auth/v1/env/oauth/session-data` with `X-Session-ID`, upserts users by email (links returning email/password users so they don't get a duplicate row), refreshes IP + country + avatar, returns `{token, user}` matching the existing auth pipeline.
- **Auth playbook saved** — `/app/auth_testing.md` per Emergent Auth integration playbook.
- **Verified** — `POST /api/auth/emergent/session` returns 422 on missing body, 401 with friendly message on invalid session id. Frontend build compiles clean.


## Feb-2026 iteration 54 (Msg 1085 8-bug batch: gift picker · admin reset · unread badge · mid-call recharge · purchase history) — DONE (Feb 14 2026)
- **Admin reset-password black screen** — new `/api/admin/models/list` admin-only endpoint returns `login_email`; AdminPanel L87+L154 switched to it. Iter-46 security patch had stripped `login_email` from public `/api/models` which starved the reset UI.
- **MB entry animation slowed further** — EntryBeamBanner spring `26/18/1.3`; auto-hide bumped to **6000ms** across LiveRoom + BroadcastRoom + MultiBeamRoom + ModelMultiBeam; flyIn tile animation to **2.2s**.
- **Send Gift picker for multi-model MB** — new `mb-gift-picker` bottom sheet lists every seated host/model; auto-selects if only one is up; toast if nobody on stage.
- **Model-side Manage-viewers frame** — `/api/live/{model_id}/viewers` now hydrates `frame_key`; BroadcastRoom drawer wraps rows in `.avatar-frame frame-<key>` when present.
- **MB Admin can mute model + model-avatar shows** — `_mb_viewer_bubbles` + `mb_top_viewers` fall back to the models table when a viewer_id doesn't exist in users. Model viewers now render with their real photo_url + kind='model' + on_stage=false.
- **Chat unread badge clears instantly** — `Chat.jsx` fires `gm:thread-read` custom event; `Messages.jsx` listens and zeros the local unread badge. Model side mirrors it with `gm:model-thread-read` → `ModelDashboard.refreshUnread()`.
- **Recharge no longer kicks user out of a call** — `CallRoom.jsx` billing tick pauses while `showTopUp === true`; `wallet_topup` WS event triggers `refreshWallet()` + a "call continues" toast so the next tick sees the fresh balance.
- **Purchase history** — new `/api/wallet/purchases` endpoint + `/app/purchases` page linked from Me → Purchase history (Receipt icon).
- **Verified** — `/app/test_reports/iteration_49.json` → backend 10/10 PASS (1 skipped due to unrelated endpoint alias), frontend spot-checks PASS. Build compiles clean.


## Feb-2026 iteration 53 (Msg 1063 8-bug batch: MB Admin busy + ban-kicks-model + WS-driven unmute) — DONE (Feb 14 2026)
- **MB Admin is now "busy" like she's live** — claiming an admin seat sets `models.is_busy=True` + broadcasts `busy_state`, so `POST /api/calls/start` returns HTTP 409 "in another call" while she is managing a room. Leaving the seat (voluntarily or via `mod/end_stream`) clears it.
- **MB Admin can ban a seated MODEL — she is kicked off stage** — `mb_mod_ban_user` now deletes any occupant slot(s) for the target and fires `mb_slot_released` per slot; sends `mb_banned` on both user AND model channels. ModelMultiBeam listens for `mb_banned` and navigates back to dashboard with a toast.
- **MB Admin mute + unmute now round-trips via WS** — `mb_mod_mute_user` fires `mb_muted` on both channels; `mb_mod_unmute_user` fires `mb_unmuted` on both channels. Viewer + seated-model UIs both clear the "You are muted" banner without a refresh.
- **Live "You are muted" banner now disappears on unmute** — `/api/model/live/unmute_user/{uid}` fires `live_unmuted` WS; LiveRoom listens and clears the muted overlay + toasts "You've been unmuted".
- **Chat header arrow both sides → chat tab** — `Chat.jsx` header now `nav('/app/messages',{replace:true})`; ModelMessagesTab's inner `model-thread-back` already returned to conv list.
- **Model-side hardware back inside a chat thread → chat tab** — `openThread` now `history.pushState({modelThread:userId})` and a `popstate` listener calls `setActive(null)` so Android back closes the thread instead of the whole dashboard.
- **Top-right viewer bubble frames render properly** — LiveRoom + MultiBeamRoom + ModelMultiBeam viewer bubbles now use a `<span className='avatar-frame frame-<key>'>` wrapper WITHOUT the outer `overflow-hidden`, so the frame's `::before` decoration (crown/glow) isn't clipped by the tiny 32px circle.
- **Chat scroll-to-latest hardened** — added bottom sentinel `<div ref={endRef} data-testid='chat-bottom-sentinel'>`; `scrollToBottom` uses `endRef.scrollIntoView` with 250ms + 700ms follow-up passes to catch late image reflows from LockedMedia/Image bubbles.
- **Verified** — `/app/test_reports/iteration_48.json`: backend 6/6 PASS (test_iteration48_batch.py), frontend spot checks 3/3 PASS (chat-back nav, hardware history.back, sentinel scroll). Prod build compiles clean.


## Feb-2026 iteration 52 (10-bug batch: chat nav + MB moderation + entry animation + gift wiring) — DONE (Feb 14 2026)
- **Chat back navigation**: Chat header arrow (data-testid=chat-back) now `nav('/app/discover',{replace:true})` (home tab); hardware back on `/app/chat/*` routes to `/app/messages` (chat list) via `useBackGuard`.
- **BroadcastRoom nav-stack fix**: `endBroadcast` and unauthorized fallback now `nav('/model/dashboard',{replace:true})` so pressing back from a subsequent chat doesn't reopen the closed live room.
- **MB Admin can now see seated models in viewer ranking + moderate**: `/api/multi_beam/rooms/{room_id}/top_viewers` includes seated non-admin models with `kind='model' + on_stage=True` so the MB admin's TopViewersDrawer surfaces them.
- **Send Gift from MB Viewer Ranking wired**: `MultiBeamRoom.onSendGift` auto-selects first seated model (host → then first model slot → then admin slot) so the gift picker opens with a valid recipient. Falls back to a friendly toast when nobody is on stage.
- **Entry animation slowed**: `EntryBeamBanner` spring softened to `stiffness:35, damping:16`; MB `flyIn` duration bumped `0.85s→1.4s`; entry beam auto-hide bumped `2600ms→4200ms` across all 4 rooms (LiveRoom, BroadcastRoom, MultiBeamRoom, ModelMultiBeam).
- **Avatar frames in Viewer Ranking rows**: `TopViewersDrawer` now wraps each row avatar in `avatar-frame frame-<key>` when the viewer has one; backend `/multi_beam/rooms/{id}/top_viewers` + `/live/{id}/top_viewers` hydrate `frame_key` per row.
- **On-stage badge**: Model rows in ranking show a pink `ON STAGE` pill.
- **Verified** — iteration_47.json → backend 4/4 PASS + frontend nav flows PASS. Build compiles cleanly.


## Feb-2026 iteration 51 (Private-call themed popup · avatar frames on bubbles · unmute · first-viewer MB avatar · chat scroll · security patch) — DONE (Feb 14 2026)
- **Themed "Take Private" confirmation** — New `PrivateCallConfirm.jsx` component replaces the generic ConfirmDialog for the Live-room Private CTA. Pink→purple gradient hero with model avatar, pulsing halo, floating hearts backdrop, itemized price rows (entry + per-min), total pill and gradient "Start private · N 🪙" button. Test IDs: `private-confirm-dialog` / `-per-min` / `-total` / `-cancel` / `-ok`.
- **Avatar frames render on top-bar bubbles** — LiveRoom, MultiBeamRoom, and ModelMultiBeam viewer bubbles now conditionally wrap in `avatar-frame frame-<key>` when the viewer has an equipped frame; falls back to the ranked-color ring when no frame is present.
- **BroadcastRoom "Manage viewers" gains Unmute** — New `unmuteViewer` handler POSTs to `/api/model/live/unmute_user/{uid}`; drawer now shows Mute + Unmute + Ban buttons per row (data-testids `mute-viewer-{id}`, `unmute-viewer-{id}`, `ban-viewer-{id}`).
- **First joining MB viewer avatar updates instantly** — Refactored `_mb_viewer_bubbles(room_id)` shared helper is reused by `mb_get_room`, `mb_heartbeat`, and `mb_leave_viewer` so every `mb_viewer_count` WS event now carries a fresh `viewer_avatars` payload. ModelMultiBeam + MultiBeamRoom merge it into `room` state so the model side updates on the FIRST user join.
- **Chat auto-scroll to bottom on thread open** — Both `Chat.jsx` (user) and `ModelMessagesTab.jsx` (model) now scroll via `requestAnimationFrame` (double-nested to guarantee post-commit) and a `useEffect` on `messages.length`. Covers first open, incoming WS, and optimistic-send cases.
- **Security patch (from iter-46 code-review finding)** — `GET /api/models/live/all`, `GET /api/models`, `GET /api/models/{id}`, `GET /api/live/sessions`, and `/models/super_new_stars` now project out `password_hash`, `login_email`, and `kyc_docs`. These sensitive fields were being returned to any authenticated user.


## Feb-2026 iteration 50 (Busy check · back-arrow logout · stage-request popup · case-insensitive email) — DONE (Feb 12 2026)
- **Model→user call blocked when busy**: `/api/model/calls/start_free` now short-circuits with HTTP 409 "{name} is busy on another call — please try again later." when the target user has an active call. Freshness filter (`last_billed_at` within 90 s) auto-recovers from network-dropped calls so nobody gets stuck busy forever.
- **Android back-arrow no longer signs out**: All post-login `nav(...)` calls in `Login.jsx`, `ModelLogin.jsx`, and admin flow now use `{ replace: true }`, so pressing the browser/system Back from the app root doesn't return to the login screen.
- **MB-Admin friendly stage-request popup**: New `StageRequestModal` component with the requesting model's avatar + name + green "Bring her up" / neutral "Decline" buttons, opens automatically on WS `mb_slot_request` events. `rejectReq` no longer uses `window.prompt`.
- **Case-insensitive email login**: user, model, and admin login endpoints all `.strip().lower()` the email before DB lookup so `Bebel@gomeet.com` matches the stored `bebel@gomeet.com`.

## Feb-2026 iteration 49 (10-item batch · unified MB grid, themed dialogs, follower live-alerts, TikTok gifts) — DONE (Feb 12 2026)
- **MB tile grid unified**: Host + Admin + 6 model slots all render as a single 3-column `aspect-square` grid — no more `h-24` host row. Applied to both `MultiBeamRoom.jsx` and `ModelMultiBeam.jsx`.
- **Every remaining `window.confirm` is now the themed `ConfirmDialog`**: Block model, Watch Live, Take Private (from MB), Unlock paid media, Claim Host, Step down Host. Danger/warning/primary tones with icon slots.
- **MB viewer bubble ranked**: `mb_get_room` now ranks the top 3 avatars by weekly gift spend to any seated model (falls back to recency). Attaches active `frame_key`. Removed `avatar-frame` class from tiny 32px LiveRoom bubbles so images perfectly fill the circle.
- **Follower live-alerts**: `model_toggle_live` now fans out both a `followed_model_live` WS event and a `send_push_to_user` push to every `db.follows` row. App-level React handler pops a tap-to-join toast with the model's avatar; on tab-hidden it also fires an OS notification.
- **Private-call pill pulse** on LiveRoom slowed from 1.8 s → 3.2 s for a calmer glow that isn't epilepsy-inducing.
- **Big-cat gift TikTok upgrade**: `gift-effect-bigcat` now includes a radial screen flash, camera-shake wrapper, dust puffs, paw-print streaks, and 22 floating pink butterflies/hearts drifting upward with per-particle glow — closely mimics TikTok's Lion effect.

## Feb-2026 iteration 48 (10-item regression sweep · translations · private-call chat · Guardian · themed dialogs) — DONE (Feb 12 2026)
**Data / functional fixes**
- **MB card viewer counter now updates** — `_mb_room_state` computes `viewer_count` from `mb_presence` rows (30-second cutoff) instead of a stale cached field. Both the room list and detail endpoints return the same real-time number.
- **Chat translation for models** — `model_messages` (conversations) and `model_get_thread` now use `model.primary_language` (with `_model_primary_lang` fallback) as the target, and `_hydrate_translations` re-translates any doc whose stored `target_lang` doesn't match the model's current language, then persists to `translations.<lang>`.
- **Private-call chat visibility** — both `GET /messages/{model_id}` and `GET /model/messages/{user_id}` now accept an optional `call_id` query param. When set, they return ONLY the in-call messages for that session; without it, they return the everyday DM thread (in-call rows filtered out via `is_call:{$ne:true}`). CallRoom + ModelCallRoom now pass `?call_id={call.id}` so messages sent during a private call stay visible for both parties.
- **First-viewer avatar** — `POST /live/{id}/join` returns a fresh `viewer_avatars` snapshot AFTER the DB insert. LiveRoom hydrates `viewerAvatars` from this response so the joining user sees themselves immediately without waiting for a second viewer's WS event.
- **Frame pull-through** — `_top_viewer_bubbles` includes each viewer's active `frame_key` (via `_get_active_cosmetics`). LiveRoom bubble applies `avatar-frame frame-<key>` classes so premium ring cosmetics render on the top-bar.
- **Guardian leaderboard** — `/live/{id}/top_viewers?period=weekly` and `/multi_beam/rooms/{id}/top_viewers?period=weekly` filter gifts to the current week (Monday 00:00 UTC reset). `TopViewersDrawer` now switches between "Top viewers" / "Guardian" tabs that refetch on state change.

**UI parity + polish**
- **`LatestFeed` reuses `PostCard`** — exported the component from `ModelTimeline`. Users get the same like heart, comment icon, and reaction emojis (🌹 ❤️ 🔥 💋 👑 😍) in the Latest tab that they see on model profiles.
- **`ConfirmDialog`** — new themed modal (`/components/ConfirmDialog.jsx`) with danger/warning/primary tones. Replaces every `window.confirm` in Model MB (kick/ban/end room/leave-as-admin) and Broadcast Room (ban viewer).
- **BroadcastRoom "Manage viewers"** redesigned as a white bottom-sheet matching `TopViewersDrawer` — pill title with Prohibit icon, per-row avatars, Mute + Ban buttons.
- **Model-side MB header** now mirrors the user TikTok pill (MB-Admin avatar + name + crown, stacked-avatar viewer bubble with rank rings, count pill, X close). `ViewerListDrawer` replaced with the shared `TopViewersDrawer`.

## Feb-2026 iteration 47 (MultiBeam admin identity + avatar semantics) — DONE (Feb 12 2026)
- **MultiBeam top-left pill** now shows the currently-seated **MB-Admin's profile picture + name** with a golden crown badge underneath ("MB-Admin"). When no admin has taken the throne, it falls back to a seeded avatar + the room name + a subtle "Multi-beam" label. Room ID seeds the placeholder so each room's fallback face is stable and distinct.
- **Investigation notes for Live-bubble avatars**: LiveRoom + MultiBeam use IDENTICAL rendering code. If a viewer's profile picture is missing or their upload URL 404s, both surfaces fall back to a Dicebear cartoon. In practice, models' photos usually resolve while some legacy demo users still carry a broken `/api/files/test-avatar.jpg` URL. Recommend users hit **Profile → Upload avatar** so their real face propagates to every ranking bubble everywhere.

## Feb-2026 iteration 46 (TikTok top-bar redesign · LiveRoom + MultiBeam) — DONE (Feb 12 2026)
- **LiveRoom top bar** now mirrors the user's reference screenshot:
  - Left: dark pill containing the model avatar + name + eye+viewer count, immediately followed by a white circular **+ follow button** (turns into a filled ✓ pill once following). `POST /models/{id}/follow` toggles state. Session response now surfaces `is_following`.
  - Right: 3 stacked-but-non-overlapping top-viewer avatars with rank-tinted rings (gold #1 · pink #2 · muted #3) + count pill + **X close** button.
  - Removed the old giant "LIVE" badge, back-arrow, and huge model-name label (both info now live in the left pill).
- **MultiBeam top bar** got the same treatment: left pill shows the room name + "Multi-beam" label; right cluster mirrors the LiveRoom rank-ring avatars + count + X. Broken duplicate `</header>` cleaned up.
- Backend now returns 3 top-viewer avatars (was 2) in both `/live/*` and `/multi_beam/*` session payloads.
- Video grid `pt-12` → `pt-16` on MultiBeam so it clears the new floating header.

## Feb-2026 iteration 45 (Real avatars in bubbles + MultiBeam gets the TikTok drawer) — DONE (Feb 12 2026)
- **Bubble avatar fallback**: seeded users had a stale `/api/files/test-avatar.jpg` avatar_url that 404s. Bubble `<img>` now uses `onError` to swap to a per-user Dicebear avatar so every seat always shows a real face. Placeholder seats also render Dicebear rather than a gradient Eye/Users glyph.
- **MultiBeam room** now uses the same **`TopViewersDrawer`**. New backend `GET /multi_beam/rooms/{room_id}/top_viewers` ranks currently-present users by their lifetime gift spend to any seated model in the room. Replaces the old `ViewerListDrawer` for parity with the LiveRoom experience.
- **`TopViewersDrawer`** now accepts an `endpoint` prop so it can be re-used for any room type (LiveRoom + MultiBeam) without duplicating the UI.
- Removed unused `Eye` / `Users` imports.

## Feb-2026 iteration 44 (TikTok Viewer Rankings drawer + real avatars on bubble) — DONE (Feb 12 2026)
- **`GET /live/{model_id}/top_viewers`** — new backend endpoint. Returns viewers currently in the live session ranked by lifetime gift spend to this model (id, display_name, avatar_url, gift_coins).
- **`_top_viewer_bubbles`** — replaces the recency-based `_viewer_avatars` in `session`, `live_viewer_joined`, and `live_viewer_left` payloads. Top 2 tippers get the bubble slots.
- **LiveRoom viewer bubble** now:
  - Renders each avatar as a real circular image (fallback to gradient + Eye icon)
  - Overlays a tiny `1`/`2` rank badge on each avatar
  - Is a `<button>` — tapping opens `TopViewersDrawer`
- **`TopViewersDrawer`** — TikTok clone: white sheet, "Viewer rankings" title with trophy, "Top viewers / Guardian" tabs, ranked rows (No. badge + gift count), and a pinned "Send a Gift to be a top viewer" CTA that opens `GiftDrawer`.
- **MultiBeam room** — same stacked avatar bubble treatment (2 most recent presence users + rank badges). Reuses the existing `ViewerListDrawer` for the details panel.

## Feb-2026 iteration 43 (Live Room polish · TikTok pill + stacked avatars) — DONE (Feb 12 2026)
- **Stacked viewer avatars** replace the plain viewer count. Backend `_viewer_avatars()` helper returns the last 3 viewer profiles (id + display_name + avatar_url). Injected into `GET /live/{id}/session`, `live_viewer_joined`, and `live_viewer_left` payloads.
- **LiveRoom** renders 2 overlapping avatar circles + total count (TikTok-style pill). Placeholder gradient bubbles show when the room is empty.
- **"Private" pill CTA**: pink→purple gradient rounded pill with a white heart-lock icon, absolutely positioned above the composer. Continuous pulse-shadow animation. Take-fee coin badge sits on the top-left.
- Removed unused `Lock` (old) and `Phone` (old) icon imports; kept `Lock` for the pill glyph only.

## Feb-2026 iteration 42 (Message-870 regression sweep) — DONE (Feb 12 2026)
- **LatestFeed unstuck**: initial `loading` state was `true`, causing the first `loadMore()` to early-return and leave the tab in permanent loading. Flipped to `false` — feed now hydrates on mount. Also deduped posts by id when appending to fix React duplicate-key warnings on pagination.
- **Chat previews translate on-the-fly**: added `_preview_for_lang` (async) + `_hydrate_translations` in `server.py`. Every conversation preview + full thread message is now translated into the viewer's `language` at read time (Gemini 3 Flash) and persisted under `translations.<lang>` on the message doc. Kicks in for both `/messages/conversations` (user) and `/model/messages` (model).
- **Live viewer bubble**: TikTok-style pill with animated gradient (pink/purple), Eye icon in a small circle, tabular count, and a pulsing overlay. Applied to both the preview (paywall) and in-room top-bar. Removed `Lock` and `Users` icons — Phone icon shakes on the "Take private" button.
- **Private-call gifts no longer leak into main DM**: `GiftIn` now accepts optional `call_id`. When present, the auto-generated chat message on `send_gift` is marked `is_call:true` + `call_id` so the main thread queries (which filter `is_call:{$ne:true}`) exclude it. Push notification also suppressed inside a call.
- **Password reset live via Resend**: `RESEND_API_KEY` set. `mekhoclient1@gmail.com` is the test-mode recipient. Domain verification at resend.com/domains needed to deliver to any user email.

## Feb-2026 iteration 32 (Comments · Reactions · Story ring · Dashboard polish) — DONE (Feb 12 2026)
- **Timeline Comments**: New endpoints `POST /model/posts/{id}/comments` + `GET /model/posts/{id}/comments`; inline collapsible comment thread on every Moment card with avatar + username + text bubble and a "Say something…" composer.
- **Post Reactions**: New endpoints `POST /model/posts/{id}/react` + `GET .../reactions`. Under every Moment there's now a quick-reaction bar (🌹 ❤️ 🔥 💋 👑 😍) with per-emoji counts and an active-state highlight for the user's own reaction. One reaction per user per post (tapping same emoji toggles off, tapping a different emoji switches).
- **24-h Story Ring**: `/models` now returns `has_recent_post` (bool) computed from `model_posts` created within the last 24 h. `ModelCard.jsx` swaps its border for a conic-gradient `.story-ring` ring animating on a 5 s spin — Discover cards now feel alive and fresh.
- **Model Dashboard modernised**: Radial pink/purple/gold ambient blob backdrop, glass sticky header with backdrop-blur, and the Balance card now uses a soft triple-gradient with two blurred glow blobs + a stronger drop-shadow — matches the modern user-side aesthetic.
- Build compiles clean, comments/reactions/story-ring all validated via curl end-to-end.

## Feb-2026 iteration 31 (Timeline redesign — "Moments" feed) — DONE (Feb 12 2026)
- **Model profile now shows a full-width "Moments" feed** (matches reference screenshot): a vertical scroll of post cards, each with the model chip on top (avatar + name + optional badge + kebab menu), the caption above the media, a big aspect-square photo/video, and a footer with `Heart · likes`, `ChatCircle · comments`, and a hot pink "✨ Say Hi" prompt.
- "Moments / Honor" segmented tabs at the top match the reference layout (Honor is a stub for now).
- Existing endpoints (`GET /models/{id}/posts`, `POST /model/posts/{id}/like`) power the feed; double-tap on the fullscreen viewer still fires like.
- Build compiles clean.

## Feb-2026 iteration 30 (Locked Media DM composer for models) — DONE (Feb 12 2026)
- **Model DM chat now has a locked-media button** next to the reply input (`ModelMessagesTab.jsx`). Tapping opens `<LockedMediaComposer>` — a bottom-sheet that uploads a photo or video (max 50 MB), lets the model set an unlock price (10–100 000 🪙), preview the 50 % share, add an optional caption, and fire it as a locked DM.
- The composer calls `POST /upload/image` for storage, then `POST /model/locked_media` with `target="dm"` + `target_user_id`. Backend inserts a `messages` row carrying `locked_media_id` + fans out `new_message` WS, so the user's Chat instantly renders a `<LockedMediaBubble>` (blurred + "Unlock for X 🪙" button). On unlock, coins move 50/50 and the bubble reveals the media inline.
- End-to-end validated via curl: locked DM creation returns full doc; the user's `GET /locked_media/{id}` returns `media_url: null` + `unlocked: false` while locked, flips to the real URL after `POST /locked_media/{id}/unlock`.
- Model-side `ModelMessagesTab` bubble list now also renders unlocked/locked bubbles for the model's own view (so she sees her sent paid content in-thread).
- Build compiles clean.

## Feb-2026 iteration 29 (Streak · Analytics · PWA · Language · Frame everywhere · MB chat wipe) — DONE (Feb 12 2026)
- **Analytics (F7)**: New `GET /admin/analytics` aggregates last-7-days KPIs (users, models, active, gifts, coins gifted/billed, call minutes) + top 10 spenders + top 10 earning models with 50% payout owed. New Analytics tab in `AdminPanel.jsx` renders 8 KPI cards + two ranked tables using new `<AdminAnalytics>` component.
- **Streak Rewards**: `GET /me/streak` returns streak length + today's reward + week schedule (10,20,35,50,80,120,200 coins/day, resets on day 8). `POST /me/streak/claim` deducts idempotently (400 if already claimed today), continues streak only when last claim was yesterday. New `<StreakCard>` renders on Discover with 7-day fire chip strip, one-tap claim + celebratory scale-up "+X 🪙" pop.
- **PWA install popup**: New `<PwaInstallPrompt>` mounted globally in `App.js`. Listens for `beforeinstallprompt` (Chrome/Edge/Android) to show a native install button; iOS Safari falls back to "Share → Add to Home Screen" hint. Snoozed 48 h on dismiss.
- **Language switcher**: New `<LanguagePicker>` with 16 languages, wired to existing `PATCH /auth/me/language` (users) and `PATCH /model/me/language` (models). Rendered on Profile.jsx (users) and inside the model bio settings block on ModelDashboard.
- **Frame in MB cam-off overlays**: Backend `_mb_room_state` now attaches `occupant.frame_key` via `_get_active_cosmetics(id)`; both Multi-beam pages render the CSS `avatar-frame frame-{key}` ring around the profile-picture placeholder when the camera is off.
- **Frame in TopBar avatar**: `TopBar.jsx` wraps the user's own avatar in the equipped `avatar-frame` ring so the frame shows on every main app screen.
- **MB previous chat wiped**: When an MB Admin claims a fresh admin slot, backend `POST /multi_beam/rooms/{id}/claim` now wipes `mb_chat` + `mb_stage_requests` for that room so a new session opens clean.
- Build compiles clean, `/me/streak` + `/me/streak/claim` + `/admin/analytics` validated via curl.

## Feb-2026 iteration 28 (Model Timeline + Locked Media + TikTok header polish) — DONE (Feb 12 2026)
- **Model Timeline (M1)**: New model `model_posts` + `model_post_likes` collections. Endpoints `POST /model/posts` (model auth), `GET /models/{id}/posts`, `DELETE /model/posts/{id}` (self-only), `POST /model/posts/{id}/like` (toggle-like, atomic `$inc`). New `<ModelTimeline>` grid on `ModelProfile.jsx` shows a 3-col Insta-style feed with a fullscreen viewer + double-tap-to-like + like counts. Model side: new `/model/studio` route (`ModelStudio.jsx`) with Timeline + Paid Posts tabs; upload flow reuses `/upload/image` (now accepts `video/mp4|webm|quicktime` up to 50 MB). "My Studio" button added to ModelDashboard header.
- **Locked Media (M2)**: New `locked_media` + `locked_media_unlocks` collections. Endpoints `POST /model/locked_media` (target=dm|broadcast, price 10–100 000 🪙), `GET /locked_media/{id}` (hides `media_url` until unlocked), `POST /locked_media/{id}/unlock` (deducts coins, 50/50 split → `models.coins_earned` + `models.coins_pending_payout`, WS notifies model), `GET /models/{id}/paid_feed` (broadcast feed). DM messages carry `locked_media_id`. New `<LockedMediaBubble>` in Chat renders blurred locked state + "Unlock for N 🪙" button; on unlock re-fetches to reveal image/video + refreshes wallet.
- **TikTok header polish (U)**: `LiveRoom` goal bar now uses a wider gold/pink gradient with `@keyframes goalShine` (moving highlight, 2.4 s cycle) + gold glow shadow. New `<EntryBeamBanner>` renders a full-width horizontal comet-style beam ("username joined ✨") sliding in from left with rarity-driven color schemes (crown/firework/lightning/petals/hearts/confetti). Fires alongside the flying gift on `live_viewer_joined` (LiveRoom + BroadcastRoom) and `mb_entry_effect` (both MB pages).
- Build compiles clean, backend serves 18 gifts, all timeline/locked/like/unlock endpoints validated via curl (post → feed → like toggle → unlock reveals media_url).

## Feb-2026 iteration 27 (Chat tips + Search + 12 more gifts) — DONE (Feb 12 2026)
- **C1 · "Who tipped who" chat lines**: When any gift lands (Live or Multi-beam), backend now broadcasts a system chat message rendered as a gold-pink pill: `{emoji} {sender} tipped {recipient} · {coins}🪙`. Live: added in `send_gift` when `model.is_live` → `broadcast_all` a `live_message` with `kind=tip`. Multi-beam: `mb_send_gift` inserts an `mb_chat` doc with `kind=tip` + fans out via `broadcast_all`. Frontend renderers in LiveRoom / BroadcastRoom / MultiBeamRoom / ModelMultiBeam recognise `kind === "tip"` and paint the gold gradient pill.
- **C2 · Prettier entry chat**: Kept & consistent — "X joined 💕" (Live/Broadcast) and "👋 X joined" pill (Multi-beam).
- **C3 · Model search by name**: New search bar at the top of `Discover.jsx`, debounced 300 ms, hits existing `/api/models?q=<name>&include_offline=true` (backend was already ready). Clear button + magnifying-glass icon.
- **C4 · 12 more gifts**: Catalog expanded from 6 → 18: Heart, Champagne, Sparkle Shower, Guardian Wings, Happy Birthday, Throw Money, Firework Show, Regal Tiger, Black Panther, Sports Car, Luxury Yacht, Rainbow Unicorn. Each maps to a new bespoke choreography in `<GiftEffect>` — money rain, rocket flame trail, big-cat prowl with paw prints, wings + feather trail, birthday balloon rise, champagne bubble spray, sports-car speed-lines dash, castle radial star burst, yacht wave sail, unicorn rainbow-arc.
- Build compiles clean (`CI=true yarn run craco build` → 0 errors). Backend restarted and served 18 gifts via `/api/gifts`.

## Feb-2026 iteration 26 (Fly-in slot approval + Animated Gifts + Store + My Bag) — DONE (Feb 12 2026)
- **F1 · Fly-in Slot Approval**: Both `MultiBeamRoom.jsx` (user) and `ModelMultiBeam.jsx` (model/admin) diff `room.slots` on every state update; when a previously-empty slot has a new `occupant.id`, a framer-motion `<motion.img>` overlay flies the occupant's avatar from the screen centre into the target tile's `getBoundingClientRect()` with a 720° rotation and elastic ease. Everyone in the room sees it (not just the approver).
- **F2 · Animated Gifts Library**: New `<GiftEffect>` component (`/app/frontend/src/components/GiftEffect.jsx`) recognises gift `name` keywords → renders bespoke choreographies (rose petals rain, radial firework burst, crown drop with sparkles, heart shower, kiss blow with trailing lipsticks, sparkle spiral). Wired into LiveRoom, BroadcastRoom, CallRoom, ModelCallRoom, MultiBeamRoom, ModelMultiBeam. Backend gift events now carry `gift.name` so the client picks the right variant. Falls back to the original single-emoji float for anything unrecognised.
- **F3 · Entry Effects Store (7-day rental)** & **F4 · Avatar Frames Store (permanent)**: Unified backend `store_catalog` collection (idempotently seeded from `STORE_ITEMS` on boot with 6 frames + 6 effects across common/rare/epic/legendary), `user_purchases` collection (frames = permanent, effects = 7-day rentals; extending a rental replaces the row rather than duplicating). Endpoints:
  - `GET /store/catalog?kind=avatar_frame|entry_effect` — annotates each item with `owned` + `owned_until`; sorts by rarity → price
  - `POST /store/buy/{item_id}` — deducts coins, inserts purchase (400 if already-owned frame, 400 if insufficient coins)
  - `POST /me/equip` `{kind, item_id|null}` — validates ownership + non-expired rental, sets `active_frame_id` or `active_entry_effect_id`
  - `GET /me/bag` — lists everything the caller owns (including expired) with `expired` flag + `active` block
  - `GET /auth/me` now attaches `active_cosmetics: {frame, entry_effect}` (auto-drops expired rental pointer)
  - Frontend: new `<AvatarWithFrame>` component + 6 CSS `.frame-*` conic-gradient rings with `@keyframes framespin`. New `/app/store` and `/app/bag` routes. Profile page shows equipped frame around the avatar; Me tab has "Store · frames & effects" (NEW badge) and "My Bag" buttons. Store cards are rarity-color-tinted with rarity badges. Tap effect emoji in store/bag to preview animation.
  - **Entry effect splash on join**: Backend attaches `entry_effect` to `live_viewer_joined` events and broadcasts a new `mb_entry_effect` WS event on Multi-beam join. Live / BroadcastRoom / MultiBeamRoom / ModelMultiBeam all consume it and fire the flying gift animation.
- Build compiles clean (`CI=true yarn run craco build` → 0 errors). Backend restarts clean, catalog seeded on boot, buy + equip round-trip validated via curl.

## Feb-2026 iteration 25 (Multi-beam bug fixes: cam-off, control order, chat reset, gift anim) — DONE (Feb 12 2026)
- **B1 · Cam-off tiles now show avatar for late joiners** — New backend endpoint `POST /multi_beam/rooms/{room_id}/cam_state` persists `cam_off` on the slot and fans out a `mb_cam_state` WS event. Both Multi-beam pages: (1) seed `camOffUids` from `slot.cam_off` on room-state load, (2) listen to the WS event to keep it in sync, (3) POST cam state from their own `toggleCam`. Placeholder image = `occupant.photo_url` → `avatar_url` → dicebear.
- **B2 · Controls moved to right of chat input.** Composer order is now `[input] [mic] [cam] [End/Leave/Step-down] [Send]` on both user & model sides.
- **B3 · Chat no longer leaks across rooms.** The `[roomId]` effect now resets `chatMsgs`, `camOffUids`, `remoteTracksRef`, and (user side) `room` before re-fetching.
- **B4 · Multi-beam gifts trigger the same flying gift animation as Live/Private-call.** Backend broadcast switched from `broadcast_users` → `broadcast_all` (so models/mb-admins also see it). Both pages render an `<AnimatePresence>` block that scales+floats the gift emoji for 2.2 s on every `mb_gift` WS event.
- Build compiles clean.

## Feb-2026 iteration 24 (Composer bar, cam-off avatar, drawer moderation) — DONE (Feb 12 2026)
- **Composer bar now hosts role-specific controls (right next to Send)** — freeing the tiles from clutter and shortening the typing bar:
  - **`MultiBeamRoom.jsx` (user side)**: when `isUserHost`, mic + cam + step-down (SignOut) are inline pill buttons on the left of the input. Removed from the host tile top-right.
  - **`ModelMultiBeam.jsx` (model/admin side)**: single unified composer at `fixed bottom-4`. States:
    - On stage → mic + cam + leave-stage pill (with `{secondsLeft}s` inside)
    - Seated Multi-beam Admin → mic + cam + End (red)
    - Regular model → "Request" pill (or "⏳ Pending" when awaiting approval)
  - Deleted the separate `fixed bottom-0` bottom action bar and the tile-mounted admin mic/cam.
- **Camera-off shows profile picture in the grid tile** — for the user host, mb-admin, on-stage model AND every remote publisher. Implemented via new `onRemoteVideoOff` / `onRemoteVideoOn` callbacks on `joinAgoraChannel` / `joinAgoraAsAudience` in `/app/frontend/src/lib/agora.js`. Both Multi-beam pages track `camOffUids: {uid: true}` and overlay `<img src="occupant.photo_url || avatar_url || dicebear">` on the tile when cam is off (own tile uses local `camOff` state, remote tiles use `camOffUids[slot.agora_uid]`).
- **Viewer drawer moderation**: `ViewerListDrawer.jsx` now accepts `canModerate` + `onMuteUser` / `onBanUser` props. When the seated mb-admin opens the drawer, every user AND model row shows inline mute (yellow) + ban (red) round buttons that call the existing `/multi_beam/rooms/{id}/mod/*` endpoints.
- Build compiles clean (`CI=true yarn run craco build` → 0 errors).

## Feb-2026 iteration 23 (Multi-beam desktop scaling) — DONE (Feb 12 2026)
- **Multi-beam no longer stretches to full-screen on desktop.** Both `MultiBeamRoom.jsx` (user side) and `ModelMultiBeam.jsx` (model/admin side) now wrap all room content in a `max-w-md sm:max-w-lg mx-auto` phone-shaped column centered on the viewport, with a soft brand-tinted side glow and subtle border on ≥sm screens. Boss + Admin tiles stay compact and the 3×2 model grid fits cleanly without cropping.
- Fixed/floating chat composer + action sheets already had `max-w-lg mx-auto` so they still align inside the phone column.
- Build compiles clean.

## Feb-2026 iteration 22 (User-Host UID publish fix) — DONE (Feb 12 2026)
- **Root cause**: When a regular user paid 200 🪙 to become Multi-beam Host, `MultiBeamRoom.jsx` was calling `joinAgoraChannel` with `room.agora.uid` (a **fresh random UID** generated server-side per fetch, meant for audience viewers). Remote viewers (models + mb-admins) subscribe to tracks keyed by `slot.agora_uid`, so the User Host's stream was invisible to everyone else — even though he was seated in the host grid tile. Model side had never had this bug because `ModelMultiBeam.jsx` correctly used `publishSlot.agora` (the slot-specific creds).
- **Fix**: `MultiBeamRoom.jsx` now publishes with `hostSlot.agora` when `isUserHost`, falling back to `room.agora` only if the host-slot creds haven't arrived yet. Backend `GET /multi_beam/rooms/{id}` already attaches slot-specific `agora` creds to the caller's own slot (`if s.occupant_id == caller_id`), so no backend change was needed.
- Build compiles clean (`CI=true yarn run craco build` → 0 errors).

## Feb-2026 iteration 21 (Multi-beam Agora track lifecycle fixes) — DONE (Feb 12 2026)
- **Cam toggle off→on no longer leaves remote viewers on black.** Root cause: `toggleCam` was disabling the *raw camera* track, which stopped the `<video>` element that feeds the canvas pipeline — so the published canvas track drew the same stale/frozen frame forever. Fix in `/app/frontend/src/lib/agora.js`: new `setCameraOn(on)` method that correctly drives the pipeline:
  - **Off**: sets `canvasPipeline.paused=true` → draw loop paints black frames onto the published canvas stream (remotes see a proper black frame); pauses the source `<video>`, disables the raw cam MediaStreamTrack (kills LED), then `client.unpublish(publishedTrack)` so remotes get `user-unpublished` immediately.
  - **On**: `setEnabled(true)` on raw cam, `video.play()`, **await a fresh `loadeddata` frame (or 400 ms timeout)** so canvas is drawing real pixels *before* we tell remotes to resubscribe, unpause the draw loop, then `client.unpublish` + `client.publish` so every remote peer receives a fresh `user-published` event and resumes rendering.
- Both `MultiBeamRoom.jsx` and `ModelMultiBeam.jsx` `toggleCam` handlers now simply call `s.setCameraOn(bool)` + repaint the local preview tile from the raw cam.
- **Become-Host race fix (kept from earlier this iteration)**: `playRemoteIntoTile` in both Multi-beam pages retries up to 8× with 250 ms → 1.85 s backoff when the remote UID isn't in `roomRef.current.slots` yet or the tile DOM ref hasn't mounted. Stale `<video>` elements inside the tile are paused + `srcObject`-cleared before replaying.
- **Deployment unblocked**: `CI=true yarn run craco build` compiles with 0 errors.

## Feb-2026 iteration 20 (Take-private timing, live-title, editable name, entry-fee-0) — DONE (Feb 11 2026)
- **Take-private no longer ends the live prematurely.** `POST /live/{id}/private_request` now leaves `is_live=True`. The live is ended only when the model actually accepts the incoming call via new `POST /api/model/calls/{call_id}/accept` — which flips `is_busy=True` and (for `kind='private_from_live'`) invokes `_end_live_session(reason='taken_private')`. `ModelCallRoom.jsx` posts this on mount.
- **Refund-if-not-accepted.** `POST /calls/{id}/end` now refunds the upfront amount when the call has no `accepted_at`, so a caller isn't charged when the model never picks up.
- **Editable model display name.** `ModelUpdateIn.name` (2..60 chars). `ModelDashboard.jsx` has a `profile-name` input that patches on blur.
- **Live title on Live-tab card.** New `live_title` field (0..80 chars) on the model doc. `toggle-live` copies it into the new `live_sessions.title`. `Live.jsx` model card renders `live-title-{id}` italic pill '🎬 <title>' when set.
- **Entry fee = 0 stays 0.** Fixed truthy-check bug `... or LIVE_ENTRY_PRICE_DEFAULT` → `... is None else ...` (twice). Live tab now shows 'FREE' when `live_entry_price === 0`.
- Testing agent iteration 34: **11/11 backend + all in-scope frontend PASS**. Deferred (known limitation): user host publishing to model side + cam-toggle-off-then-on remote-side stays black — needs deeper Agora SDK debugging (unpublish + republish the video track).

## Feb-2026 iteration 19 (Live take-private, Multi-beam viewer drawer, cam fix) — DONE (Feb 10 2026)
- **Direct calls blocked while model is live.** `/api/calls/start` returns 409 with a "join her live and take private" hint; `ModelProfile.jsx` flips 'Start Video Call' → 'Watch Live' when `model.is_live` and navigates to `/app/live/{id}` (button stays clickable even if stale `is_busy=true`).
- **Take Private from Live.** New `Lock` button on `LiveRoom.jsx` (`live-take-private`) with a fee badge showing the model's `take_private_fee`. On confirm, POSTs `/api/live/{id}/private_request` — backend now charges `take_private_fee + private_price_per_min` upfront, credits 50% to model, sends `incoming_call` to model, and calls new `_end_live_session()` helper that flips `is_live=False`, marks the `live_sessions` row ended, and broadcasts `live_ended` so every other viewer is kicked out cleanly.
- **Live entry fee clamp 0..1000.** Both `PATCH /model/me` and admin `PATCH /models/{id}` now clamp `live_entry_price` to 0..1000 (0 = FREE entry). `take_private_fee` also validated 0..10000.
- **Multi-beam viewer drawer.** New `ViewerListDrawer.jsx` component + `GET /api/multi_beam/rooms/{id}/viewers` endpoint returning `{users, models, total}`. Tapping the viewer count in `MultiBeamRoom.jsx` OR `ModelMultiBeam.jsx` opens the drawer with Users/Models tabs.
- **Multi-beam join announcements.** `mb_heartbeat` now inserts an `mb_chat` doc with `kind:'system_join'` on first-time sessions and broadcasts it via `broadcast_all`. Both room UIs render join events as a distinct green pill '👋 X joined'.
- **Multi-beam model-side chat = transparent overlay.** `ModelMultiBeam.jsx` chat feed rewritten to match user side / Live / Private (fade-out mask, translucent pills, floating pill composer).
- **Live tab Multi-beam card overhaul.** `Live.jsx` polls every 15 s + reacts to `mb_*` WS. Card now shows the admin's avatar as a background, a "Hosted by X" pill, and 6 per-slot mini-thumbnails filled with real model photos as they claim stage.
- **Camera on-off-on bug.** `toggleCam` in both Multi-beam views now re-plays the local `camTrack` into the tile after `setEnabled(true)` (Agora doesn't repaint automatically).
- Testing agent iteration 33: **NEW test_iteration33.py 11/11 + 8/8 iter-31 regression PASS**. Frontend all in-scope flows verified. One minor UI issue (button disabled when model live but also stale-busy) fixed.

## Feb-2026 iteration 18 (Multi-beam live-broadcast fan-out fixes) — DONE (Feb 10 2026)
- **Viewer-count ticker updates live for everyone.** `mb_heartbeat` now detects fresh sessions and broadcasts `mb_viewer_count` via `broadcast_all`; `mb_leave_viewer` does the same on departure. Existing 15-s refreshes no longer spam the ws. Frontend WS handlers in both `MultiBeamRoom.jsx` and `ModelMultiBeam.jsx` update `room.viewer_count` in place.
- **Models now receive Multi-beam room-state events.** New `manager.broadcast_all()` helper fans out to BOTH user AND model connections. All Multi-beam WS events (`mb_slot_claimed`, `mb_slot_released`, `mb_host_changed`, `mb_admin_changed`, `mb_room_ended`, `mb_slot_request_created`, `mb_slot_request_resolved`, `mb_gift`, `mb_viewer_count`) switched from `broadcast_users` (users-only) to `broadcast_all`.
  - Fixes: when user takes model to private call, other viewers (including models) now see her tile disappear immediately.
  - Fixes: when mb-admin ends the room, models in the room now get kicked out (previously only users did).
- Testing agent iteration 32: **94/94 backend pass** + WS-driven live-update verified 2-way. New suite `test_iteration31_viewer_count_broadcast.py` (8/8) asserts fresh-session heartbeat broadcasts, dedup on same-session refresh, and the new broadcast_all reach for `mb_slot_released` + `mb_room_ended`.

## Feb-2026 iteration 17 (MB Admin auto-end + Model Dashboard live-rooms) — DONE (Feb 10 2026)
- **Multi-beam Admin leaving auto-ends the room.** `POST /api/multi_beam/rooms/{room_id}/leave` now detects when the caller is seated in the admin slot; in that case it deletes ALL slots for the room, expires any pending slot requests, and broadcasts `mb_room_ended`. Fixes the "Admin slot already occupied" error the user hit when trying to re-enter after leaving. Frontend `mb-model-back` button prompts for confirmation ("Leave the Multi-beam room? This will end the room for everyone.") and `beforeunload` fetch-keepalive fires the leave call on tab close.
- **Live Multi-beam card on Model Dashboard.** `MBAdminBadge` in `ModelDashboard.jsx` now also fetches `/api/multi_beam/rooms` (auto-refresh every 20 s) and renders an `mb-live-rooms` panel with per-room `mb-live-card-{room_id}` tiles showing the hosting admin's avatar + viewer count. Non-mb-admin models can now discover hosted rooms and tap in to request a stage slot.
- Testing agent iteration 31: **86/86 backend + 4/4 frontend flows pass**. New suite `test_iteration30_admin_auto_end.py` (10/10).

## Feb-2026 iteration 16 (Multi-beam visibility + end-stream + video refresh) — DONE (Feb 10 2026)
- **Room visibility gated on admin presence.** `GET /api/multi_beam/rooms` now inspects the Bearer token: users + non-mb-admin models only see rooms whose admin slot is occupied by an approved mb-admin. Approved mb-admins see ALL rooms so they can pick one to host. Live section + Model Dashboard automatically hide rooms without a seated admin.
- **End Stream** — new `POST /api/multi_beam/rooms/{room_id}/mod/end_stream` (seated mb-admin only) wipes all slots for the room, expires pending slot requests, and broadcasts `mb_room_ended` WS. Frontend: red "End" button next to the admin badge (`mb-model-end-stream`) navigates the mb-admin back to /model/dashboard; every other client redirects to /app/live on the WS event.
- **Late-joiner video refresh fix.** `MultiBeamRoom.jsx` + `ModelMultiBeam.jsx` now use `roomRef` (live via useRef) inside `playRemoteIntoTile` instead of a stale closure. A new `remoteTracksRef` (uid → remote user) stores every published track; a dedicated effect replays every stored remote track into the correct tile whenever `room` state changes. Result: viewers see new models / new host without needing to leave/return.
- **Gift "user not found" fix.** `GiftDrawer.jsx` had its own hard-coded `/gifts/send/${modelId}` endpoint that ignored any custom onSend prop. Drawer now accepts optional `onSend(gift)` and `gifts` props; when provided, it calls `onSend` and lets the caller pick the endpoint. `MultiBeamRoom.jsx` finally routes gifts through the correct `/multi_beam/rooms/{id}/gift` endpoint for both stage models and the seated mb-admin.
- **Chat auto-scroll.** Both `MultiBeamRoom.jsx` and `ModelMultiBeam.jsx` chat feeds now auto-scroll to the newest message via a ref + `useEffect([chatMsgs])`.
- **IncomingCallModal in Multi-beam.** `ModelMultiBeam.jsx` imports `IncomingCallModal` + `playRingtone` and listens for `incoming_call` WS. On accept, model navigates to /model/call/{call_id}; her multi-beam slot is auto-released by the existing `mb_invite_private` endpoint. Fixes the "user shows Waiting screen forever, model stuck in beam" bug.
- **Model Dashboard cleanup.** Removed the always-visible Multi-beam quick-join card. Only the MBAdminBadge remains — regular models see the "Apply" flow, approved mb-admins see the "Take Admin · Room 1/Room 2" buttons.
- Testing agent iteration 30: **76/76 backend + 7/7 frontend flows pass**. Added new suite `test_iteration29_visibility.py` (17/17).

## Feb-2026 iteration 15 (Multi-beam UX polish + moderation) — DONE (Feb 9 2026)
- **Chromeless Multi-beam room** for users. `/app/multi_beam/:roomId` moved into the chromeless route group in `App.js`, so the app's `TopBar` (coins/profile) and `BottomNav` (Live/Discover/Match/Chat/Me) are hidden while inside.
- **Compact host + admin tiles** (h-24) at the top of both `MultiBeamRoom.jsx` (user) and `ModelMultiBeam.jsx` (model). Freed up screen for the model grid.
- **Transparent chat overlay** matching Live/Private-call style — messages appear as translucent black-40 pills over the video grid, with a fade-out mask so they don't obscure video. Composer is a rounded pill input + brand-gradient send button.
- **Client-side slot expiry** — `nowTick` state ticks every 500 ms; expired model slots are filtered out of the grid on both sides, so a 60-s slot instantly clears when the timer hits 0 without waiting on the WS sweep.
- **MB Admin publishes camera**: `GET /api/multi_beam/rooms/{room_id}` now attaches per-slot Agora credentials when the caller is the occupant; `ModelMultiBeam.jsx` publishes into the admin tile when `isSeatedAdmin=true`. Seated admin's own tile also gets mic/cam self-toggle icons (`mb-admin-mute-self`, `mb-admin-cam-self`).
- **Approved mb-admin no longer sees "Request a stage slot"** — bottom bar swaps to `mb-model-admin-badge` reading "You're the Multi-beam Admin · manage the room".
- **Gift to Multi-beam Admin** — `POST /multi_beam/rooms/{id}/gift` accepts `to_model_id` targeting the admin slot; credits 50% to `mb_admin_earnings_coins` + `total_earnings_coins`. User side sheet now shows a "Tip Admin" button when the admin tile is selected.
- **Moderation endpoints** (mb-admin-only, all POST):
  - `/mod/kick_model/{id}` — release a model's stage slot; WS `mb_kicked` to target
  - `/mod/ban_user/{id}` (+ `unban_user`) — persistent per-room ban blocking chat/gift/host-claim/private-invite; deletes any host slot the user held; WS `mb_banned`
  - `/mod/mute_user/{id}` (+ `unmute_user`) — text-mute in chat only; WS `mb_muted`
  - `/mod/force_mute/{model_id}` — WS `mb_force_mute` to target model, client toggles mic off
  - `GET /mod/bans` — list current bans
  - Ban checks wired into `mb_send_chat`, `mb_send_gift`, `mb_claim_slot(host)`, `mb_invite_private`; mute checks wired into `mb_send_chat`.
- **Frontend moderation UI**: per-tile kick + force-mute buttons on model tiles (visible only to seated mb-admin); per-message ban/mute buttons in chat feed (visible on group-hover only for seated mb-admin).
- Testing agent iteration 29: **59/59 backend + all 8 user-reported issues verified fixed**. New test suite `test_iteration28_moderation.py` (26/26) plus regression of iter-26/27 (33/33).

## Feb-2026 iteration 14 (Model viewer-mode + Request-to-Stage) — DONE (Feb 9 2026)
- **Model viewer mode.** `ModelMultiBeam.jsx` rewritten. Models now enter a Multi-beam room as viewers with the SAME 8-tile grid (host + admin + 6 model tiles) + live chat that regular users see, instead of auto-claiming a slot on mount.
- **Request-to-Stage flow.** New endpoints:
  - `POST /api/multi_beam/rooms/{room_id}/request_slot` (model auth). If NO Multi-beam Admin seated → auto-seats the model (fallback). If MB Admin seated → creates a pending request and WS-notifies the admin.
  - `GET /api/multi_beam/rooms/{room_id}/slot_requests` — only the seated MB Admin can list pending requests. Auto-expires requests older than 2 minutes.
  - `POST /api/multi_beam/rooms/{room_id}/slot_requests/{req_id}/approve` — seats the requesting model; WS-notifies her with `mb_slot_approved`.
  - `POST /api/multi_beam/rooms/{room_id}/slot_requests/{req_id}/reject` — with reason; WS `mb_slot_rejected`.
  - `GET /api/multi_beam/rooms/{room_id}/my_request` — model checks her own pending request.
- The legacy `POST /claim {kind:'model'}` now returns 403 when an MB Admin is seated, forcing use of `/request_slot`.
- Dedupe: multiple `request_slot` calls from the same model return the SAME `request_id`.
- **Cleanup safety fix.** `POST /multi_beam/rooms/{room_id}/leave` now accepts optional `?kind=model|host|admin` query param. Frontend cleanup on ModelMultiBeam unmount only fires when the model is actually on stage AND with `kind=model`, preventing StrictMode double-invoke from kicking a seated mb-admin off her 6-hour admin seat.
- MB Admin UI on ModelMultiBeam: floating "Slot requests (n)" panel (`mb-admin-requests-panel`) with per-row Approve/Reject buttons and pending-request badges.
- Model bottom action bar has 3 states: `Request a stage slot` → `⏳ Waiting for Admin approval…` → on-stage controls (mic/cam/leave-stage + countdown timer).
- Testing agent iteration 28: **33/33 backend + 6/6 frontend flows pass** including StrictMode double-invoke, nav-and-return, and end-to-end approve/reject through UI.

## Feb-2026 iteration 13 (Multi-beam Set B) — DONE (Feb 7 2026)
- **User Host camera publishes.** When a user claims the Host slot (200 🪙), `MultiBeamRoom.jsx` now switches from `joinAgoraAsAudience` to `joinAgoraChannel`, publishing local cam+mic to the room channel; local preview plays in the host tile. Adds mic/cam toggles + step-down button.
- **Cleanup on unmount** — leave-viewer + leave (releases slot) always fire on back/nav; on host step-down local tracks are torn down instantly.
- **Discounted private-call pricing rewritten.** `POST /api/multi_beam/rooms/{room_id}/invite_private/{model_id}` now charges 40 🪙 upfront for the first minute; call doc carries `rate_per_min=40, full_rate_per_min=120, discount_seconds=180`. `tick_call` respects the discount window and switches to full rate once elapsed ≥ 3 min. Decline refunds the first 40 🪙 via existing `coins_billed` logic. The invited model's beam slot is auto-released so a fresh model can claim it while she takes the private call.
- **Multi-beam Admin role.** New model-side application flow (`POST /api/model/mb_admin/apply`, `GET /api/model/mb_admin/status`). System admin approves via `POST /api/admin/mb_admin/applications/{model_id}/{approve|reject}`. Only approved models can claim the admin slot in a Multi-beam room; empty admin tile now reads "No admin host". Revenue splits when a Multi-beam Admin is seated in the room:
  - **Host claim (200 🪙):** 50% mb-admin, 50% system. No mb-admin → 100% system.
  - **Gifts in room:** 50% model, 25% mb-admin, 25% system. No mb-admin → 50/50 model/system.
  - **Discounted private calls:** 50% model, 25% mb-admin, 25% system every tick (first minute + subsequent minutes). No mb-admin → default 50/50.
  - MB-admin earnings tracked in a new `mb_admin_earnings_coins` field and shown on ModelDashboard.
- Admin Panel gets a new "MB Admin" tab with pending/approved/rejected filters, one-click approve/reject with reason, and earnings displayed.

## Feb-2026 iteration 12 (Multi-beam Set A) — DONE
- **Viewer count actually works.** New `mb_presence` collection + `/heartbeat` (POST every 15 s) + `/leave_viewer` (POST on unmount) endpoints. `GET /multi_beam/rooms/{id}` recomputes viewer_count from presence rows updated in the last 30 s.
- **Chat inside the room.** New `POST /multi_beam/rooms/{id}/chat` + `GET .../chat` endpoints. Backend fires WS `mb_chat` to all users + models. Frontend renders a scrollable chat panel below the tile grid.
- **Model mic/cam toggle** on `ModelMultiBeam.jsx` — `track.setEnabled()` for both mic and camera; buttons `mb-model-mute` and `mb-model-cam`.
- **Leave-on-unmount cleanup** in `MultiBeamRoom.jsx` — when a Host/Admin/Model exits the room via back button or nav, both `/leave` and `/leave_viewer` fire so their slot is released and viewer count decreases immediately.
- Testing: `/app/test_reports/iteration_25.json` — 10/10 backend + full frontend flow + 9/9 iter-23 regressions all green.

## Deferred to next iteration (Multi-beam Set B)
- Host user publishes their own camera + mic/cam toggle
- Models see all 8 remote tiles (currently only their own preview + timer)
- Model-applies-to-be-Multibeam-Admin flow + system-admin approval
- Revenue split rewrite when multi-beam admin exists: 50 %/50 % on host coins, 50/25/25 on room gifts

## Feb-2026 iteration 11 (Multi-beam Rooms) — DONE
- **NEW feature: Multi-beam Rooms.** Two fixed rooms (`multi-beam-1`, `multi-beam-2`), always at the top of `/app/live`. Each room has 8 slots:
  - 1 **Host** — reserved for a paying USER (200 🪙 to claim, permanent until leave)
  - 1 **Admin** — first-come, any role, permanent until leave
  - 6 **Model** slots — KYC-approved models only, **60-second timer**, auto-released by a 3-s sweeper task
- **Directed gifts**: users tap a model tile → send any gift; 50 % split to that specific model (`source: multi_beam` in `gift_transactions`).
- **Discounted private invite**: user taps a model tile → pays **120 🪙 for a 3-minute private call** (flat rate, kind `multi_beam_private` in `db.calls`). Model receives an `incoming_call` WS.
- Rooms seeded on server boot via `_seed_multibeam_rooms`. Sweeper `multibeam_sweeper` runs every 3 s to purge expired model slots and broadcast `mb_slot_expired` to all connected users.
- Backend: 6 new endpoints under `/api/multi_beam/*`. Frontend: `/app/multi_beam/:roomId` (viewer), `/model/multi_beam/:roomId` (model publish page with countdown), plus 2 promoted cards on `/app/live` and "Join Multi-beam" quick-buttons on ModelDashboard.
- Fix caught & applied: `mb_send_gift` used `gift['coins']` where the `GIFTS` constant uses `gift['cost']` → 500 KeyError. Corrected to `gift['cost']` in all 5 references.
- Testing: `/app/test_reports/iteration_23.json` (initial, caught gift bug) → `/app/test_reports/iteration_24.json` (post-fix, 9/9 pass + 1 pre-existing skip). Regression suite green.

## Feb-2026 iteration 10 (header polish + decline/filter/message fixes + games) — DONE
- **Header overlap fixed (mobile)**: Online / Live / Support / Sign-out buttons in `ModelDashboard.jsx` are now 40×40 icon-only circles on narrow viewports (<640 px) so they never collide with the rating/country row. Labels fade back in from `sm:` upward.
- **Decline now closes caller's call**: `ModelDashboard::declineCall` awaits `POST /api/model/calls/{call_id}/decline` so backend fires `call_declined` WS which the user's CallRoom already exits on.
- **Private-call chat no longer leaks into everyday messages**: All 4 threads/preview endpoints (`/messages`, `/model/messages` list & thread + unread counts) now filter `is_call:{$ne:true}`.
- **Face filter no longer flashes/breaks**: `agora.js::joinAgoraChannel` now creates a canvas capture pipeline immediately after acquiring the camera and publishes the CanvasCaptureMediaStreamTrack from the start. `setPublishedFilter(css)` reduces to a single `ctx.filter = css` mutation — zero unpublish/republish, zero mobile-Chrome breakage, seamless toggle.
- **Model profile snappy**: `/models/{id}?lang=` now caches Gemini translations in `translation_cache` keyed on `(kind, ref, tgt, md5(source))`. First hit still calls Gemini, all subsequent visits return in <100 ms.
- **NEW: Coin-based mini games** at `/app/games`:
  - **Coin Flip** (heads/tails, 1.9× · RTP 95%)
  - **Dice Roll** (high 1-3 / low 4-6 at 1.9×, exact roll at 5.5× · RTP 91.7%)
  - **Lucky Slots** (any pair 2× / any triple 15× / triple-7 jackpot 60×)
  - Wallet integrated (atomic `find_one_and_update` debit — no double-spend). Backend routes: `POST /api/games/{flip,dice,slots}`, `GET /api/games/{history,stats}`. Every round logged to `game_rounds` with indexes on `(user_id, created_at desc)`.
  - Entry point: Profile → "Casino & mini games" card + `/app/games` route.
- Testing: `/app/test_reports/iteration_21.json` — 12/12 backend + 13/13 regressions + full frontend flow verified. Test file: `/app/backend/tests/test_iteration21.py`.

## Feb-2026 iteration 9 (call-room UX pass + model messaging polish) — DONE
- **In-call controls collapsed onto the chat row.** Mic, gift, and hangup are now compact 9x9 circles next to the chat input + send button in both `CallRoom.jsx` and `ModelCallRoom.jsx`. Removed the camera-on/off toggle and the flip-camera button entirely (front camera only, per user preference).
- **Face filter first-apply flash fixed.** `agora.js::setPublishedFilter` now (a) awaits `video.loadeddata` with an 800 ms safety timeout, (b) primes the canvas for 80 ms of `requestAnimationFrame` draws, (c) `client.publish(filteredTrack)` BEFORE `client.unpublish(rawTrack)`, and reverses the order for restore. Removed the green `toast.success('Filter: X')` / `toast.info('Filter off')` toasts from both call rooms.
- **Model → Sign out now goes offline.** New backend endpoint `POST /api/model/auth/logout` sets `is_online=false` + `is_live=false` and gracefully ends any active `live_session`. Front-end model-logout button awaits it before running the client-side `logout()`.
- **Model Messages unread indicators.** `/api/model/messages` now returns per-conversation `unread` counts; new `POST /api/model/messages/{user_id}/read` marks-as-read; new `GET /api/model/messages/unread_count` powers the tab badge. `ModelMessagesTab.jsx` renders bold thread rows + pink unread badge; `ModelDashboard.jsx` Messages tab label shows `(N)`; opening a thread clears the state locally + on the server.
- **UI polish**: `Messages.jsx` avatar click navigates to `/app/model/{id}`; ModelDashboard header uses `min-w-0 flex-1` + `shrink-0` so the online/live/support/logout row never overlaps the rating badge; `ModelMessagesTab` chat thread header shrinks buttons to 9×9 with proper truncation; `ModelCard.jsx` moves the model name from top-3 to bottom-3 so it never sits under the LIVE badge on Discover.
- Testing: `/app/test_reports/iteration_20.json` — 11/11 pass (5 backend + 6 frontend) + `/app/backend/tests/test_iteration20.py`.

## Feb-2026 iteration 8 (settings + password reset + filters shared + banner suppression) — DONE
- **Blue banner during private calls suppressed** — App.js `new_message` toast now checks `location.pathname.startsWith('/app/call/')` and skips the toast + OS-notification while the user is in a call (message still lands in the in-call chat).
- **Face filters visible to the remote peer** — `agora.js` `joinAgoraChannel` session now exposes `setPublishedFilter(cssFilter)`. It builds a `<canvas>` capture pipeline of the raw camera at 24 fps, applies `ctx.filter = cssFilter`, wraps the canvas MediaStreamTrack in `AgoraRTC.createCustomVideoTrack`, and swaps the published track. Toggling filter → "none" restores the raw camera track without stopping it. Wired into both `CallRoom.jsx::applyFilter` and `ModelCallRoom.jsx::applyFilter`.
- **New Settings page for users** at `/app/settings` (Profile → Settings). Sub-pages:
  - `/app/settings/blocked` — list + unblock (backed by new `POST/DELETE /api/me/block/{model_id}` + `GET /api/me/blocks`).
  - `/legal/privacy | /legal/terms | /legal/community` — custom long-form policy content written for a live-video-chat platform.
  - Danger-zone: Delete my account (with confirm) → new `DELETE /api/auth/me` endpoint cascades to messages/calls/transactions/friends/blocks/fcm_tokens + `manager.kill_user_sessions` to force-close WS on all replicas.
  - `data-testid`s on every actionable element.
- **Password reset for both roles** — `POST /api/auth/forgot { email, role }` (200 always to prevent enumeration) + `POST /api/auth/reset { token, new_password }` (single-use tokens, 2-hour TTL). Email delivery via Resend when `RESEND_API_KEY` is set, otherwise gracefully logs the reset URL. Frontend: `/forgot-password`, `/reset-password?token=…&role=…`. "Forgot password?" links added to `/login` (user) and `/model/login` (model).
- **Block model from profile** — new Prohibit button on `ModelProfile.jsx` (`profile-block`).
- Testing: `/app/test_reports/iteration_19.json` — 100 % pass (7 backend + 7 frontend).

## Feb-2026 iteration 7 (multi-replica WebSocket fan-out) — DONE
- **Real-time now works across replicas.** Full rewrite of `ConnectionManager` (server.py L85-345). Every send goes through a `ws_events` capped collection (16 MB / 200k docs) that every backend replica tails via a MongoDB change stream. Origin replica dispatches locally BEFORE inserting so single-replica / offline-cs latency is unchanged; other replicas dispatch when the insert fans out to them. Source-replica id in each doc prevents duplicate delivery.
- **Standalone-Mongo dev fallback**: change-stream open catches `40573 (replica sets only)` and switches to a 300 ms polling tailer of `ws_events`. Boot log shows either `[ws] change-stream tailer started (rep-…)` or `[ws] polling fan-out tailer started (rep-…)`.
- **Cluster-wide presence**: `ws_presence` collection holds a per-replica ref-count keyed on `(kind, ident, replica)`. `is_user_online` / `is_model_ws_connected` are now async and answer the cluster-wide question. Rows with count≤0 are deleted, this replica's rows are cleared in `stop()`. `user_presence` broadcast fires on the FIRST connect cluster-wide and on the LAST disconnect.
- **Cross-replica session kill**: `manager.kill_user_sessions(user_id, reason)` publishes with `close_after=true`, each replica's dispatcher `send_json(session_killed)` + `ws.close(4403)` on any local socket owned by that user. Admin IP-block endpoint now uses this — a blocked IP is torn down on every replica, not just the one hosting the socket.
- Verification: `/app/backend/tests/test_iteration18_multi_replica.py` boots a 2nd uvicorn on port 8003, POSTs a message on replica-2, receives it on the replica-1 WS in <4s + confirms `user.is_online=True` from replica-2's `/api/model/messages` list. Test-report: `/app/test_reports/iteration_18.json` — iter18 targets 100 % green.

## Feb-2026 iteration 6 (production black-screen + missed-call fixes) — DONE
- **Bug 1 (stuck waiting overlay + null-caller crash)**: `ModelCallRoom.jsx` was crashing on first render whenever `call` was momentarily null (e.g., when `/model/incoming_calls` returned the call in the sessionStorage-cached form and the follow-up fetch hadn't yet set `call` state) → `TypeError: Cannot read properties of null (reading 'caller')`. Fixed by null-safe navigating three chat placeholder / feed refs, adding a fallback `{caller:{}}` synthetic call so the JSX never sees a bare null, and introducing a new `peerJoined` state so the overlay text swaps to "Their camera may still be loading or off" once Agora emits `user-joined` but before `user-published`.
- **Bug 2 (model missing incoming calls sometimes)**: Mobile Chrome silently drops WebSocket connections when the tab is briefly backgrounded / screen off. Added a **5-second poll of `/api/model/incoming_calls`** in both `ModelDashboard.jsx` (line 74-113) and `BroadcastRoom.jsx` (line 131-158). Only calls whose `started_at` is <45s old are re-surfaced (so a previously-declined call doesn't re-ring). Verified via testing_agent with `WebSocket` globally stubbed — modal fires within ~3s.
- **`agora.js` resiliency**: `joinAgoraChannel` now (a) logs every remote event with `[agora]` prefix for prod debugging, (b) iterates `client.remoteUsers` immediately after `client.join()` to catch already-published peers (race safety), (c) supports `audioOnly` fallback if `createMicrophoneAndCameraTracks` throws, and (d) drops to receive-only if the mic also fails.
- Testing report: `/app/test_reports/iteration_17.json` — 100 % pass (14/14 backend + 3/3 frontend).

## Feb-2026 iteration 5 (model-side call crash fix + waiting-state UX) — DONE
- **CRITICAL fix**: `ModelCallRoom.jsx` was crashing on first render with `TypeError: Cannot read properties of null (reading 'caller')` at 3 sites (`call.caller?.display_name` in chat feed × 2 + chat input placeholder). Because `call` state starts as `null`, any `call.<x>` access before the first `setCall(...)` threw and unmounted the entire component → **complete black screen** on the model's side for BOTH accepting incoming private calls AND model-initiated free calls. Fixed all three to safe `call?.caller?.display_name`.
- **UX**: while waiting for the viewer to publish video, the model now sees her **own camera full-screen** (like BroadcastRoom) with a "Connecting {caller name}…" overlay + caller avatar + spinner. When the viewer's remote video arrives, her own view shrinks smoothly into the top-right PIP.
- Frontend production build (`CI=true yarn run craco build`) still compiles clean — no ESLint fatal warnings.

## Feb-2026 iteration 4 (heart-anim + host-chat + private-call fixes) — DONE
- `POST /api/live/{model_id}/heart` — fires an animation-only `live_heart` event to model + other viewers. Sender excluded to avoid duplicate. No chat entry generated.
- `POST /api/model/live/message` — model can now type into her own broadcast and viewers receive it. Payload includes `is_host:true` + `user_name:<model name>`. LiveRoom feed styles host messages with a purple gradient bubble + "· Host" tag.
- Removed duplicate `<div ref={remoteVideoRef}>` in CallRoom.jsx that was covering the video feed.
- Private call chat moved to LEFT half only (`w-[65%] max-w-[280px]`); `loadCallChat` filters by `call.started_at` so private calls start clean.
- BroadcastRoom hearts — floating `<Heart>` animation on model's own side when viewers tap the heart button.

## Feb-2026 iteration 3 (mobile ban + presence reactivity + call chat UX) — DONE
- `GET /api/live/{model_id}/check` polling safety-net for mobile viewers whose WS drops.
- `ConnectionManager` emits `user_presence` to all connected models when a user opens/closes their FIRST/LAST socket.
- Video-call chat redesign — replaced Sheet drawer with always-visible overlay + translation "· translated" hint.

## Feb-2026 iteration 2 (production bugs) — DONE
- Google mock unique per-browser identity in localStorage
- IP block sweep with `session_killed` WS event; auto-logout on 403 "blocked"
- Optimistic-append message sending everywhere
- `agora.js createCameraTrack` enumerates cameras up-front + `currentDeviceId` guard

## Feb-2026 iteration 1 (reactivity + polish) — DONE
- Shared-singleton WebSocket (keepalive + visibility-aware reconnect)
- `/api/model/live/state` hydration endpoint (10s safety-net polling)
- `/api/auth/google` now geolocates IP
- `/api/model/friends/{user_id}` POST/DELETE/status
- BroadcastRoom + LiveRoom goal moved to compact pills
- `live_kicked` immediate teardown

## Recent updates (Feb 12, 2026 — iter 43 dashboard i18n sweep)
- Added 22 new i18n keys covering the Overview stats block, Payouts method + history headings, Notices, Blocked users, and every entry in the "More" tab list.
- Wired `useT()` into `PayoutSection`, `PayoutHistory`, `MoreTabList`, plus the Notices/Blocked tab bodies inside ModelDashboard.
- All 15 non-English locales (Spanish, Portuguese, French, German, Italian, Russian, Turkish, Arabic, Hindi, Indonesian, Chinese, Japanese, Korean, Dutch, Polish) now translate the entire model dashboard chrome — including "Available Balance / Coins / USD ready for payout / Request payout / Calls / Minutes / Gifts / Admin Notices / Blocked users / Unblock / Payout method / Payout history / Activity / Studio / Account / Notices / Gifts received / Call & gift history / Blocked users / Timeline studio / Support & tickets / Sign out".

## Recent updates (Feb 12, 2026 — iter 42 i18n patch)
- **Missing model UI translations added** to all 15 non-English locales: `nav.home`, `nav.latest`, `model.nav.payouts`, `model.nav.more`, `model.tab.info`, `model.tab.moments`, `model.field.display_name`, `model.field.bio`, `model.field.private_price`, `model.field.add_photo`, `model.field.photo_gallery`, `model.field.upload_hint`, `model.field.max_private`, `model.field.earn_hint`.
- **ModelDashboard now uses `useT()`** on the profile sub-tabs (Info / Moments), the Info form labels (Display Name / Bio / Private Show Price) and the PhotoGallery subcomponent (Photo Gallery header, Add photo button, upload hint). Bottom-nav tab labels (Home / Profile / Chat / Payouts / More) already flow through `useT()` — they now find translations in every language dictionary instead of falling back to English.
- Result: switching the model to Arabic / Russian / German / etc. now flips the whole visible dashboard chrome, not just two labels.

## Recent updates (Feb 11, 2026 — iter 41 batch, 15 items)
- **Chat preview localized**: new `_preview_for(msg, lang)` in `list_conversations` + `model_messages` returns the translated copy when the viewer's language matches the stored `target_lang`. Model & user both see previews in their picked language.
- **Model UI language sync**: `ModelBottomNav` uses `useT()`; `ModelLogin` and `Login` sync `data.model.language` / `data.user.language` into i18n on sign-in so the app UI matches the saved preference.
- **Admin resets user AND model passwords**: new `POST /api/admin/reset_password` (model lookup matches `login_email` OR `email`); Users + Models tables show a 🔑 button.
- **Send picture in DM**: `SendMessageIn.image_url` added server-side; Chat.jsx composer now has a `chat-attach` camera button + hidden file input; MessageBubble renders image-only bubbles with `msg-image-{id}`.
- **Calendar-icon glow**: TopBar polls `/me/streak`; button pulses gold (`.streak-glow`) when today's coins are unclaimed.
- **Report post + admin view**: new `POST /api/model/posts/{id}/report`, admin `GET /api/admin/post_reports` + resolve endpoint; ModelTimeline 3-dot menu → Report; new PostReportsPanel in Admin.
- **Quick top-up widget**: `<QuickTopUp>` mounts in CallRoom (`call-topup`), LiveRoom (`live-topup`), MultiBeam admin-slot sheet (`mb-topup`); opens Stripe checkout in a new tab.
- **Follower + rating**: `POST /api/models/{id}/follow` toggle; `POST /api/models/{id}/rate` with thumbs vote; both counts embedded in `GET /api/models/{id}` and `/model/me`; ModelProfile shows `model-followers-count` + `model-rating-score`; Follow button `profile-follow-toggle`; Model Dashboard shows `dash-rating` + `dash-followers` in the header.
- **Post-call rating popup**: `<RateCallModal>` (`rate-call-modal`) appears on `endCall` in CallRoom with 👍/👎 buttons submitting to the rate endpoint.
- **Latest posts feed**: `GET /api/timeline/latest` global feed; `/app/match` route now renders `<LatestFeed>`; bottom nav label swapped from "Match" to "Latest" with a FireSimple icon.
- **Gift-sent toast removed** in `GiftDrawer.jsx`.
- **Animated phone icon** on the LiveRoom take-private button (Phone icon + `phoneRing` + `phoneShake` keyframes).
- **Admin models grid** shows rating + follower badges per model with a `model-sort` dropdown (rating asc/desc, followers desc).

## Recent updates (Feb 11, 2026 — iter 40 batch)
- **Welcome-back toast removed** on `/login` (email + Google mock + admin) and `/model/login`.
- **Model auto-online** at login — `POST /api/model/auth/login` now sets `is_online=true`; header toggle reflects this instantly. She can still flip off manually.
- **MB ban reset on new session** — `mb_room_bans` for the room is wiped alongside `mb_chat` + `mb_stage_requests` inside the admin-claim flow. Previously-banned fans can rejoin once a fresh admin session starts.
- **Private-chat vanish bug fixed** — Chat.jsx WS presence trigger tightened to `event.model_id === modelId`; both Chat.jsx and ModelMessagesTab.jsx guarded with a `loadTokenRef` so stale GET responses can't overwrite fresh optimistic state.
- **LockedMediaComposer above bottom-nav** — composer z-index bumped to `z-[60]` (nav z-40) and `pb-24` added so the Send button always clears the bottom-nav strip on small viewports.

## Recent updates (Feb 11, 2026 — iter 39 batch)
- **Full-screen model chat**: Dashboard → Chat detail view no longer looks like a 70vh floating popup; now a `fixed inset-x-0 top-0 bottom-16 max-w-[480px]` full-height panel.
- **More tab redesigned**: previous bottom-sheet drawer (clipped on some phones) is gone. The `more` tab is now a list-style page (`data-testid='model-more-tab'`) with three sections — Activity (Notices, Gifts, History, Blocked), Studio (Timeline studio, Support) and Account (Sign out, red-tone).
- **Message toasts removed**: `new_message` WS on both `App.js` (user) and `ModelDashboard.jsx` (model) no longer show the toast banner. Chat badge + off-tab OS notification are the only signals.
- **Profile sub-tabs (Info / Moments)**: Model Dashboard → Profile splits into two sub-tabs so the Display Name / Bio / pricing form stays at the top; Moments (Instagram-style ProfileTimelineSection) is a swap-in view.
- **Stories rail on Messages** (replaces Super-New-Stars): new backend `/api/models/with_stories` returns models with a post in last 24h; Messages page shows a horizontal circular-avatar rail with a gradient story-ring; tap opens the StoryViewer. Story ring removed from Discover ModelCard.

## Recent updates (Feb 11, 2026 — iter 38 batch)
- **/model/login demo credentials removed** — creator sign-in page no longer exposes seed emails/passwords.
- **Timeline post ownership** — `ModelTimeline` accepts `ownerMode`; the Profile-tab feed and /model/studio both show a trash icon on every post and call DELETE `/api/model/posts/{id}`.
- **TopBar daily-streak sheet** — 🗓 icon on every user tab opens a Daily Streak popover (uses the shared StreakCard); the standalone StreakCard on Discover was removed.
- **HowItWorks moved to Overview** — the "How you earn on GoMeet" collapsible panel now lives under the Overview tab, out of Profile.
- **/model/studio simplified** — Paid-Posts tab removed; only the Timeline composer + grid remain (paid pic/video content is composed inline from Chat DM via LockedMediaComposer).
- **Paid-media caption** — LockedMediaBubble now shows a tiny `text-[10px]` caption under the unlocked media: "You paid N 🪙 for this image/video" (fan) / "Paid image · N 🪙" (model).
- **Model Dashboard bottom nav** — replaces the horizontal top pill scroller with a 5-tab bottom nav (Home / Profile / Chat / Payouts / More); the More tab opens a bottom sheet housing Notices, Gifts, Blocked, History, Studio, Support and Sign out. Header slimmed to identity + Online + Live toggles.

## Recent updates (Feb 11, 2026 — iter 37 batch)
- **Games rebalance**: All bets clamped to {50, 100, 150} via `GAMES_ALLOWED_BETS` + `_enforce_allowed_bet`. Slots single 7️⃣ = 1×, three-of-a-kind (incl. triple 7s) = 2×. Dice `mode` reduced to `Literal['exact']` — Low/High removed.
- **Locked media payout fixed**: unlock now credits `models.total_earnings_coins` (canonical field the dashboard reads) instead of the phantom `coins_earned`. Second unlock is a no-op (idempotent).
- **Paid media "Opened ✓" receipt**: DM unlock stamps `opened_by_target=true` + `opened_at`; WS `locked_media_unlocked` fires with `model_share`; model side ModelMessagesTab listens and refreshes to render green seal.
- **Fullscreen paid media viewer**: LockedMediaBubble now tap-to-expand (image + video) with close X and caption overlay.
- **MB tip-to-admin attribution**: chat message now resolves the admin's name from `db.models` (they're stored there for earnings). Was blank before.
- **Story tap-through**: New `<StoryViewer>` (last-24h moments, auto-cycle 5s, tap-to-nav). Discover ModelCard opens it when `has_recent_post`.
- **Story ring calmed**: static dual-colour gradient border (removed the spinning conic animation).
- **Wallet cleanup**: "Instant (Test)" button removed — Stripe-only.
- **Honor tab removed** from ModelTimeline.
- **How-it-works panel** in Model Dashboard → Profile: collapsible explainer for Multi-beam splits (50/25/25 with admin, 50/50 without), Private chat rates (120/240 🪙/min), paid media 50% share, and full gift catalog with each gift's coin cost and the +50% model share.

## Recent updates (Feb 11, 2026 — iter 36 batch)
- **Locked media DM bug fixed** — `create_locked_media` now writes the DM message with the standard `user_id/model_id/sender/text/locked_media_id` schema so both `/model/messages/{user_id}` and `/messages/{model_id}` return the row. Both user AND model see the LockedMediaBubble instantly.
- **`GET /locked_media/{id}` dual-auth** — now accepts model bearer tokens. Owning model short-circuits to `unlocked=true` so the bubble resolves on her side of the DM thread.
- **`GET /model/posts/{id}/reactions` dual-auth** — accepts both user and model tokens (returns `my_reaction: null` for model callers) so the model can see reaction counts on her own Moments.
- **Model Dashboard Profile → "Your Moments" section** — new `ProfileTimelineSection` embeds the Instagram-style `<ModelTimeline>` inside the Profile tab so the model reviews likes/reactions/comments inline and can post a new Moment in one tap (`data-testid="dashboard-timeline"` / `-add` / `-caption`).
- **i18n dictionary (`/app/frontend/src/lib/i18n.js`)** — new `LangProvider` + `useT()` hook covering 16 languages. Wired to BottomNav, Profile tiles, Wallet/Live/Messages/Discover headings and LanguagePicker. Persists via `localStorage.preferred_lang`; RTL auto-applied for Arabic.

## Backend architecture
- FastAPI monolith `/app/backend/server.py` (>3300 lines — split when needed)
- Motor async MongoDB via `MONGO_URL` (never modified)
- WebSocket `/api/ws?token=` — `ConnectionManager` fan-out to user_conns / model_conns / broadcast_users
- IP geolocation via ip-api.com (no key)
- Auth: bcrypt + JWT (HS256, 30-day exp)
- Emergent LLM key: Gemini 3 Flash (translations), Object Storage (avatars)

## Frontend architecture
- React SPA with React Router, tailwindcss, phosphor-icons, framer-motion
- Global WS singleton (`/app/frontend/src/lib/useAppWebSocket.js`)
- ProtectedShell (user), ModelGuard (model), AdminGuard (admin)
- Contexts: `AuthContext`, `UnreadContext`

## Backlog / P1
- **AR Face Stickers** (dog ears / sunglasses / heart-eyes via MediaPipe, published to remote via Agora custom video track)
- **Publish Filtered Feed** (make existing CSS filters visible to the caller — Canvas → captureStream → Agora custom track)
- Refactor `server.py` into `routes/*.py` modules
- Audio-only fallback in CallRoom when camera permission is denied (currently the user's side silently fails to join → model sees "Connecting…" forever)
- Cache `is_ip_blocked` lookups
- Cascade delete for model deletion

## Backlog / P2
- Real Push Notifications (FCM/APNs) once `serviceAccountKey.json` provided
- Automated Stripe Connect Express / crypto payouts

## Credentials (see `/app/memory/test_credentials.md`)
- admin@gomeet.com / Admin@123
- demo@gomeet.com / Demo@123
- isil@gomeet.com, mally@gomeet.com, bebel@gomeet.com — all `Model@123`
- **NEW** `POST /api/live/{model_id}/heart` — fires an animation-only `live_heart` event to model + other viewers. Sender excluded to avoid duplicate. No chat entry generated.
- **NEW** `POST /api/model/live/message` — model can now type into her own broadcast and viewers receive it. Payload includes `is_host:true` + `user_name:<model name>`. LiveRoom feed styles host messages with a purple gradient bubble + "· Host" tag.
- **Private call black-screen** — removed a duplicate `<div ref={remoteVideoRef}>` in CallRoom.jsx that was overlaying the top bar + covering the actual video feed.
- **Private call chat** — moved feed + input to LEFT half only (`w-[65%] max-w-[280px]`), and `loadCallChat` now filters messages by `call.started_at` so the private call starts clean (no chat history leak).
- BroadcastRoom hearts — added floating `<Heart>` animation on model's own side when viewers tap the heart button.

## Feb-2026 iteration 3 (mobile ban + presence reactivity + call chat UX) — DONE
- **NEW** `GET /api/live/{model_id}/check` — polling safety-net for mobile viewers whose WS drops; returns `{allowed, banned, active}`. LiveRoom polls every 4s while in the room and force-kicks banned users on mobile Chrome even when `live_kicked` WS event never arrives.
- **ConnectionManager** now emits `user_presence` to all connected models when a user opens/closes their FIRST/LAST socket. ModelMessagesTab refreshes the conversation list on this event so the online-dot flips instantly (no more "offline in list / online in chat" mismatch).
- **Video-call chat redesign** — replaced the popup Sheet drawer in CallRoom + ModelCallRoom with a live-broadcast-style ALWAYS-VISIBLE overlay: fade-masked feed above the video controls, persistent input pill, translation via existing `translated_text` field with a "· translated" hint.
- Fixed a latent `setCallChat is not defined` bug I introduced in iteration 11 (state variable was actually `chatMessages`).

## Feb-2026 iteration 2 (production bugs) — DONE
- Google mock now assigns a UNIQUE per-browser identity in localStorage (fixes "everyone shows as Google User" in live chat)
- IP block now sweeps active WS sessions with `session_killed` WS event + closes WS with code 4403; `current_user` dependency re-checks IP block on every request (60s TTL cache); frontend auto-logout on 403 "blocked"
- Optimistic-append message sending in Chat.jsx, LiveRoom.jsx, CallRoom.jsx, ModelCallRoom.jsx, ModelMessagesTab.jsx — messages never "disappear" on send anymore
- `agora.js createCameraTrack` now enumerates cameras up-front, throws real "only one camera" error when applicable, avoids re-opening the same camera via `currentDeviceId`
- Live message WS handler in LiveRoom dedupes own-user echoes (sender optimistic + backend echo = no more duplicate messages)

## Feb-2026 iteration 1 (reactivity + polish) — DONE
- Shared-singleton WebSocket (one socket per tab, keepalive, visibility-aware reconnect) → app instantly reflects online/offline, tips, joins, live start/end
- `/api/model/live/state` new endpoint — BroadcastRoom hydrates on mount + polls every 10s (safety-net)
- `/api/model/online/toggle` now broadcasts `presence` WS event + ends live session cleanly with `live_ended` fan-out to viewers
- `/api/auth/google` now geolocates IP → country/country_code/signup_ip logged for Google users too (fixes missing country flag)
- `/api/model/friends/{user_id}` POST/DELETE/status — model can send/remove friend requests from ModelCallRoom
- `/api/model/calls/{call_id}` — hydrates caller info (incl. country) when incoming_calls hasn't populated yet
- BroadcastRoom tipping goal → top-right compact pill (no longer covers chat) + shadcn Dialog editor
- LiveRoom tipping goal → shrunk beside model name (no longer covers name)
- `live_kicked` handler → immediately tears down Agora + navigates (was 1200ms delay letting banned users keep watching)
- `agora.js createCameraTrack` → fallback to `getCameras()` enumeration when `facingMode` fails, prefers label-hint match
- ModelCallRoom friend button now uses `/api/model/friends/*` (was calling user-only endpoint that 401'd on model tokens)

## Backend architecture
- FastAPI monolith `/app/backend/server.py` (>3100 lines — split when needed)
- Motor async MongoDB via `MONGO_URL` (never modified)
- WebSocket `/api/ws?token=` — `ConnectionManager` fan-out to user_conns / model_conns / broadcast_users
- IP geolocation via ip-api.com (no key)
- Auth: bcrypt + JWT (HS256, 30-day exp)
- Emergent LLM key: Gemini 3 Flash (translations), Object Storage (avatars)

## Frontend architecture
- React SPA with React Router, tailwindcss, phosphor-icons, framer-motion
- Global WS singleton (`/app/frontend/src/lib/useAppWebSocket.js`) with keepalive + visibility reconnect
- ProtectedShell (user), ModelGuard (model), AdminGuard (admin) — all mount the same singleton so events reach every route
- Contexts: `AuthContext` (user + role), `UnreadContext` (badges)

## Backlog / P1
- **AR Face Stickers** (dog ears / sunglasses / heart-eyes via MediaPipe, published to remote via Agora custom video track)
- **Publish Filtered Feed** (make existing CSS filters visible to the caller — Canvas → captureStream → Agora custom track)
- Refactor `server.py` into `routes/*.py` modules
- Cache `is_ip_blocked` lookups (currently full scan on every login)
- Cascade delete for model deletion (sweep warnings/messages/gifts/calls)
- User-side "Warning notices" tab (currently only toast)

## Backlog / P2
- Real Push Notifications (FCM/APNs) once `serviceAccountKey.json` provided
- Automated Stripe Connect Express payouts / crypto payouts

## Credentials (see `/app/memory/test_credentials.md`)
- admin@gomeet.com / Admin@123
- demo@gomeet.com / Demo@123
- isil@gomeet.com, mally@gomeet.com, bebel@gomeet.com — all `Model@123`
