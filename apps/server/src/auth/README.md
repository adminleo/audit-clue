# auth: login, second factor, accusation step-up

Users, sessions and passkeys live in `state/auth.sqlite` (bun:sqlite). Every `/api` route except `/api/auth/*` needs a session.

## Flows

- **Operator at a laptop: passkey.** "Use passkey" on the login page (Touch ID, Face ID, device PIN). Once a user has a passkey, their password no longer logs them in. A passkey login needs no phone confirmation unless `AUTH_PASSKEY_2FA=on`. Add a passkey on the Users page ("Your passkeys", every role). Lost device: `bun run user:clear-passkeys <email>`.
- **Password login.** Password, then the Vonage second factor (always).
- **Second factor: one Vonage Verify v2 request per challenge** runs the chain in `VONAGE_WORKFLOW`, e.g. `whatsapp_interactive,sms,voice`. The phone first gets a WhatsApp message to tap "Yes". If nobody answers within `VONAGE_CHANNEL_TIMEOUT` seconds, an SMS code follows, then a voice call. The default is `sms`, so nothing breaks without WhatsApp setup. The WhatsApp message is generic. What exactly is being approved is shown on our screen.
- **Tap to approve.** Vonage reports the tap to `POST /api/auth/vonage/callback`, signed with a JWT (HS256, `VONAGE_SIGNATURE_SECRET`, `payload_hash` = SHA-256 of the body, `iat` at most 5 minutes old). The browser polls our own `GET /api/auth/challenge/:id` every 1.5 s, never Vonage. A typed SMS/voice code goes to `POST /api/auth/verify`. The first answer wins, and a decided challenge never changes again.
- **Accusation step-up.** On a `ready` draft, the Accusations page shows what is being released (person, entries, documents, neighbours cleared). "Freigeben" calls `POST /api/auth/stepup {draft_id}`, which needs the role admin or auditor. It also needs the draft's last proof check in the audit trail to say "proven" (`draftProven` hook, `latestVerdicts` in review/proof.ts), otherwise 409. That starts the same chain, bound to exactly that draft. `GET /api/auth/stepup/:draft_id` says whether the logged-in user holds an approval for that draft that is at most 10 minutes old and unused. The sender (not built yet) must call `AuthStore.consumeStepUp(userId, draftId)`, which uses the approval once. Sending stays disabled in the UI until the sender exists.

- **Self-signup (`/signup`).** The form asks for name, email, organisation/team, mobile number, passkey or password, and the required consent to terms and privacy (`/legal`). The server stores the consent time and the text version `CONSENT_VERSION`. The phone is confirmed with the same Vonage chain before anything becomes a user. The account then waits as `pending`: its login is refused with a clear message, and it never gets a session. An admin approves it on the Users page with a role (viewer/auditor/admin) or rejects it. Every step is logged in the sign-in log (`signup_started`, `signup_pending`, `signup_approved`, `signup_rejected`, `signup_limited`, `signup_duplicate`). Limits: 5 signups per IP and 3 per phone per hour. A taken email gets exactly the same answers and creates nothing. Signup records are deleted after a day. Existing users were migrated as `active` (or `disabled` if they had been switched off).
- **Limits** (`limits.ts`, in memory, one instance):
  - 20 requests per minute per IP on login, code check and passkey login.
  - 5 failed passwords in 15 minutes lock that email for 15 minutes. A locked email gets the same "email or password is wrong" answer, even with the right password, and unknown emails lock the same way.
  - 5 Vonage Verify requests per user per hour (login and step-up together). A Verify request starts only after the first factor passed and the limits allow it.
  - Every limit hit is written to the sign-in log (`rate_limited`, `login_locked`, `2fa_limited`).

## Setup

- Local: `VONAGE_MODE=mock` (only with `AUDIT_CLUE_ENV=local`). The code is printed to the server log. With `whatsapp_interactive` in the workflow, the page shows "Simulate tap Yes/No" (`POST /api/auth/mock/tap`, mock only). Passkeys work on `http://localhost:5173` with no extra settings.
- Real Vonage: calls go through the official Vonage Node SDK (`@vonage/verify2`, `@vonage/auth`). Its Verify v2 client signs with an application JWT, so even SMS-only needs a Vonage application: Dashboard → Applications → Create → "Generate public and private key". Set `VONAGE_APPLICATION_ID` and `VONAGE_PRIVATE_KEY_PATH` (the downloaded `private.key`, kept outside the repo). `VONAGE_API_KEY`/`VONAGE_API_SECRET` are optional.
- Real WhatsApp tap: the same application with the Verify capability on. Set its status URL to `https://<public host>/api/auth/vonage/callback`, and set `VONAGE_SIGNATURE_SECRET`. WhatsApp needs a WhatsApp Business Account linked in Vonage. **Callbacks need a public URL:** the deployed server, or a tunnel to `:8787` locally. Without callbacks, the SMS/voice fallback still works by typed code.
- Production behind Caddy: `AUTH_TRUST_PROXY=on`, otherwise every client counts as the proxy's IP. Without it, `X-Forwarded-For` is ignored, so nobody can spoof their IP.
- Passkeys in production: set `AUTH_RP_ID` to the domain (e.g. `audit.example.org`) and `AUTH_ORIGIN` to the exact origin (`https://audit.example.org`).

## Tests

`bun test apps/server/src/auth` runs without network. It covers signed callbacks (approve, reject, wrong draft, expired, bad or stale signature), step-up freshness and single use, and WebAuthn registration and login against a software authenticator (challenge single use, counter regression, wrong origin).
