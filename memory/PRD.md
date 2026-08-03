# GoMeet - Video Call Coin App - Product Requirements

## Original Problem Statement
Build a video-call marketplace where **users** can (a) buy coin bundles, (b) video-call **models** at 120 coins/min, (c) gift coins in chat/on call, (d) watch **live broadcasts**, (e) take a live model **private**, and (f) sign in as user (Google/email) or **model** or **admin**. Includes chat/messaging, model profile browsing wall, "First Impressions" speed match. Model onboarding/KYC, Agora WebRTC video, Stripe Payments, WebSockets for notifications/chat.

## Personas
- **User (male)** — buys coins, calls models, gifts, watches lives
- **Model (female)** — KYC, goes live/online, receives calls & tips, earns 50%
- **Admin** — approves KYC, manages users/models, chargebacks, IP blacklist, tickets

## Feb-2026 iteration (reactivity + polish) — DONE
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
