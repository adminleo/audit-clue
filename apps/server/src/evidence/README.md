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
