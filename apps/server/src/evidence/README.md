# Evidence Extraction (`apps/server/src/evidence`)

Tiered document extraction client pairing in-process CSV/HTML parsing with the persistent [Docling sidecar](../../../../services/docling/README.md) for PDFs and images, plus deterministic verbatim quote verification (`verifyQuote`).

## How to run

```bash
# 1. Start the local Docling sidecar (see services/docling/README.md)
DOCLING_PORT=8788 services/docling/.venv/bin/python services/docling/server.py
# 2. Point the server at it (optional — defaults to http://127.0.0.1:8788)
export DOCLING_URL=http://127.0.0.1:8788
# 3. Run unit tests (spends 0 PBC units, no live API or sidecar required)
bun test apps/server/src/evidence/docling.test.ts
```
