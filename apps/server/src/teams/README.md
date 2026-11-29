# teams: teams and the datasets they share

A signed-in user creates a team (it gets a 6-letter join code) or joins one with the code; one team per user. A team member can upload a dataset that the browser processed (ledger, record tables, documents as Markdown, source info). It is stored in ClickHouse Cloud and listed for everyone in the team once it is fully stored. Every route needs a session (not admin-only); the web side is `apps/web/src/team.ts` and `apps/web/src/datasets/team.ts`.

| Method & path                           | What                                                                                                                                                                                                                        |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/team`                         | `{team: Team \| null}`, `Team = {team_id, name, code, owner_id, created_at, members: {user_id, name, email, joined_at, owner}[]}`                                                                                           |
| `POST /api/team {name}`                 | 201 `{team}`; name trimmed, 2–60 characters; 409 when already in a team                                                                                                                                                     |
| `POST /api/team/join {code}`            | 200 `{team}`; code in any case, spaces and dashes ignored; 404 "No team has this code."; 409 already in a team; 429 after 10 wrong codes per user per hour (`JOIN_LIMIT`, in memory)                                        |
| `POST /api/team/leave`                  | 200 `{team: null}`. The owner leaving gives ownership to the earliest-joined member left. The last member leaving dissolves the team and deletes its datasets from ClickHouse first (502 and nothing changes if that fails) |
| `GET /api/team/datasets`                | `{datasets: TeamDataset[]}` newest first; 403 "Join a team first."; 503 without ClickHouse                                                                                                                                  |
| `POST /api/team/datasets`               | multipart `meta` (JSON), `ledger` (gzip CSV file, iff `meta.ledger` is not null), `tables` (JSON), `documents` (JSON) → 201 `{dataset}`; 400 invalid; 502 with ClickHouse's reason (what was written is deleted)            |
| `DELETE /api/team/datasets/:dataset_id` | 200 `{ok: true}`; the uploader or the team owner only (403), the dataset must be in the caller's team (404)                                                                                                                 |

`TeamDataset = {dataset_id, name, created_at, created_by: {user_id, name}, rows, tables, documents, bytes, sources, checks}`. `rows` is the number of ledger lines stored, `tables` the record tables, `bytes` the uploaded ledger file plus the byte length of the tables and documents JSON. `checks` are the ledger's checks followed by the dataset's own, each shown once.

## Where things live

- **Teams:** `state/auth.sqlite` (`teams`, `team_members` with `user_id` as primary key, so one team per user). Store methods are in `auth/store.ts`: `teamOf`, `team`, `createTeam`, `joinTeam`, `leaveTeam`. Team events go to the sign-in log (`team_created`, `team_joined`, `team_left`, `team_owner_changed`, `team_dissolved`, `team_join_failed`, `team_join_limited`, `team_dataset_added`, `team_dataset_failed`, `team_dataset_deleted`, `team_data_deleted`); the join code is never logged.
- **Datasets:** ClickHouse Cloud database `audit_clue_teams`, one for every environment (`env` is a column). Tables `datasets`, `ledger_lines`, `record_tables`, `documents`, all MergeTree with `team_id` first in `ORDER BY`, created once per process (`datasets.ts`). Write order: ledger lines (the uploaded gzip CSV is sent as it is, `Content-Encoding: gzip`, parsed by ClickHouse), record tables, documents, then the `datasets` row, so a dataset is listed only when complete. A failed write deletes what was written for that `dataset_id`. Deleting uses lightweight `DELETE … WHERE team_id = {team_id:String} [AND dataset_id = {dataset_id:String}]` on all four tables. Every value is a bound query parameter or row data, never SQL text.

## Run

Set `CLICKHOUSE_URL`, `CLICKHOUSE_USER`, `CLICKHOUSE_PASSWORD` in `.env` (the same service the evaluation history uses); without them teams work and the dataset routes answer 503. `bun run dev` serves the routes; the preview build (no accounts) does not mount them. `AUDIT_CLUE_ENV` is stored with each dataset (default `development`).

## Tests

`bun test apps/server/src/teams` runs offline: the team store on a temp SQLite (create, join, leave, ownership transfer, dissolve, code alphabet and uniqueness), the routes (join rate limit, access, delete rights, dissolve cleanup) and the dataset module against a fake ClickHouse HTTP layer (`fake-cloud.ts`) that checks bound parameters, the gzip header, write order and cleanup. Nothing calls the real service.
