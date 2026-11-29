/**
 * Datasets (everyone signed in): drop a company's raw files, watch them being read on this device, confirm, name,
 * and save the processed dataset: shared with your team (stored on the server) when you are in one, else in this
 * browser. Left: the drop card and the files under it. Right: the processing widget, its stages drawn as a rail like
 * the case page's audit trail. The dropped files themselves are never uploaded.
 */
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ENTER, MOVE, Reveal, popIn, rowExit } from "../motion.tsx";
import { useSession } from "../session.tsx";
import { useNavigate } from "react-router";
import { openDataset, teamDatasetKey } from "../dataset.ts";
import { sameEmail, type Team, type TeamDataset, useTeam } from "../team.ts";
import { Btn } from "../wb/ui.tsx";
import type { Check, DatasetSummary, FileKind, LedgerResult, StoredDataset } from "./protocol.ts";
import { deleteDataset, listDatasets, loadDataset, saveDataset, sizeOf, storageUse } from "./store.ts";
import { deleteTeamDataset, listTeamDatasets, shareDataset } from "./team.ts";
import { PAGE } from "../page.ts";
import { type EntryState, type FileJob, type ModelDownload, useIngest } from "./useIngest.ts";

// ---- formatting ------------------------------------------------------------------------------------

const n = (x: number) => x.toLocaleString("en-US");
const plural = (k: number, one: string, many = `${one}s`) => `${n(k)} ${k === 1 ? one : many}`;
/** Sizes as Finder shows them (1000-based). */
function size(b: number): string {
  if (b < 1000) return `${b} B`;
  if (b < 1_000_000) return `${(b / 1000).toFixed(b < 10_000 ? 1 : 0)} KB`;
  return `${(b / 1_000_000).toFixed(b < 10_000_000 ? 1 : 0)} MB`;
}
const mb = (b: number) => (b / 1_000_000).toFixed(1);
function clock(ms: number): string {
  const s = ms / 1000;
  return s < 60 ? `${s.toFixed(1)} s` : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
}
const ext = (name: string) => (/\.(csv\.gz|[a-z0-9]+)$/i.exec(name)?.[1] ?? "").replace(/^csv\./i, "").toUpperCase();

const KIND: Record<FileKind, string> = {
  ledger: "Ledger",
  archive: "Records archive",
  table: "Table",
  document: "Document",
  image: "Scan",
  unsupported: "Not readable",
};

// ---- icons (one stroke, 16 px) -----------------------------------------------------------------------

function Icon({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className={`h-4 w-4 shrink-0 ${className}`}
    >
      {children}
    </svg>
  );
}
const Tick = ({ className }: { className?: string }) => (
  <Icon className={className}>
    <path d="M3.5 8.5 6.5 11.5 12.5 4.5" />
  </Icon>
);
const Cross = ({ className }: { className?: string }) => (
  <Icon className={className}>
    <path d="M4.5 4.5 11.5 11.5M11.5 4.5 4.5 11.5" />
  </Icon>
);
const Bang = ({ className }: { className?: string }) => (
  <Icon className={className}>
    <path d="M8 3.5v5.5M8 12v.01" />
  </Icon>
);
const Spinner = ({ className = "" }: { className?: string }) => (
  <Icon className={`animate-spin motion-reduce:animate-none ${className}`}>
    <path d="M8 2.5a5.5 5.5 0 1 1-5.5 5.5" />
  </Icon>
);
const Chevron = ({ open }: { open: boolean }) => (
  <Icon className={`h-3.5 w-3.5 transition-transform duration-200 ${open ? "rotate-90" : ""}`}>
    <path d="M6 3.5 10.5 8 6 12.5" />
  </Icon>
);

/** A thin progress bar: a fraction, or a sweep while the total is unknown. */
function Bar({ value, className = "" }: { value: number | null; className?: string }) {
  return (
    <div
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value === null ? undefined : Math.round(value * 100)}
      className={`relative h-[3px] overflow-hidden rounded-full bg-line ${className}`}
    >
      {value === null ? (
        <div className="wb-loading absolute inset-0" />
      ) : (
        <div
          className="absolute inset-0 origin-left rounded-full bg-accent transition-transform duration-150 ease-linear"
          style={{ transform: `scaleX(${Math.min(1, Math.max(0, value))})` }}
        />
      )}
    </div>
  );
}

// ---- the drop card ---------------------------------------------------------------------------------------

