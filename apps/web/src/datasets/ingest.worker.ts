/**
 * The Datasets tab's worker: reads each dropped file on this device and reports as it goes. A ledger streams through
 * gzip and the CSV reader; an archive lists its entries first (so the page can show them at once), then reads them
 * one by one: tables parsed, documents converted by docling (OCR where a page has no text). The page never blocks.
 */
import { parseCsv, splitRecordTable } from "./csv.ts";
import { toMarkdown } from "./docling.ts";
import { isLedgerHeader, readLedger } from "./ledger.ts";
import { OCR_BYTES } from "./models.ts";
import type { FileKind, FromWorker, JobResult, LedgerResult, Stage, ToWorker } from "./protocol.ts";
import { listZip, readZipEntry } from "./zip.ts";

const post = (m: FromWorker) => self.postMessage(m);
const jobs = new Map<string, AbortController>();

const IMAGE = /\.(png|jpe?g|tiff?|bmp|gif|webp)$/i;
const OFFICE = /\.(docx|xlsx|pptx|odt|ods|odp|epub|docm|xlsm|pptm)$/i;
/** Archive clutter macOS and Windows add: never a record. */
const JUNK = /(^|\/)(__MACOSX\/|\.DS_Store$|Thumbs\.db$|desktop\.ini$)/i;

const extOf = (name: string) => /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? "";
const baseOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
const aborted = (e: unknown) => (e as Error)?.name === "AbortError";

/** What an archive entry is, from its name alone (its bytes are read later, one at a time). */
function kindByName(path: string): FileKind {
  if (/\.(csv|csv\.gz)$/i.test(path)) return "table";
  if (/\.zip$/i.test(path)) return "archive";
  if (IMAGE.test(path)) return "image";
  return "document";
}

/** What a dropped file is: its first bytes and its name. Ledger vs. table is settled by the header later. */
async function kindOf(file: File): Promise<FileKind> {
  if (file.size === 0) return "unsupported";
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  const zip = head[0] === 0x50 && head[1] === 0x4b && (head[2] === 3 || head[2] === 5);
  if (zip && OFFICE.test(file.name)) return "document";
  if (zip) return "archive";
  if (head[0] === 0x1f && head[1] === 0x8b) return "table";
  // A ".csv.gz" that is not gzip (a server or browser already unpacked it) is still a table: gzip is sniffed, not named.
  if (/\.(csv|tsv)(\.gz)?$/i.test(file.name)) return "table";
  return IMAGE.test(file.name) ? "image" : "document";
}

/** Sends at most one message per `ms`; the last value always goes out (on the trailing edge or on `flush`). */
function throttled<T>(ms: number, send: (v: T) => void) {
  let last = 0;
  let pending: { v: T } | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const fire = () => {
    timer = undefined;
    if (!pending) return;
    last = Date.now();
    send(pending.v);
    pending = null;
  };
  return {
    push(v: T) {
      pending = { v };
      if (Date.now() - last >= ms) fire();
      else timer ??= setTimeout(fire, ms - (Date.now() - last));
    },
    flush() {
      clearTimeout(timer);
      fire();
    },
  };
}

// OCR models download once per worker; every job that needs them shares one progress line.
let modelBytes = 0;
const models = throttled<number>(100, (loaded) =>
  post({ type: "models", label: "OCR models", loaded, total: OCR_BYTES }),
);
const modelHooks = {
  onModelBytes: (n: number) => models.push((modelBytes += n)),
  onModelsReady: () => {
    modelBytes = OCR_BYTES;
    models.push(OCR_BYTES);
    models.flush();
  },
};

/** The header line of a CSV, plain or gzip, without reading the rest. */
async function headerOf(file: Blob, gzip: boolean): Promise<string[]> {
  let stream: ReadableStream<BufferSource> = file.stream();
  if (gzip) stream = stream.pipeThrough(new DecompressionStream("gzip"));
  const reader = stream.pipeThrough(new TextDecoderStream()).getReader();
  let text = "";
  while (!text.includes("\n") && text.length < 65_536) {
    const { done, value } = await reader.read();
    if (done) break;
    text += value;
  }
  await reader.cancel();
  return parseCsv(text.split(/\r?\n/, 1)[0] ?? "")[0] ?? [];
}

