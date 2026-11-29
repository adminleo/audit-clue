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

| Gate       | Passes when                                                                                                                                                                                                                | Refused with |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ |
| production | `AUDIT_CLUE_ENV=production`                                                                                                                                                                                                | 403          |
| challenge  | the dataset is the challenge's `practice` or `final`; a team or local dataset (`local-*`) has no /accuse, its accusations stay previews, and the client refuses it too                                                     | 403          |
| switch     | `AUDIT_CLUE_ACCUSE=on`                                                                                                                                                                                                     | 403          |
| token      | `AUDIT_CLUE_TOKEN` is set                                                                                                                                                                                                  | 403          |
| proven     | the draft's latest proof check (audit trail) says **proven**; strong or insufficient never send                                                                                                                            | 409          |
| role       | the user is an admin or auditor; the case page asks once more in a dialog (person, entries, documents) before it sends. No phone step-up since v1.7 (Leo's decision); who sent it is in `accuse.jsonl` and the audit trail | 403          |
| documents  | at least one document is cited and every cited document came back from one of our requests                                                                                                                                 | 409          |
| payload    | name, employee ID, 1–100 ledger entries, 1–20 documents, reasoning 50–4000 characters                                                                                                                                      | 409          |
| staff      | name and employee ID are exactly the staff directory's entry for the draft's person                                                                                                                                        | 409          |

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

## Drafts appear by themselves (v1.7)

Every person on the Analyst list (in its order, by suspicion) who has no draft yet gets one on the server as soon as
the list or a case loads (`review/auto-drafts.ts`): their strongest lead, the same content `accuse:prepare` writes
(below). The planned entry prefers one already requested, so documents already on the server are picked up at once.
Drafts start as plain facts; with a Gemini key the server words them in the background (only the reasoning
changes). No request, no units. Team drafts keep precedence: a person, lead or draft ID they cover gets no automatic
draft, and the team's copy wins over the server's own with the same ID.

## Preparing cases before documents arrive (optional, from a laptop)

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

Proof and accusations run on the production server, never on a laptop; nothing is copied by hand.
Token, Final budget and `AUDIT_CLUE_ACCUSE=on` go into the server's `.env` only when Leo says so
(`deploy/env.production.example` keeps them commented and empty). Drafts, requests and documents get there like this:

- **Drafts:** the production server drafts every Analyst case itself (above). A laptop may also prepare drafts and
  share them with its team (`accuse:prepare --team-of <email>`, `audit_clue_teams.team_drafts`, see
  `teams/drafts.ts`). The production server shows the team's drafts on the case
  card and writes back the documents a draft picked up, the proof verdict and the accusation status (sent with its
  ID, or withdrawn); never documents or the token.
- **Requests:** one planned entry per draft (`needs`). Whoever sends it (the production server, or a teammate's app),
  it goes through the team's request log `audit_clue_requests` (#124), so every app sees it and nothing is requested
  twice. The production server pulls the response into its cache and downloads the documents (not metered).
- **Pick-up:** when a draft's planned entry is in the cache, the draft takes that response's document IDs; a subject
  case takes the person the documents name, with the staff directory's name and employee number; then the proof
  check runs and the result goes to the team table (`review/pickup.ts`). Once it cites documents, nothing changes it
  automatically any more.
- **Leads:** the production server runs detect on the same Final files. Detection is not fully deterministic today
  (two runs on one commit differ in a few example entries, scores and three revenue cut-off lead IDs), so drafts keep
  their own entries, person and planned request instead of pointing at a lead.

1. **Request:** the one planned entry per draft, in the shared order (engine order), from the case trail or a teammate's app, only once the budget is raised.
2. **Pick-up:** the draft takes the documents (and, for a subject case, the person) and the proof check runs by itself.
3. **Send:** if it says proven and every gate passes, **Send accusation** appears at the bottom of the case; an admin
   or auditor confirms the dialog (person, entries, documents) and it is sent.
4. **Withdraw:** a sent accusation is withdrawn through `AccuseClient.withdraw` (the ID is in `accuse.jsonl`).
