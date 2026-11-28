# Docling Extraction Sidecar (`services/docling`)

Persistent local Python extraction service using [IBM Docling](https://github.com/docling-project/docling) with tiered routing grounded in Practice dataset benchmarks (19 PDFs + 34 HTMLs, CPU).

This standalone tool reproduces the CPU benchmarks. For the workbench's GPU and CPU deployment, see the [evidence reader](../../apps/server/src/evidence/README.md).

## Quickstart

```bash
cd services/docling
uv venv .venv --python 3.13
uv pip install --python .venv/bin/python -e .          # Windows: .venv\Scripts\python.exe
DOCLING_PORT=8788 .venv/bin/python server.py          # exposes GET /health and POST /extract
.venv/bin/python extract_cli.py ../../data/practice/records/company/policy-exp.pdf --mode auto
```

## Measured Practice Benchmarks (CPU)

| Format & Engine                                | Median / Doc |  Mean / Doc |       Throughput | Notes                                                                    |
| :--------------------------------------------- | -----------: | ----------: | ---------------: | :----------------------------------------------------------------------- |
| PDF — Docling default (`do_ocr=True`)          |      14.57 s |     24.02 s |      0.04 docs/s | Full OCR + layout + TableFormer; ~1.6 GB peak RSS                        |
| PDF — Docling fast (`do_ocr=False`, tables ON) |   **4.38 s** |  **5.92 s** |  **0.17 docs/s** | **4.05x faster**, 100% identical chars on text-native PDFs, 18/18 tables |
| PDF — `pypdfium2` raw text                     |  **2.53 ms** | **3.07 ms** | **325.6 docs/s** | Instant verbatim quote backing for native-text PDFs                      |
| HTML — Docling -> Markdown                     |      36.0 ms |     37.5 ms |      26.7 docs/s | Clean Markdown tables                                                    |
| HTML — BeautifulSoup + `lxml`                  |   **7.0 ms** |  **8.1 ms** | **123.3 docs/s** | 4.6x faster plain text                                                   |

## Mode Routing

- `auto` (default): CSV native (`<1 ms`), HTML `lxml` (`~8 ms`), text-native PDF -> `docling_fast` (`do_ocr=False`, `~4.4 s`) + `pypdfium2` verbatim text, scanned PDF / `image/*` -> `docling_ocr`.
- `raw`: returns instant `pypdfium2` text for text-native PDFs (`~3 ms`) without ML inference.
- Security: binds to `127.0.0.1` only and refuses paths escaping `DOCLING_ALLOWED_ROOT` (defaults to repo root).
