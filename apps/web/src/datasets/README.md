# datasets/ — bring a company's raw files in (in the browser)

Anyone signed in opens **Datasets** (`/app/datasets`), drops files, watches them being read, confirms, names, and
saves. Reading runs in this browser: the dropped files are never uploaded, nothing calls the Audit Clue service, no
request units are spent. In a team (Account → Team) the processed result is shared with it (`team.ts` →
`POST /api/team/datasets`, stored in ClickHouse by `apps/server/src/teams`); outside one it stays in IndexedDB.

Run it: `bun run dev`, sign in, open **Datasets**, drop `data/practice/raw/ledger.csv.gz` and
`data/practice/raw/records.zip` (or the copies from the free downloads). Tests: `bun test apps/web/src/datasets`.
A scan to try OCR on: render any PDF page to a PNG and drop it; the first OCR run downloads the models (~88 MB, once).

| Step      | How                                                                                                                                                                                                                                                                                    | Where                 |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| Unpack    | gzip and zip entries inflate with the browser's own `DecompressionStream` (native code, no library, faster than a WASM inflater); the zip's central directory is read with `Blob.slice`, never the whole file; every entry's CRC-32 is checked                                         | `zip.ts`              |
| Ledger    | streamed: gunzip → `TextDecoderStream` → CSV parser → stats and checks (balance, dates, columns) → normalised CSV (snake_case columns, ISO dates where the order is certain, plain amounts), gzip-compressed                                                                           | `ledger.ts`, `csv.ts` |
| Tables    | record CSVs (a `key,value` preamble, a blank line, the table) parsed; an `index.csv` with `path,title` names them                                                                                                                                                                      | `csv.ts`              |
| Documents | [docling.rs](https://github.com/docling-project/docling.rs) compiled to WebAssembly (`docling.rs-wasm`, 16 MB, MIT): HTML, Word, Excel, PowerPoint, Markdown, e-mail, a PDF's text layer → Markdown. The Practice records: 34 HTML + 18 PDF in about 0.1 s                             | `docling.ts`          |
| OCR       | PDFs without a text layer, PDFs mixing typed and scanned pages, and images: docling's layout + text detection + recognition on ONNX Runtime Web (wasm; one thread unless the page is cross-origin isolated), pages rasterised with MuPDF at docling's 2 px per point. About 5 s a page | `docling.ts`          |
| Models    | layout, detector, recognition, dictionary: pinned to immutable revisions, size- and SHA-256-checked, downloaded once into Cache Storage                                                                                                                                                | `models.ts`           |
| Save      | IndexedDB (`audit-clue-datasets`): the processed result only (ledger as gzip CSV, tables, Markdown), never the dropped files. localStorage holds about 5 MB of text; the Practice ledger is 25.6 MB unpacked                                                                           | `store.ts`            |

Two workers run `ingest.worker.ts`: data files (CSV, gzip) on one, archives and documents on the other, so docling's
module and the OCR models load at most once. `protocol.ts` holds the messages and the saved dataset's shape;
`useIngest.ts` the page's state; `DatasetsScreen.tsx` the screen.

The Analyst opens only datasets shared with your team ("Open in Analyst" here, or its Dataset picker); a dataset saved on this device stays here until it is shared. There is no built-in dataset: with nothing shared the Analyst says so and links here. The open dataset lives in the `audit_clue_dataset` cookie (`src/dataset.ts`); the server side is `apps/server/src/teams/open.ts`.