/** Three record sheets: they lift and fan apart while files are dragged over the page. */
function SheetStack({ open, small }: { open: boolean; small: boolean }) {
  const sheet = "fill-panel stroke-line-2";
  const fan = (deg: number, x: number) => ({ rotate: open ? deg * 2 : deg, x: open ? x : 0, y: open ? -3 : 0 });
  const origin = { transformBox: "fill-box", transformOrigin: "50% 100%" } as const;
  return (
    <motion.svg
      viewBox="0 0 96 80"
      aria-hidden
      animate={{ width: small ? 48 : 96, height: small ? 40 : 80 }}
      transition={MOVE}
      className="shrink-0 overflow-visible"
    >
      <motion.g animate={fan(-7, -6)} transition={MOVE} style={origin}>
        <rect x="18" y="10" width="54" height="64" rx="4" className={sheet} strokeWidth="1.5" />
      </motion.g>
      <motion.g animate={fan(6, 6)} transition={MOVE} style={origin}>
        <rect x="24" y="8" width="54" height="64" rx="4" className={sheet} strokeWidth="1.5" />
      </motion.g>
      <motion.g animate={{ y: open ? -6 : 0 }} transition={MOVE}>
        <rect
          x="21"
          y="6"
          width="54"
          height="66"
          rx="4"
          className={`fill-panel transition-colors duration-150 ${open ? "stroke-accent" : "stroke-ink-2"}`}
          strokeWidth="1.5"
        />
        {/* ledger lines: the record the files become */}
        {[18, 26, 34, 42, 50, 58].map((y, i) => (
          <line
            key={y}
            x1="29"
            x2={i % 3 === 1 ? 55 : 67}
            y1={y}
            y2={y}
            strokeWidth="1.5"
            strokeLinecap="round"
            className="stroke-line-2"
          />
        ))}
      </motion.g>
    </motion.svg>
  );
}

function DropCard({
  dragging,
  compact,
  notice,
  team,
  onFiles,
}: {
  dragging: boolean;
  compact: boolean;
  notice: string | null;
  team: string | null;
  onFiles: (files: File[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <section
      aria-label="Add files"
      className={`rounded-2xl border-2 border-dashed transition-colors duration-150 ${
        dragging ? "border-accent bg-accent-soft" : "border-line-2 bg-panel"
      }`}
    >
      <motion.div
        layout
        transition={MOVE}
        className={`flex items-center gap-6 ${compact ? "p-4 md:px-6" : "p-6 md:p-10"}`}
      >
        <SheetStack open={dragging} small={compact} />
        <div className="min-w-0 flex-1">
          <motion.p
            layout="position"
            className={`font-semibold text-ink ${compact ? "text-[15px]" : "text-[19px] tracking-[-0.01em]"}`}
          >
            {dragging ? "Drop to read them" : compact ? "Drop more files here" : "Drop the ledger and the records here"}
          </motion.p>
          <Reveal show={!compact}>
            <p className="mt-1.5 max-w-[60ch] text-[14px] leading-relaxed text-ink-2">
              <span className="font-mono text-[13px] text-ink">ledger.csv.gz</span> and{" "}
              <span className="font-mono text-[13px] text-ink">records.zip</span>, or any CSV, PDF, Word, Excel, HTML
              file or scan. They are read on this device;{" "}
              {team ? `only the result is shared with ${team}.` : "nothing is uploaded."}
            </p>
          </Reveal>
          <motion.div layout="position" className={`flex flex-wrap items-center gap-3 ${compact ? "mt-2" : "mt-5"}`}>
            <Btn size={compact ? "sm" : "md"} onClick={() => input.current?.click()}>
              Choose files
            </Btn>
            {notice && <span className="text-[13px] text-ink-2">{notice}</span>}
          </motion.div>
        </div>
      </motion.div>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          onFiles([...(e.currentTarget.files ?? [])]);
          e.currentTarget.value = "";
        }}
      />
    </section>
  );
}

// ---- the files under it -------------------------------------------------------------------------------

const settledEntry = (e: EntryState) => e.state === "done" || e.state === "skipped" || e.state === "failed";

/** How far a job is: bytes for a ledger, entries for an archive, pages for OCR; null while unknown. */
function fraction(j: FileJob): number | null {
  if (j.status === "done") return 1;
  if (j.entries?.length) return j.entries.filter(settledEntry).length / j.entries.length;
  if ((j.stage === "ledger" || j.stage === "ocr") && j.total > 0) return j.done / j.total;
  return null;
}

/** The line under a file's name: what it is and where reading stands, in plain words. */
function statusLine(j: FileJob): ReactNode {
  const kind = j.kind ? KIND[j.kind] : "Checking";
  if (j.status === "failed") return <span className="text-fraud">{j.error}</span>;
  if (j.status === "waiting") return "Waiting";
  const r = j.result;
  if (j.status === "done" && r) {
    if (r.ledger) {
      const s = r.ledger.stats;
      return `${kind} · ${plural(s.rows, "line")}${s.dateFrom ? ` · ${s.dateFrom} to ${s.dateTo}` : ""}`;
    }
    if (j.kind === "archive") {
      const ocr = r.documents.filter((d) => d.method === "ocr").length;
      return [
        kind,
        plural(r.tables.length, "table"),
        `${plural(r.documents.length, "document")}${ocr ? ` (${ocr} by OCR)` : ""}`,
        r.skipped.length ? `${n(r.skipped.length)} not read` : "",
      ]
        .filter(Boolean)
        .join(" · ");
    }
    const t = r.tables[0];
    if (t) return `${kind} · ${plural(t.rows.length, "row")}`;
    const d = r.documents[0];
    if (d)
      return `${kind} · ${d.method === "ocr" ? "read by OCR" : "converted"}${d.pages ? ` · ${plural(d.pages, "page")}` : ""}`;
    return kind;
  }
  if (j.entries) {
    const read = j.entries.filter(settledEntry).length;
    return (
      <>
        {kind} · {n(read)} of {plural(j.entries.length, "file")} read
        {j.note && j.stage !== "unpack" ? (
          <span className="font-mono text-[12px] text-muted"> · {j.note}</span>
        ) : j.note ? (
          <span className="font-mono text-[12px] text-muted"> · {j.note}</span>
        ) : null}
      </>
    );
  }
  return `${kind}${j.note ? ` · ${j.note}` : " · reading"}`;
}

