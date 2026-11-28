# Evaluation Benchmark (`apps/server/src/benchmark/`)

Reproducible two-part evaluation harness for measuring detector, document-invariant, and planner performance before spending live units on the Final.

## Benchmarks

1. **Seeded Synthetic Companies (`generator.ts` + `oracle.ts`)**
   - Generates deterministic companies (`DEFAULT_PROFILES`: seeds `101`, `202`, `303`) with **varied fiscal year-ends** (`2025-12-31`, `2025-06-30`, `2026-03-31`) and **varied thresholds** (`POL-EXP` `$500 / $750 / $350`, `POL-PROC` `$25k / $15k / $40k`, payment terms `30 / 45 / 15 days`).
   - Plants **5 solo schemes** (`P1`, `P2`, `P3`, `P5`, `P13`), **2 colluding pairs** (`4` additional culprits: procurement+AP and sales+billing cutoff), and **7 innocent look-alikes** (`corrected_duplicate`, `split_delivery`, `shared_household`, `valid_delegation`, `clean_expense`, `active_advance_billing`, `approved_rehire`).
   - **Sealed hidden evidence (`HiddenOracle`):** runs start with free records only; calling `oracle.request(txId, reason)` reveals that entry's supporting bundle and consumes 1 simulated unit. `AnswerKey` stays strictly inside the evaluator.

2. **Practice Cache Replay (`practice.ts` + `PracticeCacheOracle`)**
   - Replays free Practice records (`ledger.csv.gz` + `records.zip`) against an existing local PBC cache without making network calls or spending live units.
   - Reports exact **cache coverage** (`cachedHits / proposedEntries`) and **evidence found per request** (`total`, `supporting`, `refuting`, `graphEdges`).
   - Computes culprit precision & recall **only** when independently verified labels are passed via `--labels <path>`; otherwise reports `null`.

## How to run

```bash
bun test apps/server/src/benchmark
bun run apps/server/src/benchmark/cli.ts
bun run apps/server/src/benchmark/cli.ts --budget 25 --practice-data ./data/practice/raw --practice-cache ./cache/practice
```
