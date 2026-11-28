# Deployment — https://audit-clue.creativate.tech

- Server: dedicated small EC2 (eu-central-1), Docker + Caddy (automatic TLS). Only ports 80/443 are open; no SSH, administration via AWS Systems Manager.
- Release: push a tag `vX.Y.Z` → GitHub Actions builds the image to GHCR → the `production` environment (reviewer approval) runs `deploy.sh` on the server via SSM.
- Secrets (`AUDIT_CLUE_TOKEN`, `GEMINI_API_KEY`, `VONAGE_*`, app logins) exist only in `/opt/audit-clue/.env` on the server. Never in GitHub, never in the image.
- State lives on the server in `/opt/audit-clue/{data,cache,state,logs}` (free data, PBC cache, evidence and drafts, logs), mounted into the container under `/app`. Create them owned by uid 1000 (`chown -R 1000:1000`), the image runs as the non-root `bun` user. One shared instance, so no transaction ID is ever requested twice from different laptops.
- Image: the root `Dockerfile` builds the web app and serves API + web on :8787. Try it locally:

  ```bash
  docker build -t audit-clue .
  docker run --rm -p 8787:8787 --env-file .env -v "$PWD/state:/app/state" audit-clue
  ```

- Server files: `compose.yaml` and `Caddyfile` here are the templates for `/opt/audit-clue/`; keep them in sync when the image changes.
