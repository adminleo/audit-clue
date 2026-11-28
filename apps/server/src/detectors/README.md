# Free-record investigation leads

`bun run detect` runs every detector into one `leads.json`: the v0 controls (`v0.ts`, `reconciliation.ts`), the 13 switchable v1 rules (`v1.ts`, including `expense_near_limit`, `payroll_peer_outlier` and `year_end_reclass`) and the peer anomaly model (`anomaly.ts`). Each signal keeps its `detector_id`. Leads are merged per person and pattern (noisy-OR score; an anomaly folds into the person's pattern lead), and candidate entries are ranked by expected value, higher when the same entry is a candidate for several people. `memo.ts` rewrites memos into the wording the v1 rules read, so a company that words its memos differently is still covered. `runAllDetectors(ds, db, recordsDir, switches)` switches families (`v0`, `v1` or single v1 rules, `anomaly`) off.

The first dataset load generates leads. Run `bun run detect` with the server stopped to refresh them explicitly.
The expense rule reads the second-approval threshold from the company's expense policy. Delegations are checked against the entry's date, action and any recorded cap.
The payments rule compares supplier and invoice references, cash movements, billed amounts and linked refunds. Its proposed document request asks about legitimate instalments and distinct obligations.
The sales rule looks either side of a financial-year trial balance's closing date. It pairs a credit to an explicitly referenced sale, or to a single sale for the same customer and exact amount; a bare financial year uses 31 December.
Every lead names a ledger participant whose role must be verified. Run `bun test apps/server/src/detectors` from the repository root for offline regression checks.
