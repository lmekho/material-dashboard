# GoMeet - Video Call & Coin Marketplace

## Problem Statement
Build an app where men can video call women. Pay for coins but are charged 120 coins/min. Users can gift the model in chat and in video call. Two sign-in tabs: Admin (adds/manages models) and Regular User (Google auth or email/password). Models can go live and users can take them private for a certain amount.

## Architecture
- **Backend**: FastAPI + MongoDB (motor async). JWT auth. Role-based (admin/user).
- **Frontend**: React 19 + React Router 7, mobile-first (max-w-[480px] shell), Tailwind, shadcn/ui, framer-motion, phosphor-icons, sonner toasts.
- **Payments**: Stripe (test key from pod env). Two flows: instant test-topup and Stripe Checkout redirect.
- **Video**: Local webcam via getUserMedia() with animated model portrait as remote view. Agora token endpoint scaffolded (`/api/agora/token`) — returns mock when App ID/Cert not set.
- **Auth**: JWT email/password + Google MOCK (accepts email in body when no GOOGLE_CLIENT_ID).

## User Personas
- **Regular user (male)**: browses model wall, chats, sends gifts, starts video calls, tops up coins.
- **Model**: seeded/added by admin; auto-replies in chat; earns 50% of coins spent.
- **Admin**: manages models via /admin panel; views stats and users.

## Implemented (Feb 2026)
- Auth: /api/auth/register, /login, /google, /admin/login; JWT + role guard; disabled-account block on login (Feb '26)
- Coin wallet: SIGNUP_BONUS=150; 4 top-up packages; instant + Stripe Checkout endpoints
- Models: 10 seed models; filter by tag/language; admin CRUD
- Video calls: /api/calls/start (deducts 120 immediately), /tick (60s billing), /end; insufficient-coin auto-end **now clears is_busy (Feb '26)**
- Busy-state tracking (Feb '26): model marked is_busy while in call; second-caller gets 409; WS broadcast `busy_state`; badges on cards/profile; disabled call CTA. **Server sweeper (Feb '26)** auto-clears stuck busy after 120s of no tick activity — orphan-call protection.
- Live sessions + private-show requests (default 240 coins/min)
- **Chat translation (Feb '26)**: Gemini 3 Flash via Emergent Universal Key auto-translates every chat message to the receiver's language. Sender bubble shows original; receiver sees translation + "Translated from X · Tap for original" toggle. Same-language messages skip the LLM.
- **Presence in chat (Feb '26)**: Chat header shows real online/offline for models (was hard-coded Online). Model Messages tab shows real user online/offline via WebSocket-connection presence.
- Gifts: 6 tiers (Rose 10 → Castle 5000), 50/50 split model earnings
- First Impressions: auto-injects "Hey we matched" intro message on like
- Friends system: add/remove friends from model profile; Friends tab in Messages; **add-friend button in the video call (Feb '26)**
- Real webcam via Agora RTC in the call room
- **Live broadcasting rooms (Feb '26)**: model "Go Live" opens `/model/broadcast` publishing camera via Agora. Users see live cards → click Enter → pay one-time entry fee (model-configurable, default 100 coins) → join Agora as audience with chat + heart + gift + flying-gift animation + live viewer count.
- **Face filter picker in CallRoom (Feb '26)**: 8 CSS presets (Off, Vintage, B&W, Warm, Cool, Pink Glow, Smooth, Cyber) applied to local self-view.
- **Camera flip in CallRoom (Feb '26)**: front↔back via `facingMode` + `replaceVideoTrack` on Agora.
- Admin panel: reports (open/reviewed/dismissed/actioned), admin→model messaging + notices tab, disable/enable/warn/delete users & models
- Reports & Trust-Safety, 10,000 coin minimum payout, Gift panel visibility fix

## Prioritized Backlog (P1 next)
- Publish filtered/flipped feed to remote (canvas.captureStream + Agora custom track) — currently local-only preview
- MediaPipe AR sticker filters (dog ears / sunglasses) — deferred from Feb '26 batch
- Google Identity Services web widget (currently MOCK)
- Stripe webhook + real FCM/APNs push + automated Stripe Connect payouts
- Refactor server.py (2360+ lines) into routers/messages.py, routers/calls.py, routers/live.py, routers/admin.py
- Model language override UI (endpoint exists at /api/model/me/language)

## Credentials
- Admin: `admin@gomeet.com` / `Admin@123`
- Demo user: `demo@gomeet.com` / `Demo@123`
- Models: `isil@gomeet.com`, `mally@gomeet.com`, `bebel@gomeet.com` — all `Model@123`
