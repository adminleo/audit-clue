/**
 * Append-only audit trail with a hash chain: every record carries the SHA-256 of the previous one, so deleting,
 * reordering or editing any line breaks every hash after it. Records what we asked for, what we received (with
 * the file's SHA-256) and what we decided; `verifyTrail` recomputes the chain and re-hashes the files on disk.
 */
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { confinedPath } from "../safe-path.ts";

export type TrailRecord = {
  seq: number;
  ts: string;
  kind: string;
  payload: Record<string, unknown>;
  prev: string;
  hash: string;
};

const GENESIS = "0".repeat(64);
const sha256 = (s: string | Uint8Array) => new Bun.CryptoHasher("sha256").update(s).digest("hex");
/** Stable JSON (sorted keys), so the hash never depends on key order. */
const stable = (v: unknown): string =>
  Array.isArray(v)
    ? `[${v.map(stable).join(",")}]`
    : v && typeof v === "object"
      ? `{${Object.keys(v)
          .sort()
          .map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`)
          .join(",")}}`
      : JSON.stringify(v ?? null);
const hashOf = (r: Omit<TrailRecord, "hash">) => sha256(stable(r));

export const trailPath = (logDir: string) => join(logDir, "audit-trail.jsonl");

export function readTrail(path: string): TrailRecord[] {
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as TrailRecord);
}

export function appendTrail(path: string, kind: string, payload: Record<string, unknown>): TrailRecord {
  const last = readTrail(path).at(-1);
  const body = { seq: (last?.seq ?? 0) + 1, ts: new Date().toISOString(), kind, payload, prev: last?.hash ?? GENESIS };
  const record = { ...body, hash: hashOf(body) };
  appendFileSync(path, JSON.stringify(record) + "\n");
  return record;
}

export type TrailProblem = { seq: number; problem: string };

/**
 * Recomputes the chain and, for `document` records, re-hashes the stored file (`payload.path`, `payload.sha256`),
 * reading only inside `docRoots`.
 * Returns every problem found; an empty list means the trail and the files are as recorded.
 */
export function verifyTrail(path: string, docRoots: readonly string[]): { records: number; problems: TrailProblem[] } {
  const records = readTrail(path);
  const problems: TrailProblem[] = [];
  let prev = GENESIS;
  records.forEach((r, i) => {
    const { hash, ...body } = r;
    if (r.seq !== i + 1) problems.push({ seq: r.seq, problem: `sequence gap: expected ${i + 1}` });
    if (r.prev !== prev)
      problems.push({ seq: r.seq, problem: "previous hash does not match: a record was removed or reordered" });
    if (hashOf(body) !== hash) problems.push({ seq: r.seq, problem: "record was edited after it was written" });
    prev = hash;
    if (r.kind === "document") {
      const recorded = typeof r.payload.path === "string" ? r.payload.path : "";
      // The trail is data: a recorded path is only followed inside the document folders.
      let file: string;
      try {
        file = confinedPath(docRoots, recorded);
      } catch {
        problems.push({ seq: r.seq, problem: `path outside the document folders: ${recorded}` });
        return;
      }
      if (!existsSync(file)) problems.push({ seq: r.seq, problem: `file missing: ${file}` });
      else if (sha256(new Uint8Array(readFileSync(file))) !== r.payload.sha256)
        problems.push({ seq: r.seq, problem: `file changed since download: ${file}` });
    }
  });
  return { records: records.length, problems };
}
