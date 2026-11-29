## Environments

|                            | Dev                           | Prod                                                                         |
| -------------------------- | ----------------------------- | ---------------------------------------------------------------------------- |
| Where                      | your laptop, `bun run dev`    | EC2 `audit-clue-prod`, `https://audit-clue.creativate.tech`                  |
| `AUDIT_CLUE_ENV`           | `local` (root `.env.example`) | `production` (`deploy/env.production.example` → `/opt/audit-clue/.env`)      |
| 2FA                        | mock allowed                  | real Vonage only                                                             |
| ClickHouse Cloud databases | `audit_clue_dev_<dataset>`    | `audit_clue_<dataset>`                                                       |
| Release                    | —                             | tag `vX.Y.Z` on main → build → approve → SSM rollout                         |
| Accusations                | preview of the JSON only      | `AUDIT_CLUE_ACCUSE=on` + token + all gates (`apps/server/src/pbc/ACCUSE.md`) |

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

## Local pull request previews

1. On the review machine, start Docker with Linux containers. Install Bun, Git (2.38+), and GitHub CLI in the same shell. Check `docker info` and `gh auth status`. The GitHub account needs read access to Actions artifacts in `adminleo/audit-clue`.
2. From a trusted checkout containing the preview tools, run `bun run preview:watch`. On Windows use the native Bun, GitHub CLI and Docker CLI together. The dashboard itself uses Bun built-ins.
3. Open [localhost:8790](http://localhost:8790). Select a PR or `main`, then **Open website**. Each target has its own browser origin. The dashboard checks GitHub every minute while the process is running. It keeps the last working build accessible during updates and shows both the running SHA and the current head. A visible website tab checks for updates every 20 seconds and when you return to it. When the same target gets a new commit, the tab renews its sample session and reloads your current URL. If you select another PR, open it from the dashboard.
4. By default Docker builds the selected GitHub revision on this machine. For an older revision that lacks the sample viewer, the watcher merges it with the checkout containing preview support in a temporary Git repository. That build can include changes from the local baseline. The dashboard reports merge conflicts. Closing the selected PR returns it to `main`.
5. A maintainer can optionally copy [the Actions workflow](local-preview/preview.yml) to `.github/workflows/preview.yml` on `main` to build and smoke-test on GitHub. The watcher downloads a passing artifact when available. These PR artifacts use GitHub's test merge with the target branch. The SHA shown is the PR **head** under review. Failed builds appear in the dashboard, and expired artifacts can be rebuilt locally.

The sample contains 59 invented journal entries and four employees. Open `/preview` to enter as a read-only viewer. Each new instance seeds its own temporary chDB database. Containers have no network or host mounts. The dashboard passes only the selected label and revision as `AUDIT_PREVIEW_LABEL` and `AUDIT_PREVIEW_SHA`. Stop the watcher with Ctrl+C.