/** A byte stream that reports how much of it has been read (the progress of a ledger). */
function counted(stream: ReadableStream<Uint8Array>, onBytes: (n: number) => void): ReadableStream<Uint8Array> {
  return stream.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, ctrl) {
        onBytes(chunk.byteLength);
        ctrl.enqueue(chunk);
      },
    }),
  );
}

async function ledgerOf(
  job: string,
  source: Blob,
  gzip: boolean,
  signal: AbortSignal,
  note?: (rows: number) => string,
): Promise<LedgerResult> {
  let bytes = 0;
  let rows = 0;
  const progress = throttled<void>(80, () =>
    post({
      type: "progress",
      job,
      stage: "ledger",
      done: bytes,
      total: source.size,
      note: note ? note(rows) : `${rows.toLocaleString("en-US")} lines`,
    }),
  );
  const ledger = await readLedger(
    counted(source.stream() as ReadableStream<Uint8Array>, (n) => {
      bytes += n;
      progress.push();
    }),
    { gzip, signal, onProgress: (r) => ((rows = r), progress.push()) },
  );
  rows = ledger.stats.rows;
  bytes = source.size;
  progress.push();
  progress.flush();
  return ledger;
}

async function processFile(job: string, file: File, signal: AbortSignal): Promise<JobResult> {
  const result: JobResult = { tables: [], documents: [], skipped: [], checks: [] };
  let kind = await kindOf(file);

  if (kind === "table") {
    const gzip =
      (
        await file
          .slice(0, 2)
          .arrayBuffer()
          .then((b) => new Uint8Array(b))
      )[0] === 0x1f;
    if (isLedgerHeader(await headerOf(file, gzip))) {
      post({ type: "kind", job, kind: "ledger" });
      result.ledger = await ledgerOf(job, file, gzip, signal);
      return result;
    }
    post({ type: "kind", job, kind });
    post({ type: "progress", job, stage: "tables", done: 0, total: 1 });
    let text: string;
    if (gzip) {
      const plain = file.stream().pipeThrough(new DecompressionStream("gzip"));
      text = await new Response(plain).text();
    } else text = await file.text();
    result.tables.push({ path: file.name.replace(/\.gz$/i, ""), ...splitRecordTable(parseCsv(text)) });
    post({ type: "progress", job, stage: "tables", done: 1, total: 1 });
    return result;
  }

  if (kind === "document" || kind === "image") {
    post({ type: "kind", job, kind });
    const stage: Stage = kind === "image" ? "ocr" : "documents";
    post({ type: "progress", job, stage, done: 0, total: 1 });
    const c = await toMarkdown(new Uint8Array(await file.arrayBuffer()), file.name, {
      ...modelHooks,
      signal,
      onOcr: (note, done, total) => post({ type: "progress", job, stage: "ocr", done, total, note }),
    });
    result.documents.push({ path: file.name, format: extOf(file.name), ...c });
    post({ type: "progress", job, stage: c.method === "ocr" ? "ocr" : "documents", done: 1, total: 1 });
    return result;
  }

  if (kind !== "archive") {
    post({ type: "kind", job, kind: "unsupported" });
    throw new Error("This file is empty.");
  }

  // ---- an archive: list everything first, then read entry by entry --------------------------------
  post({ type: "kind", job, kind });
  post({ type: "progress", job, stage: "unpack", done: 0, total: 0 });
  const entries = (await listZip(file)).filter((e) => !e.dir && !JUNK.test(e.name));
  post({
    type: "entries",
    job,
    entries: entries.map((e) => ({ path: e.name, size: e.size, kind: kindByName(e.name) })),
  });
  post({ type: "progress", job, stage: "unpack", done: entries.length, total: entries.length });

  // An index.csv naming each record (path, title) labels the tables and documents it lists.
  const titles = new Map<string, string>();
  const index = entries.find((e) => /(^|\/)index\.csv$/i.test(e.name));
  if (index) {
    const rows = parseCsv(new TextDecoder().decode(await readZipEntry(file, index)));
    const head = (rows[0] ?? []).map((c) => c.trim().toLowerCase());
    const [p, t] = [head.indexOf("path"), head.indexOf("title")];
    if (p >= 0 && t >= 0) for (const r of rows.slice(1)) if (r[p] && r[t]) titles.set(r[p]!, r[t]!);
  }

  let done = 0;
  const overall = throttled<string>(80, (note) =>
    post({ type: "progress", job, stage: "unpack", done, total: entries.length, note }),
  );
  for (const e of entries) {
    if (signal.aborted) throw new DOMException("Stopped", "AbortError");
    const entryKind = kindByName(e.name);
    const title = titles.get(e.name);
    post({ type: "entry", job, path: e.name, state: "working" });
    overall.push(e.name);
    try {
      if (e.encrypted) throw new Error("password-protected");
      if (entryKind === "archive") throw new Error("an archive inside the archive: unpack it and drop its files");
      const bytes = await readZipEntry(file, e);
      if (entryKind === "table") {
        const gzip = bytes[0] === 0x1f && bytes[1] === 0x8b;
        const blob = new Blob([bytes as BlobPart]);
        if (isLedgerHeader(await headerOf(blob, gzip))) {
          if (result.ledger) throw new Error("a second ledger in the archive; the first one is kept");
          result.ledger = await ledgerOf(
            job,
            blob,
            gzip,
            signal,
            (rows) => `${e.name} · ${rows.toLocaleString("en-US")} lines`,
          );
          post({
            type: "entry",
            job,
            path: e.name,
            state: "done",
            note: `ledger · ${result.ledger.stats.rows.toLocaleString("en-US")} lines`,
          });
        } else {
          const text = gzip
            ? await new Response(blob.stream().pipeThrough(new DecompressionStream("gzip"))).text()
            : new TextDecoder().decode(bytes);
          const table = splitRecordTable(parseCsv(text));
          result.tables.push({ path: e.name, title, ...table });
          post({
            type: "entry",
            job,
            path: e.name,
            state: "done",
            note: `table · ${table.rows.length.toLocaleString("en-US")} rows`,
          });
        }
      } else {
        const c = await toMarkdown(bytes, baseOf(e.name), {
          ...modelHooks,
          signal,
          onOcr: (note, done, total) =>
            post({ type: "progress", job, stage: "ocr", done, total, note: `${e.name} · ${note}` }),
        });
        result.documents.push({ path: e.name, title, format: extOf(e.name), ...c });
        const pages = c.pages ? ` · ${c.pages} ${c.pages === 1 ? "page" : "pages"}` : "";
        post({
          type: "entry",
          job,
          path: e.name,
          state: "done",
          note: `${c.method === "ocr" ? "read by OCR" : "converted"}${pages}`,
        });
      }
    } catch (err) {
      if (aborted(err)) throw err;
      result.skipped.push({ path: e.name, reason: messageOf(err) });
      post({ type: "entry", job, path: e.name, state: "skipped", note: messageOf(err) });
    }
    done++;
    overall.push(e.name);
  }
  overall.flush();

  const ocr = result.documents.filter((d) => d.method === "ocr").length;
  const docs = result.documents.length;
  if (docs)
    result.checks.push({
      level: "ok",
      text: `${docs.toLocaleString("en-US")} ${docs === 1 ? "document" : "documents"} turned into text${ocr ? `, ${ocr} read by OCR` : ""}.`,
    });
  if (result.skipped.length)
    result.checks.push({
      level: "warn",
      text: `${result.skipped.length} ${result.skipped.length === 1 ? "file" : "files"} in ${file.name} could not be read.`,
    });
  return result;
}

self.onmessage = async (e: MessageEvent<ToWorker>) => {
  const msg = e.data;
  if (msg.type === "cancel") {
    jobs.get(msg.job)?.abort();
    return;
  }
  const ctrl = new AbortController();
  jobs.set(msg.job, ctrl);
  try {
    post({ type: "done", job: msg.job, result: await processFile(msg.job, msg.file, ctrl.signal) });
  } catch (err) {
    post({ type: "failed", job: msg.job, message: aborted(err) ? "Stopped." : messageOf(err) });
  } finally {
    jobs.delete(msg.job);
  }
};