function EntryIcon({ state }: { state: EntryState["state"] }) {
  if (state === "done") return <Tick className="h-3.5 w-3.5 text-checked" />;
  if (state === "skipped" || state === "failed") return <Bang className="h-3.5 w-3.5 text-open" />;
  if (state === "working") return <Spinner className="h-3.5 w-3.5 text-accent" />;
  return <span aria-hidden className="mx-[5px] h-1 w-1 shrink-0 rounded-full bg-line-2" />;
}

function EntryList({ entries }: { entries: EntryState[] }) {
  return (
    <ul className="max-h-80 overflow-y-auto border-t border-line px-4 py-2 md:px-5" aria-label="Files in the archive">
      {entries.map((e) => (
        <li key={e.path} className="flex items-center gap-2.5 py-1 text-[13px]">
          <EntryIcon state={e.state} />
          <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-ink" title={e.path}>
            {e.path}
          </span>
          <span
            className={`shrink-0 truncate text-[12px] ${e.state === "skipped" || e.state === "failed" ? "text-open" : "text-muted"}`}
          >
            {e.note ?? (e.state === "waiting" ? size(e.size) : "")}
          </span>
        </li>
      ))}
    </ul>
  );
}

function FileRow({ job, index, onRemove }: { job: FileJob; index: number; onRemove: () => void }) {
  const [open, setOpen] = useState(false);
  const value = fraction(job);
  const working = job.status === "working" || job.status === "waiting";
  return (
    <motion.li
      layout="position"
      initial={{ opacity: 0, y: -8 }}
      animate={{ opacity: 1, y: 0, transition: { ...ENTER, delay: Math.min(index, 5) * 0.04 } }}
      exit={rowExit}
      className="group border-b border-line last:border-b-0"
    >
      <div className="flex items-center gap-3 px-4 py-3 md:px-5">
        <span className="grid h-9 w-11 shrink-0 place-items-center rounded-md border border-line bg-bg font-mono text-[10px] font-semibold text-ink-2">
          {ext(job.file.name).slice(0, 4) || "FILE"}
        </span>
        <div className="min-w-0 flex-1">
          <p className="flex items-baseline gap-2">
            <span className="truncate font-mono text-[13px] font-medium text-ink" title={job.file.name}>
              {job.file.name}
            </span>
            <span className="shrink-0 text-[12px] text-muted tabular-nums">{size(job.file.size)}</span>
          </p>
          <p className="mt-0.5 truncate text-[13px] text-ink-2 tabular-nums">{statusLine(job)}</p>
        </div>
        <span className="flex shrink-0 items-center gap-2 text-[13px] tabular-nums">
          {working && value !== null && <span className="text-ink-2">{Math.floor(value * 100)}%</span>}
          {working && <Spinner className="text-accent" />}
          {job.status === "done" && (
            <motion.span {...popIn} className="text-checked">
              <Tick />
            </motion.span>
          )}
          {job.status === "failed" && <Cross className="text-fraud" />}
          {job.entries && (
            <button
              type="button"
              onClick={() => setOpen((o) => !o)}
              aria-expanded={open}
              className="flex items-center gap-1 rounded-md px-1.5 py-1 text-[13px] text-ink-2 hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
            >
              <Chevron open={open} />
              {open ? "Hide files" : "Files"}
            </button>
          )}
          <button
            type="button"
            onClick={onRemove}
            aria-label={`Remove ${job.file.name}`}
            title={working ? "Stop and remove" : "Remove"}
            className="rounded-md p-1 text-muted opacity-100 hover:bg-bg hover:text-ink focus-visible:outline-2 focus-visible:outline-accent md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100"
          >
            <Cross />
          </button>
        </span>
      </div>
      {working && <Bar value={value} className="mx-4 -mt-1 mb-3 md:mx-5" />}
      {job.entries && (
        <Reveal show={open}>
          <EntryList entries={job.entries} />
        </Reveal>
      )}
    </motion.li>
  );
}

// ---- the processing widget -----------------------------------------------------------------------------

type StageState = "idle" | "working" | "done" | "none";
type StageRow = { key: string; label: string; state: StageState; value: string; extra?: ReactNode };

