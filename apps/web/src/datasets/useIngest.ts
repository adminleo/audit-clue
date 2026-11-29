/**
 * The Datasets tab's processing state: one job per dropped file, run by two workers. Data files (CSV, gzip) go to
 * one and everything docling reads (archives, documents, scans) to the other, so docling's module and the OCR models
 * load at most once. Jobs start the moment files arrive; the screen derives every count from this state.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { FileKind, FromWorker, JobResult, Stage } from "./protocol.ts";

export type EntryState = {
  path: string;
  size: number;
  kind: FileKind;
  state: "waiting" | "working" | "done" | "skipped" | "failed";
  note?: string;
};

export type FileJob = {
  id: string;
  file: File;
  kind: FileKind | null;
  status: "waiting" | "working" | "done" | "failed";
  stage?: Stage;
  done: number;
  total: number;
  note?: string;
  entries?: EntryState[];
  result?: JobResult;
  error?: string;
  /** When the job finished or failed (for the clock). */
  endedAt?: number;
};

export type ModelDownload = { loaded: number; total: number };

type Which = "data" | "docs";
const route = (f: File): Which => (/\.(csv|tsv|gz)$/i.test(f.name) ? "data" : "docs");
const same = (a: File, b: File) => a.name === b.name && a.size === b.size && a.lastModified === b.lastModified;

function reduce(j: FileJob, m: FromWorker, at: number): FileJob {
  switch (m.type) {
    case "kind":
      return { ...j, kind: m.kind, status: "working" };
    case "progress":
      return { ...j, status: "working", stage: m.stage, done: m.done, total: m.total, note: m.note ?? j.note };
    case "entries":
      return { ...j, entries: m.entries.map((e) => ({ ...e, state: "waiting" })) };
    case "entry":
      return {
        ...j,
        entries: j.entries?.map((e) => (e.path === m.path ? { ...e, state: m.state, note: m.note } : e)),
      };
    case "done":
      return { ...j, status: "done", result: m.result, note: undefined, endedAt: at };
    case "failed":
      return { ...j, status: "failed", error: m.message, note: undefined, endedAt: at };
    default:
      return j;
  }
}

export function useIngest() {
  const [jobs, setJobs] = useState<FileJob[]>([]);
  const [models, setModels] = useState<ModelDownload | null>(null);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const workers = useRef<Partial<Record<Which, Worker>>>({});
  const owner = useRef(new Map<string, Which>());

  const onMessage = useCallback((e: MessageEvent<FromWorker>) => {
    const m = e.data;
    if (m.type === "models") return setModels({ loaded: m.loaded, total: m.total });
    const at = Date.now();
    setJobs((js) => js.map((j) => (j.id === m.job ? reduce(j, m, at) : j)));
  }, []);

  const worker = useCallback(
    (which: Which) => {
      let w = workers.current[which];
      if (!w) {
        w = new Worker(new URL("./ingest.worker.ts", import.meta.url), { type: "module", name: `ingest-${which}` });
        w.onmessage = onMessage;
        // A worker that dies (out of memory, a crash in the WebAssembly) fails its own unfinished jobs.
        w.onerror = (ev) => {
          ev.preventDefault();
          delete workers.current[which];
          setJobs((js) =>
            js.map((j) =>
              owner.current.get(j.id) === which && (j.status === "working" || j.status === "waiting")
                ? { ...j, status: "failed", error: "Reading stopped unexpectedly. Remove the file and drop it again." }
                : j,
            ),
          );
        };
        workers.current[which] = w;
      }
      return w;
    },
    [onMessage],
  );

  useEffect(
    () => () => {
      for (const w of Object.values(workers.current)) w?.terminate();
      workers.current = {};
    },
    [],
  );

  // The clock runs from the first file of a batch until the last job settles.
  const settled = jobs.length > 0 && jobs.every((j) => j.status === "done" || j.status === "failed");
  const finishedAt = settled ? Math.max(...jobs.map((j) => j.endedAt ?? 0)) : null;

  // The files in the list, kept in step synchronously: two quick drops must not read the same file twice, and the
  // posts to the workers stay out of React's state updaters (which may run twice in development).
  const listed = useRef(new Map<string, File>());

  const addFiles = useCallback(
    (files: File[]) => {
      const fresh = files.filter((f) => ![...listed.current.values()].some((l) => same(l, f)));
      if (!fresh.length) return;
      const added = fresh.map<FileJob>((file) => ({
        id: crypto.randomUUID(),
        file,
        kind: null,
        status: "waiting",
        done: 0,
        total: 0,
      }));
      for (const job of added) {
        const which = route(job.file);
        listed.current.set(job.id, job.file);
        owner.current.set(job.id, which);
        worker(which).postMessage({ type: "process", job: job.id, file: job.file });
      }
      setJobs((js) => [...js, ...added]);
      // A drop after everything settled starts a new clock; a drop mid-reading joins the running one.
      setStartedAt((s) => (s === null || finishedAt !== null ? Date.now() : s));
    },
    [worker, finishedAt],
  );

  const remove = useCallback((id: string) => {
    const which = owner.current.get(id);
    if (which) workers.current[which]?.postMessage({ type: "cancel", job: id });
    owner.current.delete(id);
    listed.current.delete(id);
    setJobs((js) => js.filter((j) => j.id !== id));
  }, []);

  /** A fresh batch: the list empties, the workers (and what they loaded) stay. */
  const reset = useCallback(() => {
    for (const [id, which] of owner.current) workers.current[which]?.postMessage({ type: "cancel", job: id });
    owner.current.clear();
    listed.current.clear();
    setJobs([]);
    setModels(null);
    setStartedAt(null);
  }, []);

  return { jobs, models, startedAt, finishedAt, settled, addFiles, remove, reset };
}
