# Accusations

The only code that talks to `/api/{dataset}/accuse` is `AccuseClient` in `accuse.ts`. A wrong accusation costs
points and is counted, so sending is closed by default and every send has to pass every gate below. Nothing in this
flow requests documents: requests go through the request buttons on the case trail (`PbcClient`), never through the sender.

## Switches

| Setting                     | Where                                           | Meaning                                                                                                   |
| --------------------------- | ----------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `AUDIT_CLUE_ENV=production` | server `.env` (`deploy/env.production.example`) | Only a production process can send. A laptop (`local`) shows the exact JSON as a preview and never sends. |
| `AUDIT_CLUE_ACCUSE=on`      | server `.env`, default `off`                    | The team has decided to send. Off means no send, whatever else is true.                                   |
| `AUDIT_CLUE_TOKEN`          | server `.env`                                   | The challenge token. Without it, no call is made.                                                         |

`AccuseClient` checks all three again itself before any network call, so even a bug in a caller cannot send from a
laptop or with the switch off.

## Gates (checked on every `POST /api/wb/drafts/:draft_id/accuse`)

| Gate       | Passes when                                                                                                                                                                       | Refused with              |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| production | `AUDIT_CLUE_ENV=production`                                                                                                                                                       | 403                       |
| switch     | `AUDIT_CLUE_ACCUSE=on`                                                                                                                                                            | 403                       |
| token      | `AUDIT_CLUE_TOKEN` is set                                                                                                                                                         | 403                       |
| proven     | the draft's latest proof check (audit trail) says **proven**; strong or insufficient never send                                                                                   | 409                       |
| stepup     | the user is an admin or auditor and confirmed **Freigeben** by phone for exactly this draft within 10 minutes; the approval is used up by the send (one approval, one accusation) | 403 for viewers, else 409 |
| documents  | at least one document is cited and every cited document came back from one of our requests                                                                                        | 409                       |
| payload    | name, employee ID, 1–100 ledger entries, 1–20 documents, reasoning 50–4000 characters                                                                                             | 409                       |
| staff      | name and employee ID are exactly the staff directory's entry for the draft's person                                                                                               | 409                       |

`GET` on the same route returns every gate with its reason, the exact JSON `/accuse` would receive and the draft's
`needs`. The case page shows **Send accusation** only when all gates pass; otherwise it lists what is missing, and on a
laptop it shows the JSON.

## What a send records

- `logs/{dataset}/accuse.jsonl`: every send, list, withdraw and refused attempt (who, draft, HTTP status, accusation ID).
- The hash-chained audit trail (`logs/{dataset}/audit-trail.jsonl`, checked with the server package's `verify-trail` script): the same events, with the
  payload of every send.
- The draft is marked `sent` with the server's answer.

Same accusation, same `Idempotency-Key` (hash of dataset and content): a resend is free and never a second accusation.
429 and 503 are retried after `Retry-After`; calls keep at least one second apart.

## Preparing cases before documents arrive

`bun run accuse:prepare -- --dataset final` turns the chosen cases (`state/<dataset>/the-20.json`: lead, pattern,
person or subject, planned first entry) into drafts in `state/<dataset>/drafts.json`:

- Name and employee ID come from the staff directory when the case already names a person. Subject cases (ghost
  employee, supplier schemes) stay without a person until the documents name who acted.
- The ledger entries come from the lead, with the planned entry first. The records files come from the lead's findings
  plus the scheme's policy and master files.
- No documents yet. `needs` holds the one planned request.
- The reasoning is decided in code from the lead's findings. Gemini only words it, and a sentence survives only if it
  cites those facts, adds no number and judges no one. Without Gemini (`--no-llm`), the facts are used as they are.

It makes no request and sends nothing.

## On the day

Drafts, requests and documents reach the production server like this:

- **Drafts:** the laptop prepares them and shares them with its team (`accuse:prepare --team-of <email>`,
  `audit_clue_teams.team_drafts`, see `teams/drafts.ts`). The production server shows the team's drafts on the case
  card and writes back only the proof verdict and the accusation status (sent with its ID, or withdrawn).
- **Requests and their responses:** they are shared through `audit_clue_requests` (#124). Whichever app sends the
  planned request, the production server pulls the response into its cache, so its documents count as received
  there. The documents themselves download on first view (not metered; the server needs the token for that).
- **Leads:** the production server runs detect on the same Final files. Detection is not fully deterministic today
  (two runs on one commit differ in a few example entries, scores and three revenue cut-off lead IDs), so drafts keep
  their own entries, person and planned request instead of pointing at a lead.

1. **Request:** send the one planned request per case from its step on the case trail (only once the budget is raised).
2. **Read:** the reader and attribution run on what came back; a subject case gets its person, name and employee ID.
3. **Cite:** add the received document IDs to the draft and run the proof check.
4. **Release:** if it says proven, an admin or auditor confirms **Freigeben** by phone.
5. **Send:** within 10 minutes, **Send accusation** appears. Sending uses up that approval.
6. **Withdraw:** a sent accusation is withdrawn through `AccuseClient.withdraw` (the ID is in `accuse.jsonl`).
