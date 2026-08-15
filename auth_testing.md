# Emergent Auth Testing Playbook (GoMeet)

Copied from integration_playbook_expert_v2 response — used for verifying the
Google/Gmail login flow.

## Flow
1. Login button on `/login` → redirects to
   `https://auth.emergentagent.com/?redirect=<origin>/app/auth/callback`
2. User authenticates with Google → returns to
   `<origin>/app/auth/callback#session_id=<uuid>`
3. Frontend `AuthCallback.jsx` reads `session_id` from `useLocation().hash`,
   POSTs `{ session_id }` to `/api/auth/emergent/session`.
4. Backend calls `https://demobackend.emergentagent.com/auth/v1/env/oauth/session-data`
   with header `X-Session-ID: <id>`, receives `{id, email, name, picture, session_token}`.
5. Backend upserts the user in `db.users` (linked by email if returning),
   generates our own JWT (matches existing /auth/google path), returns
   `{ token, user }`.
6. Frontend stores JWT (existing `setSession`), navigates to `/app/discover`.

## Curl smoke test
Requires a REAL `session_id` from a real Google sign-in. Cannot mock — the
Emergent auth endpoint validates the session server-side.

```bash
curl -X POST "$API_URL/api/auth/emergent/session" \
  -H "Content-Type: application/json" \
  -d '{"session_id": "REAL_SESSION_ID_FROM_HASH"}'
```

## Manual test steps
1. Open `/login` on the deployed app.
2. Click **Continue with Google** → complete Google flow.
3. Land on `/app/discover` with your real Google name + picture.
4. Log out → sign in again with same Google → same user account (linked by email).

## Notes
- Existing email/password + admin login remain functional; Emergent Auth is
  purely additive for user accounts.
- Not used for MODELS (they use the model login form).
- Test accounts: do NOT store passwords for Google-auth users. Just record the
  email of any Google test identity used.
