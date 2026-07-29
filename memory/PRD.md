# GoMeet — Video Call Coin Marketplace

## Original Problem Statement
> Build an app where men can video call women. Pay for coins but are charged 120 coins a minute. Men can gift the model in chat and in video call as well. Should have two types of sign in: admin (adds/manages models) and regular user (Google auth or email/password). Models can go live and users can take them private for a certain amount.

## Architecture
- **Backend**: FastAPI + MongoDB (motor), UUID string IDs, JWT auth (HS256), bcrypt password hashing.
- **Frontend**: React 19 + React Router 7, Tailwind + shadcn/ui, framer-motion, Phosphor icons, sonner toasts.
- **Design**: "Premium VIP Noir" dark theme (#050507), Electric Orchid (#FF2A9D) primary, Cabinet Grotesk/Space Grotesk display + Manrope body, glassmorphism overlays.
- **Auth flows**: Two-tab login (User + Admin). User tab: Google (MOCK) or Email/Password (register or sign in). Admin tab: separate endpoint `/api/auth/admin/login`.
- **Integrations**:
  - Video: Agora.io — MOCK for MVP (photo full-screen + backend billing loop); token endpoint `/api/agora/token` returns real token if `AGORA_APP_ID` + `AGORA_APP_CERTIFICATE` set.
  - Payments: Stripe (test key already in env). Two flows: `/api/wallet/topup` (instant credit, MVP) + `/api/wallet/stripe/checkout` (real Stripe Checkout session).
  - Google Auth: MOCK — accepts `email` in body; real verification enabled by setting `GOOGLE_CLIENT_ID`.

## Core Requirements
- 120 coins/min video call rate, 150-coin signup bonus, 50/50 model earnings split.
- Two-tab login (User/Admin). Users create accounts via Google (mock) or email/password.
- Admin panel to add/edit/delete models, view stats & user list.
- Model discovery wall (2-col mobile grid) with filters (For You / New / English / Turkish / Arabic / Russian / Portuguese).
- Model profile pages with pricing bento, gifts row, chat + video-call CTAs.
- Video call room with per-minute coin deduction, live timer, coin counter, mute/end/gift buttons, flying gift animation.
- Live streaming grid + "take private" flow at model's private price.
- 1:1 chat with gifting, text messages, auto-reply from model (mocked).
- First Impressions 10-sec speed match.
- Coin wallet with 4 packages (starter/popular/pro/whale).

## User Personas
- **Regular user (Male)** – Signs up, tops up coins, browses models, chats/gifts, starts video calls, joins live streams, takes private shows.
- **Model (Female)** – Represented as a catalog item; earnings tracked; managed by admin.
- **Admin** – Adds models, monitors platform stats, reviews users/earnings.

## Implemented (2026-02-05)
- ✅ Full backend REST API (auth, models, wallet, gifts, calls, messages, live, match, admin) with MongoDB seeds (1 admin + 1 demo user + 10 models).
- ✅ Frontend: `/login`, `/app/discover`, `/app/live`, `/app/match`, `/app/messages`, `/app/chat/:id`, `/app/model/:id`, `/app/wallet`, `/app/profile`, `/app/call/new/:id`, `/app/call/:id`, `/admin`.
- ✅ Bottom nav, glassmorphic top bar with coin balance.
- ✅ Stripe Checkout + Instant Test top-up buttons.
- ✅ Mocked Agora video call with real per-minute billing tick loop.
- ✅ Gift drawer with 6 gifts (rose/kiss/diamond/crown/rocket/castle).
- ✅ Testing agent verified all backend endpoints + all core frontend flows (login, filter, model profile, call, wallet, admin login).

## Test Credentials (see /app/memory/test_credentials.md)
- Admin: admin@gomeet.com / Admin@123
- Demo user: demo@gomeet.com / Demo@123 (~2150 coins)

## Prioritized Backlog

### P0 (needed for real launch)
- Wire real Agora RTC on frontend (agora-rtc-sdk-ng) + backend token generation using agora-token-builder.
- Google Identity Services on frontend + verify id_token on backend (`GOOGLE_CLIENT_ID`).
- Stripe webhook `/api/stripe/webhook` to credit coins on `checkout.session.completed` (currently instant credit).
- Model self-serve dashboard: model login, go-live toggle, private price setting, earnings view.

### P1 (growth)
- Photo/video upload for models (object storage integration).
- Push notifications for messages/gifts/calls.
- Reviews & ratings.
- Referral bonuses.

### P2 (polish)
- Multi-language i18n.
- KYC/age verification.
- Content moderation queue.

## Next Tasks
1. Ask user for Agora App ID + Certificate → wire real WebRTC.
2. Wire Google Identity Services on frontend for real Google sign-in.
3. Add Stripe webhook handler.
4. Build model dashboard/self-serve flow.
