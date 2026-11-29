# teams: teams and the datasets they share

A signed-in user creates a team (it gets a 6-letter join code) or joins one with the code; one team per person. A team member can upload a dataset that the browser processed (ledger, record tables, documents as Markdown, source info). It is stored in ClickHouse Cloud and listed for everyone in the team once it is fully stored. Every route needs a session (not admin-only); the web side is `apps/web/src/team.ts` and `apps/web/src/datasets/team.ts`.

**Teams live in ClickHouse, not in the local account database.** Every local dev server has its own accounts (`state/auth.sqlite`), but they share one ClickHouse service, so a team made on one server can be joined from another. A member is identified by **email** (lower-cased), never by a local user id. The SQLite only keeps the sign-in log (`store.log`) for team events.

| Method & path                           | What                                                                                                                                                                                                                                        |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/team`                         | `{team: Team \| null}`, `Team = {team_id, name, code, created_at, owner_email, members: {email, name, joined_at, owner}[]}` (members ordered by `joined_at`)                                                                                |
| `POST /api/team {name}`                 | 201 `{team}`; name trimmed, 2–60 characters; 409 when already in a team                                                                                                                                                                     |
| `POST /api/team/join {code}`            | 200 `{team}`; code in any case, spaces and dashes ignored; 404 "No team has this code."; 409 already in a team; 429 after 10 wrong codes per email per hour (`JOIN_LIMIT`, in memory, per server)                                           |
| `POST /api/team/leave`                  | 200 `{team: null}`. The last member leaving dissolves the team: its datasets (all four dataset tables) and the team row are deleted first, the membership last, so a failure (502) leaves the person a member and the leave can be repeated |
| `GET /api/team/datasets`                | `{datasets: TeamDataset[]}` newest first; 403 "Join a team first."                                                                                                                                                                          |
| `POST /api/team/datasets`               | multipart `meta` (JSON), `ledger` (gzip CSV file, iff `meta.ledger` is not null), `tables` (JSON), `documents` (JSON) → 201 `{dataset}`; 400 invalid; 502 with ClickHouse's reason (what was written is deleted)                            |
| `DELETE /api/team/datasets/:dataset_id` | 200 `{ok: true}`; the uploader or the current team owner only (403), the dataset must be in the caller's team (404)                                                                                                                         |

Without ClickHouse configured, **every** `/api/team*` route answers 503 "Teams need ClickHouse; it is not configured on this server." (after the login check).

`TeamDataset = {dataset_id, name, created_at, created_by: {email, name}, rows, tables, documents, bytes, sources, checks}`. `rows` is the number of ledger lines stored, `tables` the record tables, `bytes` the uploaded ledger file plus the byte length of the tables and documents JSON. `checks` are the ledger's checks followed by the dataset's own, each shown once.

## Where things live

All in ClickHouse Cloud database `audit_clue_teams`, one for every environment and every local server (`datasets.env` records which). Tables are MergeTree with `team_id` first in `ORDER BY`, created once per client with `IF NOT EXISTS` (`schema.ts`).

- `teams` (`team_id`, `name`, `code`, `created_at`), `team_members` (`team_id`, `email`, `name`, `joined_at`): `teams.ts`.
- `datasets`, `ledger_lines`, `record_tables`, `documents`: `datasets.ts`. `datasets.created_by` is the uploader's email, `created_by_name` their name. Write order: ledger lines (the uploaded gzip CSV is sent as it is, `Content-Encoding: gzip`, parsed by ClickHouse), record tables, documents, then the `datasets` row, so a dataset is listed only when complete. A failed write deletes what was written for that `dataset_id`.
- **No stored owner.** The owner is the member with the earliest `joined_at` (ties: the smallest email). The creator joins first, so they own the team; when they leave, ownership passes to the next member by itself. Deleting a dataset needs the uploader's email or the current owner's.
- **One team per email, one use per code:** both are checked before the insert (`SELECT team_id FROM team_members WHERE email = {email:String}`, and the code against `teams`). **Races are not guarded**: two people creating or joining in the same instant could slip through. That is accepted for a small trusted team.
- A membership whose team row is gone (a dissolve that stopped before its last step) is dropped the next time that person's team is read, so nobody stays stuck.
- Leaving is a lightweight `DELETE FROM team_members WHERE team_id = … AND email = …`; deleting datasets is `DELETE FROM <table> WHERE team_id = {team_id:String} [AND dataset_id = {dataset_id:String}]`. Reads use `select_sequential_consistency=1` so they see a write that just finished.
- Every statement's text is constant (`SQL` in `teams.ts`); every value is a bound query parameter or JSONEachRow data. Team events are written to the local sign-in log (`team_created`, `team_joined`, `team_left`, `team_owner_changed`, `team_dissolved`, `team_data_deleted`, `team_join_failed`, `team_join_limited`, `team_dataset_added`, `team_dataset_failed`, `team_dataset_deleted`); the join code is never logged.

## Opening a dataset in the Analyst (`open.ts`)

The browser keeps the dataset it has open in the `audit_clue_dataset` cookie as `local-team-<dataset_id>`; every workbench request then works on it (`openDatasetOf` in `api/app.ts`; `?dataset=` wins, admin and benchmark routes never follow the cookie). On each request the caller must be in the team that shares it (403 otherwise; checked against ClickHouse, cached a minute per person and dataset). The first open copies it into `data/local-team-<dataset_id>/` in the free data's layout: `raw/ledger.csv.gz` exported by ClickHouse in the free ledger's columns (by the roles the browser found, stored as `ledger_roles`; dates month/day/year, lines without a readable date left out, line numbers and line IDs made up when the file had none), each record table as its CSV under `records/` (a folder every archive path shares is dropped), and each document as `<path>.md`. From there the ingest, detectors and graph run as on the free data; it is a local dataset, so nothing ever reaches the Audit Clue API. A ledger without an entry number, posting date, account, debit or credit column answers 409 with the missing names. chDB holds one data directory per process, so every dataset's chDB runs in its own child process (`db-process.ts`). A deleted dataset's copy stays on disk but no longer opens.

## Run

Set `CLICKHOUSE_URL`, `CLICKHOUSE_USER`, `CLICKHOUSE_PASSWORD` in `.env` (the same service the evaluation history uses). `bun run dev` serves the routes; the preview build (no accounts) does not mount them. `AUDIT_CLUE_ENV` is stored with each dataset (default `development`).

## Tests

`bun test apps/server/src/teams` runs offline against `fake-cloud.ts`, a small in-memory model of the six tables behind the real `Cloud` HTTP interface (it answers only the statements the code sends; anything else is an error). `teams.test.ts` covers create, join, leave, ownership by earliest join, dissolve, one team per email and the code alphabet. `routes.test.ts` covers the routes, including two route instances ("servers" with separate accounts) sharing one fake ClickHouse. `datasets.test.ts` covers bound parameters, the gzip header, write order and cleanup. Nothing calls the real service.
