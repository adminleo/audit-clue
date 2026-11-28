# Synthetic case preview

Run `bun run build` from the repository root, then `bun --no-env-file apps/server/src/preview/index.ts` on Linux.
Open `http://localhost:8787/` to inspect the two cases that the workbench detects in Testco Widgets’ invented ledger.
The preview regenerates its ledger, company records and graph in a private temporary directory on each start.
The sample viewer can browse cases, sources and test results. Actions that write decisions or contact external services are disabled.
Set `HOST=127.0.0.1` to bind only to loopback and `PORT` to change the port. Run `bun test apps/server/src/preview` for the HTTP regression tests.
