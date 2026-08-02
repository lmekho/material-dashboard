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
- Auth: /api/auth/register, /login, /google, /admin/login; JWT + role guard; **disabled-account block on login (Feb '26)**
- Coin wallet: SIGNUP_BONUS=150; 4 top-up packages; instant + Stripe Checkout endpoints
- Models: 10 seed models; filter by tag/language; admin CRUD
- Video calls: /api/calls/start (deducts 120 immediately), /tick (60s billing), /end; insufficient-coin auto-end
- **Busy-state tracking (Feb '26)**: model marked is_busy while in call; second-caller gets 409; WS broadcast `busy_state`; badges on cards / profile / disabled call CTA
- Live sessions + private-show requests (default 240 coins/min)
- Chat/messaging with mock auto-replies + gift-in-message
- Gifts: 6 tiers (Rose 10 → Castle 5000), 50/50 split model earnings
- First Impressions: 10-sec swipeable match card with heart/pass. **On like: auto-injects "Hey <model> 👋 we matched on First Impressions!" message + WS push to model (Feb '26)**
- **Friends system**: add/remove friends from model profile; Friends tab in Messages
- **Real webcam**: local getUserMedia video in the call room self-view
- Admin panel: bento stats grid, add-model form, model grid, users table
- **Reports & Trust-Safety (Feb '26)**: POST /api/reports (user or model), /api/admin/reports list w/ filters, admin actions Disable / Enable / Warn / Delete / Dismiss; disabled accounts blocked at login with reason
- **Admin → Model messaging (Feb '26)**: /api/admin/models/{id}/message → /api/model/admin_messages; new "Notices" tab in Model Dashboard + banner in Messages tab
- **Blocked users list (Feb '26)**: Model Dashboard "Blocked" tab with Unblock action (via existing /api/model/blocks + DELETE /api/model/block/{id})
- **10,000 coin minimum payout (Feb '26)**: backend guard already 10000; frontend UI updated (input min, helper "$50.00", disabled CTA copy)
- **Gift panel visibility (Feb '26)**: increased max-h to 85vh, z-[100], safe-area-inset padding — reachable inside chat and call

## Prioritized Backlog (P1 next)
- Real Agora RTC integration when App ID/Certificate provided (endpoint already returns mock/real switch)
- Google Identity Services web widget (currently MOCK)
- Stripe webhook handler for async payment fulfillment (currently instant-credit)
- Real FCM/APNs mobile push (server-side stubbed until Firebase serviceAccountKey.json provided)
- Automated Stripe Connect Express / crypto payout execution (requires live keys)
- Refactor server.py (2034 lines) into routers (admin.py / reports.py / calls.py)

## Credentials
- Admin: `admin@gomeet.com` / `Admin@123`
- Demo user: `demo@gomeet.com` / `Demo@123` (~2150 coins)
- Models: `isil@gomeet.com`, `mally@gomeet.com`, `bebel@gomeet.com` — all `Model@123`
