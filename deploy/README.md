# Deployment — https://audit-clue.creativate.tech

- Server: dedicated small EC2 (eu-central-1), Docker + Caddy (automatic TLS). Only ports 80/443 are open; no SSH, administration via AWS Systems Manager.
- Release: push a tag `vX.Y.Z` → GitHub Actions builds the image to GHCR → the `production` environment (reviewer approval) runs `deploy.sh` on the server via SSM.
- Secrets (`AUDIT_CLUE_TOKEN`, `GEMINI_API_KEY`, `VONAGE_*`, app logins) exist only in `/opt/audit-clue/.env` on the server. Never in GitHub, never in the image.
- State (PBC cache, logs, evidence, drafts) lives in `/opt/audit-clue/state` on the server: one shared instance, so no transaction ID is ever requested twice from different laptops.
- Still open before the first release: a `Dockerfile` (Bun: `bun run build && bun run start` serves API + web on :8787) and the `app` service in the server's `compose.yaml` (template in this folder; set the reverse proxy to `app:8787`).
