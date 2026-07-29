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
- Auth: /api/auth/register, /login, /google, /admin/login; JWT + role guard
- Coin wallet: SIGNUP_BONUS=150; 4 top-up packages; instant + Stripe Checkout endpoints
- Models: 10 seed models; filter by tag/language; admin CRUD
- Video calls: /api/calls/start (deducts 120 immediately), /tick (60s billing), /end; insufficient-coin auto-end
- Live sessions + private-show requests (default 240 coins/min)
- Chat/messaging with mock auto-replies + gift-in-message
- Gifts: 6 tiers (Rose 10 → Castle 5000), 50/50 split model earnings
- First Impressions: 10-sec swipeable match card with heart/pass
- **Friends system** (added): add/remove friends from model profile; Friends tab in Messages with 3-col grid + quick Chat/Call/Remove actions
- **Real webcam** (added): local getUserMedia video in the call room self-view; mic + cam toggle wired to real MediaStream tracks
- Admin panel: bento stats grid, add-model form, model grid with delete, users table

## Prioritized Backlog (P1 next)
- Real Agora RTC integration when App ID/Certificate provided (endpoint already returns mock/real switch)
- Google Identity Services web widget (currently MOCK)
- Stripe webhook handler for async payment fulfillment (currently instant-credit)
- Model dashboard (models sign in, toggle live, set private price, view earnings)
- Push/WebSocket for real-time messages and incoming-call notifications
- Photo galleries + video previews on model profile

## Credentials
- Admin: `admin@gomeet.com` / `Admin@123`
- Demo user: `demo@gomeet.com` / `Demo@123` (~2150 coins)
