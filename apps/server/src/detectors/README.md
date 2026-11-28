# Free-record investigation leads

The first dataset load generates leads. Run `bun run detect` with the server stopped to refresh them explicitly.
The expense rule reads the second-approval threshold from the company's expense policy. Delegations are checked against the entry's date, action and any recorded cap.
The payments rule compares supplier and invoice references, cash movements, billed amounts and linked refunds. Its proposed document request asks about legitimate instalments and distinct obligations.
The sales rule looks either side of a financial-year trial balance's closing date. It pairs a credit to an explicitly referenced sale, or to a single sale for the same customer and exact amount; a bare financial year uses 31 December.
Every lead names a ledger participant whose role must be verified. Run `bun test apps/server/src/detectors` from the repository root for offline regression checks.
