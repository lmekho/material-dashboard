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
- Auth: /api/auth/register, /login, /google, /admin/login; JWT + role guard; disabled-account block on login
- **User avatar upload (Feb '26)**: PATCH /api/auth/me for avatar_url + display_name; Profile page has camera-icon upload with client-side 512×512 crop (JPEG @ 90%), routed through Emergent Object Storage → /api/files/{path}.
- Coin wallet: SIGNUP_BONUS=150; 4 top-up packages; instant + Stripe Checkout endpoints
- Models: 10 seed models; filter by tag/language; admin CRUD
- Video calls: /api/calls/start (deducts 120 immediately), /tick (60s billing), /end. **Ends now insert a "Video call · MM:SS" chip into both timelines (Feb '26)**. Declined calls insert a red "Video call declined" chip with duration=0.
- Busy tracking + sweeper that auto-clears stuck busy after 120s inactivity.
- Chat translation via Gemini 3 Flash (Emergent Universal Key)
- Presence in chat (real is_online on both sides)
- Live broadcasting rooms with one-time entry fee (model-configurable, default 100 coins), Agora publish + audience join, chat/heart/gift in room, viewer count
- Face filter picker (8 CSS presets) + front↔back camera flip + add-friend button in the video call. **Country-flag chip next to model name in the call header (Feb '26)**.
- WS `call_ended` handler in ModelDashboard **dismisses stuck incoming-ring modal when caller hangs up first (Feb '26)**.
- **Admin panel Reports & Trust-Safety**: reports list w/ filters, admin actions Disable / Enable / Warn / Delete / Dismiss; disabled accounts blocked at login with reason
- **Admin → Model messaging** + Notices tab in Model Dashboard
- **Admin stats with date filter (Feb '26)**: presets today/7d/30d/90d/YTD/all + custom date_from → date_to; new stats now include new_users, call_minutes, gift_coins_total.
- **Admin model audit trail (Feb '26)**: /api/admin/models/{id}/history returns full calls, gifts, adjustments; ModelHistoryModal in admin UI.
- **Admin chargeback adjustments (Feb '26)**: /api/admin/models/{id}/adjust logs to earnings_adjustments and mutates total_earnings_coins; UI Chargeback button + audit list.
- **Model dashboard "Gifts" tab (Feb '26)**: /api/model/gifts/breakdown with per-type counts, coins, emoji.
- **Payout page shows "Currently saved" bank/crypto details in full (Feb '26)** with break-all + select-all styling; empty-state hint when no method saved.
- Blocked users list, 10,000 coin minimum payout, gift panel z-index/safe-area fixes.

## Prioritized Backlog (P1 next)
- Publish filtered/flipped feed to remote (canvas.captureStream + Agora custom track)
- MediaPipe AR sticker filters (dog ears / sunglasses)
- Google Identity Services web widget (currently MOCK)
- Stripe webhook + real FCM/APNs push + automated Stripe Connect payouts
- Refactor server.py (~2600 lines) into routers/messages.py, routers/calls.py, routers/live.py, routers/admin.py
- Replace window.prompt() chargeback flow with shadcn Dialog
- Stream size guard on /upload/image (currently reads full body then checks 10MB limit)

## Credentials
- Admin: `admin@gomeet.com` / `Admin@123`
- Demo user: `demo@gomeet.com` / `Demo@123`
- Models: `isil@gomeet.com`, `mally@gomeet.com`, `bebel@gomeet.com` — all `Model@123`
