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
- **Signup**: New users start at **0 coins** (was 150); must top up to place calls
- **Auth IP guard**: /auth/login, /model/auth/login, /auth/admin/login all reject blacklisted IPs / /24 subnets / ASNs.
- **IP blacklist system (Feb '26)**: Admin CRUD at /api/admin/ip_blocks; ip_lookup uses ip-api.com (returns country + ASN + isp + hosting/proxy flags). Admin panel has an "IP Blocks" tab (add/lookup/list/delete) plus a per-user 🚫 IP block quick action.
- **Weekly Leaderboard (Feb '26)**: /api/leaderboard/models + /users with `period` (daily/weekly/monthly/all). Frontend page at `/app/leaderboard` (top-3 gradient medals) + tile on Discover.
- **Super New Stars rail (Feb '26)**: /api/models/super_new_stars powers a horizontal rail on Messages showing newest models.
- **Unread messages UX (Feb '26)**: /messages/unread_count + auto-mark-read on GET /messages/{id}. Messages tab shows total unread badge; unread convs are bold with a pink pill count; read convs revert to normal weight.
- **Admin disable → auto-logout (Feb '26)**: `account_disabled` WS event + axios interceptor logs out on 403/'disabled'/'blocked' errors. Model / user is kicked to `/login` in real-time.
- **Warn button hits Notices tab (Feb '26)**: /admin/models/{id}/action `warn` now inserts into both `warnings` (audit) and `admin_messages` (Notices) so models see the warning immediately.
- **Warnings history (Feb '26)**: /api/admin/models/{id}/warnings + /api/admin/users/{id}/warnings; Admin model-history modal shows warnings section.
- **Real-time busy in chat (Feb '26)**: `_set_model_busy` now fans out `busy_state` to ALL connected users so chat headers refresh live (no page reload needed).
- **Gift panel centered (Feb '26)**: left-0 right-0 mx-auto max-w-[480px] — verified centered at both 420px and 900px viewports.
- **Admin user search (Feb '26)**: /api/admin/users?q= (backend) + client-side instant filter; rows now show last_ip + ASN + VPN/hosting flags.
- Country flag next to model name in the call header
- Call chip in chat timeline ("Video call · 3:24" or "Video call declined")
- User avatar upload w/ 512×512 client-side crop
- Model gifts breakdown tab, chargeback adjustments, admin stats with date filters, payout details fully visible, disabled login block, translations, live rooms, filters/flip/friend in call.

## Prioritized Backlog (P1 next)
- Publish filtered/flipped feed to remote (canvas.captureStream + Agora custom track)
- MediaPipe AR sticker filters (dog ears / sunglasses)
- Refactor server.py (~2900 lines) into `routers/` — auth, calls, live, messages, admin, ipblocks, leaderboard
- Cache is_ip_blocked with short TTL to save Mongo hits at scale
- Replace window.prompt() chargeback/IP-block flows with shadcn Dialog forms
- Cascade delete: model delete should sweep her warnings / admin_messages / gifts / calls
- User-side "warning notices" tab so warnings survive tab-close (currently only WS toast)

## Credentials
- Admin: `admin@gomeet.com` / `Admin@123`
- Demo user: `demo@gomeet.com` / `Demo@123`
- Models: `isil@gomeet.com`, `mally@gomeet.com`, `bebel@gomeet.com` — all `Model@123`