function deriveStages(jobs: FileJob[], models: ModelDownload | null, settled: boolean): StageRow[] {
  const idle = jobs.length === 0;
  const entries = jobs.flatMap((j) => j.entries ?? []);
  const archives = jobs.filter((j) => j.kind === "archive");
  const results = jobs.flatMap((j) => (j.result ? [j.result] : []));
  const busy = (pred: (j: FileJob) => boolean) => jobs.some((j) => pred(j) && j.status === "working");
  const state = (has: boolean, working: boolean): StageState =>
    idle ? "idle" : working ? "working" : has ? (settled || !working ? "done" : "working") : settled ? "none" : "idle";

  const ledgers = results.flatMap((r) => (r.ledger ? [r.ledger] : []));
  const ledgerBusy = busy((j) => j.stage === "ledger");
  const ledgerNote = jobs.find((j) => j.stage === "ledger" && j.status === "working")?.note;
  const lines = ledgers.reduce((s, l) => s + l.stats.rows, 0);

  const tableEntries = entries.filter((e) => e.kind === "table");
  const docEntries = entries.filter((e) => e.kind === "document" || e.kind === "image");
  const standaloneTables = jobs.filter((j) => j.kind === "table");
  const standaloneDocs = jobs.filter((j) => j.kind === "document" || j.kind === "image");
  const tablesDone =
    tableEntries.filter((e) => e.state === "done" && !e.note?.startsWith("ledger")).length +
    standaloneTables.filter((j) => j.status === "done").length;
  const tablesAll = tableEntries.length + standaloneTables.length;
  const docsDone =
    docEntries.filter(settledEntry).length +
    standaloneDocs.filter((j) => j.status !== "working" && j.status !== "waiting").length;
  const docsAll = docEntries.length + standaloneDocs.length;
  const ocrDocs = results.reduce((s, r) => s + r.documents.filter((d) => d.method === "ocr").length, 0);
  const ocrJob = jobs.find((j) => j.stage === "ocr" && j.status === "working");
  const downloading = models !== null && models.loaded < models.total;

  return [
    {
      key: "unpack",
      label: "Unpack",
      state: state(
        archives.length > 0,
        archives.some((j) => j.status === "working" && !j.entries),
      ),
      value: idle
        ? "—"
        : archives.length
          ? entries.length
            ? plural(entries.length, "file")
            : "listing…"
          : settled
            ? "No archive"
            : "—",
    },
    {
      key: "ledger",
      label: "Ledger",
      state: state(ledgers.length > 0 || ledgerBusy, ledgerBusy),
      value: ledgerBusy
        ? (ledgerNote ?? "reading…")
        : ledgers.length
          ? plural(lines, "line")
          : settled
            ? "No ledger"
            : "—",
    },
    {
      key: "tables",
      label: "Tables",
      state: state(tablesAll > 0, tablesAll > tablesDone && !settled),
      value: tablesAll
        ? settled
          ? plural(tablesDone, "table")
          : `${n(tablesDone)} of ${n(tablesAll)}`
        : settled
          ? "None"
          : "—",
    },
    {
      key: "documents",
      label: "Documents",
      state: state(docsAll > 0, docsAll > docsDone && !settled),
      value: docsAll
        ? settled
          ? `${n(docsDone)} turned into text`
          : `${n(docsDone)} of ${n(docsAll)}`
        : settled
          ? "None"
          : "—",
    },
    {
      key: "ocr",
      label: "OCR",
      state: state(ocrDocs > 0 || downloading || !!ocrJob, downloading || !!ocrJob),
      value: downloading
        ? `models ${mb(models.loaded)} / ${mb(models.total)} MB`
        : ocrJob?.note
          ? ocrJob.note.replace(/^.*\//, "")
          : ocrDocs
            ? plural(ocrDocs, "document")
            : settled
              ? "Not needed"
              : "—",
      extra: downloading ? (
        <div className="mt-2">
          <Bar value={models.loaded / models.total} />
          <p className="mt-1.5 text-[12px] text-muted">
            First time only: docling's layout, detection and recognition models, checked and kept in this browser.
          </p>
        </div>
      ) : null,
    },
  ];
}

function StageNode({ state }: { state: StageState }) {
  if (state === "done")
    return (
      <motion.span {...popIn} className="grid h-4 w-4 shrink-0 place-items-center rounded-full bg-checked text-white">
        <Tick className="h-3 w-3" />
      </motion.span>
    );
  if (state === "working")
    return (
      <span className="grid h-4 w-4 shrink-0 place-items-center rounded-full border-2 border-accent bg-panel">
        <span className="wb-pulse h-1.5 w-1.5 rounded-full bg-accent" />
      </span>
    );
  // Nothing to do here (no archive, no scans): a quiet ring with a dash, read as "skipped", not as "loading".
  if (state === "none")
    return (
      <span className="grid h-4 w-4 shrink-0 place-items-center rounded-full border-2 border-line-2 bg-panel">
        <span className="h-0.5 w-1.5 rounded-full bg-line-2" />
      </span>
    );
  return <span className="h-4 w-4 shrink-0 rounded-full border-2 border-line-2 bg-panel" />;
}

function CheckLine({ check }: { check: Check }) {
  const icon =
    check.level === "ok" ? (
      <Tick className="mt-0.5 h-3.5 w-3.5 text-checked" />
    ) : check.level === "warn" ? (
      <Bang className="mt-0.5 h-3.5 w-3.5 text-open" />
    ) : (
      <Cross className="mt-0.5 h-3.5 w-3.5 text-fraud" />
    );
  return (
    <motion.li
      layout="position"
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0, transition: ENTER }}
      className="flex gap-2 text-[13px] leading-snug text-ink-2"
    >
      {icon}
      <span>{check.text}</span>
    </motion.li>
  );
}

// ---- the page --------------------------------------------------------------------------------------------

