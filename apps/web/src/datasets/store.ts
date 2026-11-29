/**
 * Saved datasets live in this browser's IndexedDB: localStorage holds about 5 MB of text, a ledger alone is often
 * five times that. Two stores: the datasets themselves, and their one-line summaries for the list (so listing never
 * reads a ledger). Saving asks the browser to keep the data (persistent storage) so it is not evicted under pressure.
 */
import type { DatasetSummary, StoredDataset } from "./protocol.ts";

const DB = "audit-clue-datasets";
const DATASETS = "datasets";
const SUMMARIES = "summaries";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(DATASETS, { keyPath: "id" });
      req.result.createObjectStore(SUMMARIES, { keyPath: "id" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("This browser would not open its local database."));
    req.onblocked = () => reject(new Error("Close the app's other tabs and try again."));
  });
}

/** Runs `work` in one transaction and resolves when it commits. */
async function tx<T>(mode: IDBTransactionMode, work: (t: IDBTransaction) => T): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const t = db.transaction([DATASETS, SUMMARIES], mode);
      const out = work(t);
      t.oncomplete = () => resolve(out);
      t.onerror = () => reject(t.error ?? new Error("The browser could not save the dataset."));
      t.onabort = () =>
        reject(
          t.error?.name === "QuotaExceededError"
            ? new Error("There is not enough space in this browser for the dataset.")
            : (t.error ?? new Error("Saving stopped.")),
        );
    });
  } finally {
    db.close();
  }
}

const request = <T>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });

/** About how much space a dataset takes: the compressed ledger plus its tables and documents as text. */
export function sizeOf(d: Omit<StoredDataset, "id" | "name" | "createdAt">): number {
  const text = new TextEncoder().encode(
    JSON.stringify([d.tables, d.documents, d.skipped, d.checks, d.ledger && { ...d.ledger, csv: null }]),
  ).byteLength;
  return text + (d.ledger?.csv.size ?? 0);
}

export async function saveDataset(d: StoredDataset): Promise<DatasetSummary> {
  // Best effort: the browser may decline; the data is saved either way (it is then evictable under pressure).
  await navigator.storage?.persist?.().catch(() => false);
  const summary: DatasetSummary = {
    id: d.id,
    name: d.name,
    createdAt: d.createdAt,
    bytes: sizeOf(d),
    rows: d.ledger?.stats.rows ?? 0,
    tables: d.tables.length,
    documents: d.documents.length,
  };
  await tx("readwrite", (t) => {
    t.objectStore(DATASETS).put(d);
    t.objectStore(SUMMARIES).put(summary);
  });
  return summary;
}

/** Newest first. */
export async function listDatasets(): Promise<DatasetSummary[]> {
  const db = await open();
  try {
    const all = await request(
      db.transaction(SUMMARIES).objectStore(SUMMARIES).getAll() as IDBRequest<DatasetSummary[]>,
    );
    return all.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  } finally {
    db.close();
  }
}

export async function loadDataset(id: string): Promise<StoredDataset | undefined> {
  const db = await open();
  try {
    return await request(
      db.transaction(DATASETS).objectStore(DATASETS).get(id) as IDBRequest<StoredDataset | undefined>,
    );
  } finally {
    db.close();
  }
}

export async function deleteDataset(id: string): Promise<void> {
  await tx("readwrite", (t) => {
    t.objectStore(DATASETS).delete(id);
    t.objectStore(SUMMARIES).delete(id);
  });
}

/** How much of this browser's space the app uses, and whether the browser promised to keep it. */
export async function storageUse(): Promise<{ usage: number; quota: number; persisted: boolean } | null> {
  if (!navigator.storage?.estimate) return null;
  const [{ usage = 0, quota = 0 }, persisted] = await Promise.all([
    navigator.storage.estimate(),
    navigator.storage.persisted?.().catch(() => false) ?? Promise.resolve(false),
  ]);
  return { usage, quota, persisted };
}
