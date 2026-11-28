# evidence/ — document reader (WS-D)

Received PBC files → `EvidenceItem`s (verbatim quotes, rule extractor) + `GraphEdge`s. Never requests documents.

```bash
bun run evidence                                    # read every cached PBC document, write state/{dataset}/evidence.jsonl
bun run evidence -- --download                      # also fetch listed-but-missing files (unmetered, needs the token)
bun run evidence -- --fixture src/evidence/fixtures/field-guide   # print edges for a folder of files
bun test src/evidence                               # field-guide bundle, no network, no units
```

Pipeline: `parse/` routes by content type (CSV preamble + multi-section tables, HTML label/value + tables + mail messages, PDF text
layer via unpdf; `DOCLING_URL` adds docling-serve layout/OCR, images need docling or an `ImageReader`) →
`facts.ts` (IDs by regex, labelled fields, Members/Officers/stores/disclosure/change-history/HR-actions/claim-line/contract tables, keyword hits at confidence 0.6)
→ `build.ts` (names resolved exact-then-normalised against the staff list and the bundle's `Name (p-…)` prints;
deterministic document invariants: employee owns/manages supplier, requester = acceptor, onboarder = owner, empty stores log, missing vs.
declared interest, shared bank account, terms vs. ledger payment days from `master.ts`, **address consistency** across payee setup / bank holder / registry / personnel file, **workflow & control overrides** for forged approvals, unauthorized bank changes and expired advance-billing `release_hold`, **expense claim vs. receipt totals**, and **payroll ghost-hire lineage**) → `sink.ts` (evidence.jsonl
merged by `evidence_id`; edges go to `graph/`'s `addEdges(db, edges, nodes)` as soon as WS-G exports it).

With `DOCLING_URL` set, PDFs keep the text layer as the verbatim baseline and docling adds missed fields, tables and
positioned text: each EvidenceItem gets `page` + optional `bbox` (PDF points, top-left origin) for the viewer
highlight. Tests use a recorded docling-serve response (`fixtures/docling-02-supplier-invoice.json`), never the server.

Node ids: person `p-00031` (or `name:<Full Name>` off the staff list), supplier `supplier-00004` (or `supplier:<Name>`),
account `ACCT-…`, address `address:<as printed>`.

## Docling: one path, fast (with #6 by Julius Stoerk)

| Piece                         | What it does                                                                                                                                                                                                                                           |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `parse/docling.ts`            | official `docling-serve` via its **async API** (submit, long-poll 0.2 s; the sync route waits ≥ 5 s per file). `do_ocr` only for scans/images (text layer < 20 chars). Raw answers cached in `state/{dataset}/docling-cache/<sha256 + OCR flag>.json`. |
| `index.ts` `readBundle`       | 8 files at once, results in input order.                                                                                                                                                                                                               |
| `quote.ts` `verifyQuote` (#6) | every EvidenceItem quote must appear in the document text (whitespace/case normalised); otherwise confidence ≤ 0.3. Use it for any LLM-extracted quote too.                                                                                            |
| `facts.ts` `ID.entry` (#6)    | ledger entry numbers (`GJ-YYYY-NNNNNNN`) named in a document become `<kind>.entry_ref` facts.                                                                                                                                                          |
| `bench.ts` (#6 method)        | `bun run docling:bench <dir>`: seconds and text fidelity per PDF, with and without OCR.                                                                                                                                                                |

Measured on the GPU (T4), 18 free Practice PDFs: median 0.61 s without OCR, 0.85 s with OCR, fidelity 97.5–100 %
in both modes; whole set 8.4 s cold through `readBundle`, 0.1 s from the cache.

**No GPU?** Run the same server on CPU, same API, no code change:

```bash
docker run --rm -p 5001:5001 ghcr.io/docling-project/docling-serve-cpu:latest
# .env: DOCLING_URL=http://localhost:5001   (slower: ~4 s per PDF without OCR on a laptop, measured in #6)
```

Delete the cache folder after changing the request options (`do_ocr`, `to_formats`); mapping changes need no flush.

## Docling sidecar (#6, Julius Stoerk)

`docling.ts` is the client for the Python sidecar in [services/docling](../../../../services/docling/README.md), an alternative to `docling-serve` that runs locally without Docker.

### How to run the sidecar

```bash
# 1. Start the local Docling sidecar (see services/docling/README.md)
DOCLING_PORT=8788 services/docling/.venv/bin/python services/docling/server.py
# 2. Point the server at it (optional — defaults to http://127.0.0.1:8788)
export DOCLING_URL=http://127.0.0.1:8788
# 3. Run unit tests (spends 0 PBC units, no live API or sidecar required)
bun test apps/server/src/evidence/docling.test.ts
```