type Phase =
  | { step: "review" }
  | { step: "naming" }
  | { step: "saving"; sent?: number }
  | { step: "saved"; summary: { name: string; bytes: number }; shared: boolean };

function suggestedName(ledger: LedgerResult | undefined, jobs: FileJob[]): string {
  const company = ledger?.stats.company?.trim();
  const [from, to] = [ledger?.stats.dateFrom?.slice(0, 4), ledger?.stats.dateTo?.slice(0, 4)];
  const years = from ? (to && to !== from ? `${from}–${to}` : from) : "";
  if (company) return years ? `${company} ${years}` : company;
  return jobs[0]?.file.name.replace(/(\.csv)?\.(gz|zip|csv|pdf)$/i, "") ?? "Dataset";
}

export function Datasets() {
  const { jobs, models, startedAt, finishedAt, settled, addFiles, remove, reset } = useIngest();
  const team = useTeam();
  const [dragging, setDragging] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>({ step: "review" });
  const [name, setName] = useState("");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState<DatasetSummary[]>([]);
  const [space, setSpace] = useState<Awaited<ReturnType<typeof storageUse>>>(null);
  const [shared, setShared] = useState<{ list?: TeamDataset[]; error?: string }>({});
  const [now, setNow] = useState(() => Date.now());

  const refreshSaved = useCallback(() => {
    void listDatasets().then(setSaved, () => setSaved([]));
    void storageUse().then(setSpace, () => setSpace(null));
  }, []);
  useEffect(refreshSaved, [refreshSaved]);
  const teamId = team?.team_id;
  const refreshShared = useCallback(() => {
    if (!teamId) return setShared({});
    void listTeamDatasets().then(
      (list) => setShared({ list }),
      (e: Error) => setShared({ error: e.message }),
    );
  }, [teamId]);
  useEffect(refreshShared, [refreshShared]);

  // The clock ticks while something is being read.
  const running = startedAt !== null && finishedAt === null;
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(t);
  }, [running]);

  const take = useCallback(
    (files: File[], folders = 0) => {
      setNotice(folders ? "Folders are not read: drop the files inside, or a zip of them." : null);
      if (files.length) {
        addFiles(files);
        setPhase({ step: "review" });
        setSaveError(null);
      }
    },
    [addFiles],
  );

  // Files can be dropped anywhere on the page; the card lights up while they are over it.
  useEffect(() => {
    let depth = 0;
    const files = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes("Files");
    const enter = (e: DragEvent) => {
      if (!files(e)) return;
      depth++;
      setDragging(true);
    };
    const leave = (e: DragEvent) => {
      if (!files(e)) return;
      depth = Math.max(0, depth - 1);
      if (!depth) setDragging(false);
    };
    const over = (e: DragEvent) => {
      if (!files(e)) return;
      e.preventDefault();
      e.dataTransfer!.dropEffect = "copy";
    };
    const drop = (e: DragEvent) => {
      if (!files(e)) return;
      e.preventDefault();
      depth = 0;
      setDragging(false);
      const items = [...(e.dataTransfer?.items ?? [])];
      const folders = items.filter((i) => i.webkitGetAsEntry?.()?.isDirectory).length;
      const picked = items
        .filter((i) => i.kind === "file" && !i.webkitGetAsEntry?.()?.isDirectory)
        .flatMap((i) => i.getAsFile() ?? []);
      take(picked.length || folders ? picked : [...(e.dataTransfer?.files ?? [])], folders);
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragleave", leave);
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
    };
  }, [take]);

  const results = useMemo(() => jobs.flatMap((j) => (j.result ? [j.result] : [])), [jobs]);
  const ledgers = results.flatMap((r) => (r.ledger ? [r.ledger] : []));
  const ledger = [...ledgers].sort((a, b) => b.stats.rows - a.stats.rows)[0];
  const tables = results.flatMap((r) => r.tables);
  const documents = results.flatMap((r) => r.documents);
  const failed = jobs.filter((j) => j.status === "failed");
  const checks = useMemo<Check[]>(() => {
    const out: Check[] = results.flatMap((r) => [...(r.ledger?.checks ?? []), ...r.checks]);
    for (const j of failed) out.push({ level: "error", text: `${j.file.name} was not read: ${j.error}` });
    if (ledgers.length > 1)
      out.push({ level: "warn", text: `${ledgers.length} ledgers among the files; the dataset keeps the largest.` });
    if (settled && !ledgers.length && results.length)
      out.push({ level: "warn", text: "No ledger among the files: the dataset holds records only." });
    return out;
  }, [results, failed, ledgers.length, settled]);
  const usable = settled && results.some((r) => r.ledger || r.tables.length || r.documents.length);
  const stages = deriveStages(jobs, models, settled);
  const elapsed = startedAt === null ? null : (finishedAt ?? now) - startedAt;

  const dataset = useMemo<Omit<StoredDataset, "id" | "name" | "createdAt"> | null>(() => {
    if (!usable) return null;
    return {
      sources: jobs.map((j) => ({ name: j.file.name, size: j.file.size, kind: j.kind ?? "unsupported" })),
      ledger: ledger ?? null,
      tables,
      documents,
      skipped: [
        ...results.flatMap((r) => r.skipped),
        ...failed.map((j) => ({ path: j.file.name, reason: j.error ?? "not read" })),
      ],
      checks,
    };
    // `results` changes exactly when a job finishes; the rest derives from it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [usable, results, checks]);
  const bytes = useMemo(() => (phase.step === "naming" && dataset ? sizeOf(dataset) : 0), [phase.step, dataset]);

  async function save() {
    if (!dataset || !name.trim()) return;
    setPhase({ step: "saving" });
    setSaveError(null);
    try {
      if (team) {
        const d = await shareDataset({ ...dataset, name: name.trim() }, (sent) => setPhase({ step: "saving", sent }));
        setPhase({ step: "saved", summary: d, shared: true });
        refreshShared();
      } else {
        const summary = await saveDataset({
          ...dataset,
          id: crypto.randomUUID(),
          name: name.trim(),
          createdAt: new Date().toISOString(),
        });
        setPhase({ step: "saved", summary, shared: false });
        refreshSaved();
      }
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : String(e));
      setPhase({ step: "naming" });
    }
  }

  const title = jobs.length === 0 ? "Waiting for files" : settled ? (usable ? "Ready" : "Nothing to save") : "Reading";

  return (
    <div className={`${PAGE} pb-20`}>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[26px] font-semibold tracking-[-0.02em]">Datasets</h1>
          <p className="mt-1 max-w-[70ch] text-[14px] text-muted">
            {team
              ? `Bring in a company's ledger and records. They are read in this browser; the result is shared with ${team.name}.`
              : "Bring in a company's ledger and records. Everything is read and kept in this browser; sharing with a team needs ClickHouse, which this server does not have."}
          </p>
        </div>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px] lg:items-start">
        <div className="min-w-0">
          <DropCard
            dragging={dragging}
            compact={jobs.length > 0}
            notice={notice}
            team={team?.name ?? null}
            onFiles={(f) => take(f)}
          />
          <AnimatePresence initial={false}>
            {jobs.length > 0 && (
              <motion.ul
                key="files"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1, transition: ENTER }}
                exit={{ opacity: 0, transition: { duration: 0.12 } }}
                aria-label="Dropped files"
                className="mt-4 overflow-hidden rounded-2xl border border-line bg-panel"
              >
                <AnimatePresence initial={false}>
                  {jobs.map((j, i) => (
                    <FileRow key={j.id} job={j} index={i} onRemove={() => remove(j.id)} />
                  ))}
                </AnimatePresence>
              </motion.ul>
            )}
          </AnimatePresence>
        </div>

        <aside aria-label="Processing" className="rounded-2xl border border-line bg-panel p-5 lg:sticky lg:top-20">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-[17px] font-semibold tracking-[-0.01em]" aria-live="polite">
              {title}
            </h2>
            {elapsed !== null && (
              <span className="text-[13px] text-muted tabular-nums">
                {settled ? `in ${clock(elapsed)}` : clock(elapsed)}
              </span>
            )}
          </div>
          {jobs.length === 0 && (
            <p className="mt-1 text-[13px] text-muted">Reading starts the moment files land; follow it here.</p>
          )}

          <ol className="mt-5">
            {stages.map((s, i) => (
              <li key={s.key} className="relative flex gap-3 pb-4 last:pb-0">
                {i < stages.length - 1 && (
                  <span aria-hidden className="absolute bottom-0 left-[7.5px] top-5 w-px bg-line">
                    <motion.span
                      className="absolute inset-0 origin-top bg-ink-2"
                      initial={false}
                      animate={{ scaleY: s.state === "done" || s.state === "none" ? 1 : 0 }}
                      transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
                    />
                  </span>
                )}
                <StageNode state={s.state} />
                <div className="-mt-0.5 min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className={`text-[14px] ${s.state === "idle" ? "text-muted" : "font-medium text-ink"}`}>
                      {s.label}
                    </span>
                    <span
                      className={`min-w-0 truncate text-[13px] tabular-nums ${s.state === "none" || s.state === "idle" ? "text-muted" : "text-ink-2"}`}
                    >
                      {s.value}
                    </span>
                  </div>
                  {s.extra}
                </div>
              </li>
            ))}
          </ol>

          {checks.length > 0 && (
            <div className="mt-5 border-t border-line pt-4">
              <h3 className="text-[13px] font-medium text-ink">What reading found</h3>
              <ul className="mt-2 space-y-1.5">
                {checks.map((c, i) => (
                  <CheckLine key={`${i}:${c.text}`} check={c} />
                ))}
              </ul>
            </div>
          )}

          <div className="mt-5 border-t border-line pt-4">
            {phase.step === "saved" ? (
              <motion.div initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0, transition: ENTER }}>
                <p className="flex items-center gap-2 text-[14px] font-medium text-ink">
                  <motion.span
                    {...popIn}
                    className="grid h-5 w-5 place-items-center rounded-full bg-checked text-white"
                  >
                    <Tick className="h-3.5 w-3.5" />
                  </motion.span>
                  {phase.shared ? `Shared with ${team?.name ?? "your team"}` : "Saved on this device"}
                </p>
                <p className="mt-1 text-[13px] text-ink-2">
                  “{phase.summary.name}” · {size(phase.summary.bytes)}
                </p>
                <Btn
                  className="mt-3 w-full"
                  onClick={() => {
                    reset();
                    setPhase({ step: "review" });
                    setName("");
                  }}
                >
                  Add another dataset
                </Btn>
              </motion.div>
            ) : (
              <>
                <Btn
                  kind="primary"
                  className="w-full"
                  disabled={!usable || phase.step !== "review"}
                  onClick={() => {
                    setName((cur) => cur || suggestedName(ledger, jobs));
                    setPhase({ step: "naming" });
                  }}
                >
                  Confirm dataset
                </Btn>
                {!settled && jobs.length > 0 && (
                  <p className="mt-2 text-center text-[12px] text-muted">Confirm opens once every file is read.</p>
                )}
                <Reveal show={phase.step === "naming" || phase.step === "saving"}>
                  <form
                    className="pt-4"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void save();
                    }}
                  >
                    <label className="block text-[13px] font-medium text-ink" htmlFor="dataset-name">
                      Name this dataset
                    </label>
                    <input
                      id="dataset-name"
                      autoFocus
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      maxLength={120}
                      className="mt-1.5 block w-full rounded-md border border-line-2 bg-panel px-3 py-2 text-[14px] text-ink outline-none focus:border-ink-2"
                    />
                    <p className="mt-1.5 text-[12px] text-muted">
                      {team
                        ? `About ${size(bytes)}, for everyone in ${team.name}.`
                        : `Kept in this browser, about ${size(bytes)}. Clearing the site's data removes it.`}
                    </p>
                    {phase.step === "saving" && team && (
                      <div className="mt-3" aria-live="polite">
                        <Bar value={phase.sent ?? 0} />
                        <p className="mt-1 text-[12px] text-muted tabular-nums">
                          {phase.sent === undefined || phase.sent < 1
                            ? `Sending… ${Math.round((phase.sent ?? 0) * 100)}%`
                            : "Storing it for the team…"}
                        </p>
                      </div>
                    )}
                    {saveError && <p className="mt-2 text-[13px] text-fraud">{saveError}</p>}
                    <div className="mt-3 flex gap-2">
                      <Btn
                        kind="primary"
                        type="submit"
                        className="flex-1"
                        disabled={!name.trim() || phase.step === "saving"}
                      >
                        {phase.step === "saving" ? "Saving…" : team ? `Share with ${team.name}` : "Save on this device"}
                      </Btn>
                      <Btn
                        type="button"
                        kind="ghost"
                        onClick={() => setPhase({ step: "review" })}
                        disabled={phase.step === "saving"}
                      >
                        Back
                      </Btn>
                    </div>
                  </form>
                </Reveal>
              </>
            )}
          </div>
        </aside>
      </div>

      {team && <SharedList team={team} shared={shared} onChange={refreshShared} />}
      {saved.length > 0 && (
        <SavedList saved={saved} space={space} team={team ?? null} onChange={refreshSaved} onShared={refreshShared} />
      )}
    </div>
  );
}

