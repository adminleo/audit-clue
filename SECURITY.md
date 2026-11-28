# Security

## Reporting

Please report vulnerabilities privately to the maintainers through a GitHub security advisory on this repository, not in a public issue.

## How the app is protected

- **Login with two factors.** Password (or passkey) plus a Vonage Verify code. Sessions are random tokens stored hashed, sent as `HttpOnly`, `SameSite=Strict` cookies (`Secure` outside local development).
- **Everything behind the session.** Every `/api` route except login, logout and the data-free `/api/health` requires an active session; admin routes also require the admin role. The metered document API (`/api/pbc`) and accusations are never reachable without a login, and accusations need a second factor bound to the specific draft.
- **No secrets in the repository.** Keys and tokens live only in the runtime `.env` (gitignored). `.env.example` lists names without values.
- **Untrusted content.** Documents, records and third-party figures are treated as data: SVG figures are served with a restrictive Content-Security-Policy; file paths are resolved inside their own directory only.
- **Least privilege in deployment.** The container runs as a non-root user; GitHub Actions use pinned commit SHAs and read-only default permissions; cloud access for the team is limited to what each person needs.

## Scanning

- [Aikido](https://www.aikido.dev/) on the repository (code, dependencies, secrets, infrastructure-as-code).
- Locally before merging: `bun audit` (dependencies), `gitleaks git` (secrets across the full history), `trivy fs --scanners vuln,secret,misconfig .`.