// ---- shared with the team ---------------------------------------------------------------------------------

const day = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

function SharedList({
  team,
  shared,
  onChange,
}: {
  team: Team;
  shared: { list?: TeamDataset[]; error?: string };
  onChange: () => void;
}) {
  const { user } = useSession();
  const [confirming, setConfirming] = useState<string | null>(null);
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const owner = sameEmail(team.owner_email, user.email);
  return (
    <section aria-labelledby="team-datasets" className="mt-12">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 id="team-datasets" className="text-[17px] font-semibold tracking-[-0.01em]">
          Shared with {team.name}
        </h2>
        <p className="text-[13px] text-muted">Everyone in the team sees these and can open them in the Analyst.</p>
      </div>
      {shared.error || error ? (
        <p role="alert" className="mt-3 text-[13px] text-fraud">
          {error ?? shared.error}
        </p>
      ) : null}
      {!shared.list && !shared.error ? (
        <div className="mt-3 h-16 animate-pulse rounded-2xl border border-line bg-panel motion-reduce:animate-none" />
      ) : shared.list && shared.list.length === 0 ? (
        <p className="mt-3 rounded-2xl border border-dashed border-line-2 px-5 py-4 text-[14px] text-muted">
          Nothing shared yet. A dataset you save here appears for everyone in the team.
        </p>
      ) : shared.list ? (
        <ul className="mt-3 overflow-hidden rounded-2xl border border-line bg-panel">
          <AnimatePresence initial={false}>
            {shared.list.map((d) => {
              const mine = sameEmail(d.created_by.email, user.email);
              return (
                <motion.li
                  key={d.dataset_id}
                  layout="position"
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: "auto", transition: ENTER }}
                  exit={rowExit}
                  className="border-b border-line last:border-b-0"
                >
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 md:px-5">
                    <div className="w-full min-w-0 sm:w-auto sm:flex-1">
                      <p className="truncate text-[14px] font-medium text-ink">{d.name}</p>
                      <p className="mt-0.5 text-[13px] text-ink-2 tabular-nums">
                        {[
                          d.rows ? plural(d.rows, "ledger line") : "",
                          plural(d.tables, "table"),
                          plural(d.documents, "document"),
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    </div>
                    <span className="text-[13px] text-muted tabular-nums">
                      {mine ? "You" : d.created_by.name} · {day.format(new Date(d.created_at))} · {size(d.bytes)}
                    </span>
                    <Btn
                      size="sm"
                      onClick={() => {
                        openDataset(teamDatasetKey(d.dataset_id));
                        void navigate("/app/cases");
                      }}
                    >
                      Open in Analyst
                    </Btn>
                    {(mine || owner) &&
                      (confirming === d.dataset_id ? (
                        <span className="flex items-center gap-2">
                          <span className="text-[13px] text-ink-2">Remove for the whole team?</span>
                          <Btn
                            size="sm"
                            kind="danger"
                            onClick={() => {
                              setConfirming(null);
                              setError(null);
                              void deleteTeamDataset(d.dataset_id).then(onChange, (e: Error) => setError(e.message));
                            }}
                          >
                            Remove
                          </Btn>
                          <Btn size="sm" kind="ghost" onClick={() => setConfirming(null)}>
                            Keep
                          </Btn>
                        </span>
                      ) : (
                        <Btn size="sm" kind="ghost" onClick={() => setConfirming(d.dataset_id)}>
                          Remove
                        </Btn>
                      ))}
                  </div>
                </motion.li>
              );
            })}
          </AnimatePresence>
        </ul>
      ) : null}
    </section>
  );
}

// ---- saved on this device -------------------------------------------------------------------------------

function SavedList({
  saved,
  space,
  team,
  onChange,
  onShared,
}: {
  saved: DatasetSummary[];
  space: Awaited<ReturnType<typeof storageUse>>;
  team: Team | null;
  onChange: () => void;
  onShared: () => void;
}) {
  const [confirming, setConfirming] = useState<string | null>(null);
  const [sharing, setSharing] = useState<{ id: string; sent: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  /** Sends a dataset kept in this browser to the team, as the naming step does; the copy here stays. */
  async function share(id: string) {
    setError(null);
    setSharing({ id, sent: 0 });
    try {
      const stored = await loadDataset(id);
      if (!stored) throw new Error("This dataset is no longer in this browser.");
      const { id: _id, createdAt: _createdAt, ...draft } = stored;
      await shareDataset(draft, (sent) => setSharing({ id, sent }));
      onShared();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSharing(null);
    }
  }

  return (
    <section aria-labelledby="saved-datasets" className="mt-12">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 id="saved-datasets" className="text-[17px] font-semibold tracking-[-0.01em]">
          Saved on this device
        </h2>
        {space && (
          <p className="text-[13px] text-muted tabular-nums">
            {size(space.usage)} of this browser's space in use
            {space.persisted ? " · kept by the browser" : " · the browser may clear it when space runs low"}
          </p>
        )}
      </div>
      <p className="mt-1 text-[13px] text-muted">
        {team
          ? `These stay in this browser until you share them with ${team.name}; only shared datasets open in the Analyst.`
          : "These stay in this browser. Sharing needs ClickHouse, which this server does not have."}
      </p>
      {error && (
        <p role="alert" className="mt-3 text-[13px] text-fraud">
          {error}
        </p>
      )}
      <ul className="mt-3 overflow-hidden rounded-2xl border border-line bg-panel">
        <AnimatePresence initial={false}>
          {saved.map((d) => (
            <motion.li
              key={d.id}
              layout="position"
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto", transition: ENTER }}
              exit={rowExit}
              className="border-b border-line last:border-b-0"
            >
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 md:px-5">
                <div className="w-full min-w-0 sm:w-auto sm:flex-1">
                  <p className="truncate text-[14px] font-medium text-ink">{d.name}</p>
                  <p className="mt-0.5 text-[13px] text-ink-2 tabular-nums">
                    {[
                      d.rows ? plural(d.rows, "ledger line") : "",
                      plural(d.tables, "table"),
                      plural(d.documents, "document"),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
                <span className="text-[13px] text-muted tabular-nums">
                  {day.format(new Date(d.createdAt))} · {size(d.bytes)}
                </span>
                {team && confirming !== d.id && (
                  <Btn size="sm" disabled={sharing !== null} onClick={() => void share(d.id)}>
                    {sharing?.id === d.id ? `Sharing… ${Math.round(sharing.sent * 100)}%` : "Share with team"}
                  </Btn>
                )}
                {confirming === d.id ? (
                  <span className="flex items-center gap-2">
                    <span className="text-[13px] text-ink-2">Remove for good?</span>
                    <Btn
                      size="sm"
                      kind="danger"
                      onClick={() => {
                        setConfirming(null);
                        void deleteDataset(d.id).then(onChange, onChange);
                      }}
                    >
                      Remove
                    </Btn>
                    <Btn size="sm" kind="ghost" onClick={() => setConfirming(null)}>
                      Keep
                    </Btn>
                  </span>
                ) : (
                  <Btn size="sm" kind="ghost" onClick={() => setConfirming(d.id)}>
                    Remove
                  </Btn>
                )}
              </div>
            </motion.li>
          ))}
        </AnimatePresence>
      </ul>
    </section>
  );
}
