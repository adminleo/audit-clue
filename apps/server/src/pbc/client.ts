/**
 * The only way to call /pbc. Caches every response per transaction ID, never repeats an ID,
 * logs every attempt with a reason, enforces a per-dataset unit budget and supports dry-run.
 *
 * A local dataset (`local-<name>`) answers from `data/<dataset>/pbc/<tx_id>/` instead of the API:
 * same cache, log, repeat and budget rules, nothing leaves the machine.
 *
 * Units are counted from our own log of live requests (one per tx_id) and, before every live
 * request, from the server's metered_units for the whole team: the token is shared, so a
 * teammate's requests count against the same budget. Requests run one at a time (≤1 call per
 * second, SCOPE §3), so budget and repeat checks never race.
 */
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import type { z } from "zod";
import { PbcLogEntry, PLANNER_BATCH_LIMIT, TxId, type Unavailable, type WbSendBody } from "@audit-clue/contracts";
import { appendTrail, trailPath } from "../audit/trail.ts";
import type { Config } from "../config.ts";
import { assertSafeId, inside, safeFileName } from "../safe-path.ts";
import { entryKey, type SharedRequests } from "./shared.ts";

export const MAX_IDS_PER_REQUEST = PLANNER_BATCH_LIMIT;
const MIN_REQUEST_GAP_MS = 1000;

export type PbcDocument = {
  document_id: string;
  filename: string;
  content_type: string;
  bytes?: number;
  sha256?: string;
  download_path: string;
};

export type PbcResponse = {
  request_id?: string;
  documents?: PbcDocument[];
  unavailable?: Unavailable[];
  metered?: { transaction_units?: number };
  _requested_ids?: string[];
};

export class RequestReviewChanged extends Error {
  readonly status = 409;
}

export class PbcClient {
  readonly pbcDir: string;
  readonly docDir: string;
  readonly logPath: string;
  /** Documents of a local dataset, one folder per transaction ID. */
  readonly localDir: string;
  private queue: Promise<unknown> = Promise.resolve();
  private lastSentAt = 0;
  /** True when requests are shared with the team (ClickHouse Cloud). */
  get sharing(): boolean {
    return this.shared !== null;
  }

  /** Goes up whenever the team's requests, answers or documents arrive here: whoever caches on it reads again. */
  generation = 0;

  constructor(
    readonly cfg: Config,
    private readonly http: typeof fetch = fetch,
    /** The team's request log in ClickHouse Cloud (pbc/shared.ts); null keeps everything on this machine. */
    private readonly shared: SharedRequests | null = null,
  ) {
    this.pbcDir = join(cfg.cacheDir, "pbc");
    this.docDir = join(cfg.cacheDir, "docs");
    this.logPath = join(cfg.logDir, "pbc.jsonl");
    this.localDir = join(cfg.dataDir, "pbc");
    for (const dir of [this.pbcDir, this.docDir, cfg.logDir]) mkdirSync(dir, { recursive: true });
  }

  // ---- state ---------------------------------------------------------------
  log(): PbcLogEntry[] {
    if (!existsSync(this.logPath)) return [];
    return readFileSync(this.logPath, "utf8")
      .split("\n")
      .filter((line) => line.trim())
      .map((line) => PbcLogEntry.parse(JSON.parse(line)));
  }

  unitsUsed(): number {
    return this.log()
      .filter((e) => e.mode === "live")
      .reduce((sum, e) => sum + e.units_charged, 0);
  }

  requestedIds(): Set<string> {
    return new Set(this.log().flatMap((e) => (e.mode === "live" ? e.tx_ids : [])));
  }

  cached(txId: string): PbcResponse | null {
    // Only real entry numbers become file names; anything else is simply not cached.
    if (!TxId.safeParse(txId).success) return null;
    const path = inside(this.pbcDir, `${txId}.json`);
    return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : null;
  }

  cachedIds(): string[] {
    return readdirSync(this.pbcDir)
      .filter((name) => name.endsWith(".json"))
      .map((name) => name.slice(0, -5))
      .sort();
  }

  cachedResponses(): PbcResponse[] {
    return readdirSync(this.pbcDir)
      .filter((f) => f.endsWith(".json"))
      .map((f) => JSON.parse(readFileSync(join(this.pbcDir, f), "utf8")));
  }

  receivedDocumentIds(): Set<string> {
    return new Set(this.cachedResponses().flatMap((r) => (r.documents ?? []).map((d) => d.document_id)));
  }

  private append(entry: z.input<typeof PbcLogEntry>): PbcLogEntry {
    const parsed = PbcLogEntry.parse(entry);
    appendFileSync(this.logPath, JSON.stringify(parsed) + "\n");
    appendTrail(trailPath(this.cfg.logDir), `pbc_${parsed.mode}`, parsed as unknown as Record<string, unknown>);
    return parsed;
  }

  private headers(): Record<string, string> {
    if (!this.cfg.token) throw new Error("AUDIT_CLUE_TOKEN missing in .env");
    return { Authorization: `Bearer ${this.cfg.token}` };
  }

  // ---- the team's shared log (pbc/shared.ts) ----------------------------------
  /** Logs a live request and hands it to the team's log; a failed upload never fails the request. */
  private share(entry: z.input<typeof PbcLogEntry>, response: PbcResponse, sentBy: string): PbcLogEntry {
    const parsed = this.append(entry);
    if (this.shared)
      this.shared
        .push(
          parsed,
          parsed.tx_ids.map((tx_id) => ({ tx_id, response })),
          { sent_by: sentBy, host: hostname() },
        )
        .catch((err: Error) => console.warn(`[pbc] request not shared with the team: ${err.message}`));
    return parsed;
  }

  /**
   * Reads the team's requests on this dataset into this machine's cache and log: responses not cached here are
   * written as if they had been answered here, and live requests not logged here are added (their units count
   * against the shared budget). Nothing already here is changed. This machine's own live requests the team's log
   * lacks are uploaded. Returns how many requests and responses were added here.
   */
  async syncShared(): Promise<{ entries: number; responses: number }> {
    if (!this.shared) return { entries: 0, responses: 0 };
    const { entries, responses } = await this.shared.pull();
    let added = 0;
    for (const r of responses) {
      if (!TxId.safeParse(r.tx_id).success) continue;
      const path = inside(this.pbcDir, `${r.tx_id}.json`);
      if (existsSync(path)) continue;
      await Bun.write(path, JSON.stringify(r.response, null, 2));
      added += 1;
    }
    const mine = this.log().filter((e) => e.mode === "live");
    const here = new Set(mine.map(entryKey));
    const fresh = entries.filter((e) => e.mode === "live" && e.dataset === this.cfg.dataset && !here.has(entryKey(e)));
    for (const e of fresh) appendFileSync(this.logPath, JSON.stringify(e) + "\n");
    // Two ways: this machine's own live requests the team's log does not have yet (sent before sharing) go up.
    const there = new Set(entries.map(entryKey));
    for (const e of mine.filter((x) => !there.has(entryKey(x))))
      await this.shared.push(
        e,
        e.tx_ids.flatMap((tx_id) => {
          const response = this.cached(tx_id);
          return response ? [{ tx_id, response }] : [];
        }),
        { sent_by: "", host: hostname() },
      );
    if (fresh.length || added) this.generation += 1;
    return { entries: fresh.length, responses: added };
  }

  /**
   * Every document an answer here lists but this machine does not hold yet (a teammate's request, or a download that
   * failed): fetched one by one from the API (GET /api/{ds}/documents/{id}: free, not metered), checked against the
   * server's X-Content-SHA256 and cached. Without a token nothing is fetched: those documents are on another machine.
   * A failed document is tried again on the next call. Local datasets copy from their folders.
   */
  async fetchMissingDocuments(): Promise<{ fetched: number; elsewhere: number; failed: number }> {
    let fetched = 0;
    let elsewhere = 0;
    let failed = 0;
    const seen = new Set<string>();
    for (const res of this.cachedResponses())
      for (const doc of res.documents ?? []) {
        if (seen.has(doc.document_id) || existsSync(this.localPath(doc))) continue;
        seen.add(doc.document_id);
        if (!this.cfg.local && !this.cfg.token) {
          elsewhere += 1;
          continue;
        }
        try {
          await this.download(doc);
          fetched += 1;
        } catch (err) {
          failed += 1;
          console.warn(`[pbc] ${doc.document_id} not fetched: ${(err as Error).message}`);
        }
      }
    if (fetched) this.generation += 1;
    return { fetched, elsewhere, failed };
  }

  // ---- request -------------------------------------------------------------
  /** Request documents for txIds. Cached IDs are served from disk and cost nothing. */
  request(
    txIds: string[],
    reason: string,
    leadId: string | null = null,
    approval?: WbSendBody,
    /** The signed-in user who sends it, for the team's log. */
    sentBy = "",
  ): Promise<PbcLogEntry> {
    if (!reason || reason.trim().length < 10) {
      return Promise.reject(new Error("every request needs a written reason (>= 10 chars)"));
    }
    const ids = [...new Set(txIds)];
    if (ids.length > MAX_IDS_PER_REQUEST) {
      return Promise.reject(new Error(`at most ${MAX_IDS_PER_REQUEST} IDs per request`));
    }
    const run = this.queue.then(() => this.send(ids, reason, leadId, approval, sentBy));
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async send(
    ids: string[],
    reason: string,
    leadId: string | null,
    approval?: WbSendBody,
    sentBy = "",
  ): Promise<PbcLogEntry> {
    let used = this.unitsUsed();
    const key = `ac-${new Bun.CryptoHasher("sha256")
      .update(`${this.cfg.dataset}|${[...ids].sort().join(",")}`)
      .digest("hex")
      .slice(0, 40)}`;
    const budget = { limit: this.cfg.budget, used_before: used, used_after: used };
    const base = { dataset: this.cfg.dataset, tx_ids: ids, reason, lead_id: leadId, idempotency_key: key, budget };

    const requested = this.requestedIds();
    const cached = ids.filter((t) => this.cached(t) !== null);
    if (approval) {
      const approvedIds = new Set(approval.tx_ids);
      const charge = this.cfg.dryRun || this.cfg.local ? 0 : ids.length - cached.length;
      if (
        this.cfg.dataset !== approval.dataset ||
        this.cfg.dryRun !== approval.dry_run ||
        approvedIds.size !== ids.length ||
        ids.some((id) => !approvedIds.has(id)) ||
        charge > approval.max_units
      ) {
        throw new RequestReviewChanged("The request has changed. Review the entries, dataset and cost again.");
      }
    }
    const repeat = ids.filter((t) => requested.has(t) && !cached.includes(t));
    if (cached.length && cached.length === ids.length) {
      const docs = cached.flatMap((t) => (this.cached(t)?.documents ?? []).map((d) => d.document_id));
      return this.append({ ...base, mode: "cache_hit", document_ids: [...new Set(docs)] });
    }
    if (cached.length || repeat.length) {
      const already = [...new Set([...cached, ...repeat])].sort();
      return this.append({
        ...base,
        mode: "blocked_repeat",
        error: `already requested: ${already.join(", ")}; request only new IDs`,
      });
    }
    if (used + ids.length > this.cfg.budget) {
      return this.append({
        ...base,
        mode: "blocked_budget",
        error: `budget ${this.cfg.budget} would be exceeded (${used} used)`,
      });
    }
    if (this.cfg.local) return this.serveLocal(ids, base, used);
    if (this.cfg.dryRun) return this.append({ ...base, mode: "dry_run" });

    // The team may have spent units elsewhere with the same token; without that number we do not spend.
    const team = await this.teamUnitsUsed().catch((err: Error) => err);
    if (team instanceof Error) {
      return this.append({ ...base, mode: "blocked_budget", error: `team usage unavailable: ${team.message}` });
    }
    if (team > used) {
      budget.used_before = budget.used_after = used = team;
      if (used + ids.length > this.cfg.budget) {
        return this.append({
          ...base,
          budget,
          mode: "blocked_budget",
          error: `budget ${this.cfg.budget} would be exceeded (${used} used by the team)`,
        });
      }
    }

    const url = `${this.cfg.baseUrl}/api/${this.cfg.dataset}/pbc`;
    const init = {
      method: "POST",
      headers: { ...this.headers(), "Content-Type": "application/json", "Idempotency-Key": key },
      body: JSON.stringify({ transaction_ids: ids }),
    };
    let res: Response | undefined;
    for (let attempt = 0; attempt < 5; attempt++) {
      res = await this.paced(url, init);
      if (res.status !== 429 && res.status !== 503) break;
      await Bun.sleep(Number(res.headers.get("Retry-After") ?? 2 ** attempt) * 1000);
    }
    if (!res || res.status !== 200) {
      const body = res?.headers.get("content-type")?.startsWith("application/json")
        ? ((await res.json()) as { code?: string; message?: string; reason?: string })
        : { message: (await res?.text())?.slice(0, 300) };
      return this.append({
        ...base,
        mode: "error",
        http_status: res?.status ?? null,
        error: `${body.code}: ${body.message} ${body.reason ?? ""}`.trim(),
      });
    }
    const data = (await res.json()) as PbcResponse;
    const units = data.metered?.transaction_units || ids.length;
    // Cache the whole response under each ID; per-ID attribution is not given by the server.
    for (const t of ids) {
      await Bun.write(
        inside(this.pbcDir, `${TxId.parse(t)}.json`),
        JSON.stringify({ ...data, _requested_ids: ids }, null, 2),
      );
    }
    return this.share(
      {
        ...base,
        mode: "live",
        units_charged: units,
        http_status: 200,
        request_id: data.request_id ?? null,
        budget: { ...budget, used_after: used + units },
        document_ids: (data.documents ?? []).map((d) => d.document_id),
        unavailable: data.unavailable ?? [],
      },
      { ...data, _requested_ids: ids },
      sentBy,
    );
  }

  /** Answers a request from the local dataset's folders, shaped like the API's response. */
  private async serveLocal(
    ids: string[],
    base: Omit<z.input<typeof PbcLogEntry>, "mode">,
    used: number,
  ): Promise<PbcLogEntry> {
    const documents: PbcDocument[] = [];
    const unavailable: Unavailable[] = [];
    for (const t of ids) {
      const dir = inside(this.localDir, TxId.parse(t));
      const files = existsSync(dir)
        ? readdirSync(dir)
            .filter((f) => !f.startsWith("."))
            .sort()
        : [];
      if (!files.length)
        unavailable.push({ reference: t, status: "not_found", reason: "no documents in the local dataset" });
      for (const f of files) {
        const name = safeFileName(f);
        documents.push({
          document_id: `${t}-${documents.length + 1}`,
          filename: name,
          content_type: Bun.file(inside(dir, name)).type.split(";")[0] ?? "application/octet-stream",
          bytes: statSync(inside(dir, name)).size,
          download_path: `/local/${t}/${name}`,
        });
      }
    }
    const data: PbcResponse = {
      request_id: `local-${Date.now()}`,
      documents,
      unavailable,
      metered: { transaction_units: ids.length },
    };
    for (const t of ids) {
      await Bun.write(
        inside(this.pbcDir, `${TxId.parse(t)}.json`),
        JSON.stringify({ ...data, _requested_ids: ids }, null, 2),
      );
    }
    const budget = { limit: this.cfg.budget, used_before: used, used_after: used + ids.length };
    return this.append({
      ...base,
      mode: "live",
      units_charged: ids.length,
      http_status: 200,
      request_id: data.request_id ?? null,
      budget,
      document_ids: documents.map((d) => d.document_id),
      unavailable,
    });
  }

  // ---- documents (downloads are not metered, SCOPE F10) ---------------------
  /** Cache file for a document. Its ID and name come from the API, so both are checked before they touch the disk. */
  localPath(doc: Pick<PbcDocument, "document_id" | "filename">): string {
    return inside(this.docDir, `${assertSafeId(doc.document_id, "document_id")}__${safeFileName(doc.filename)}`);
  }

  /** Download URL on the configured host only: the path comes from the API response. */
  downloadUrl(downloadPath: string): string {
    const base = new URL(this.cfg.baseUrl);
    if (!downloadPath.startsWith("/api/") || downloadPath.startsWith("//")) {
      throw new Error(`unexpected download_path ${JSON.stringify(downloadPath)}`);
    }
    const url = new URL(downloadPath, base);
    if (url.origin !== base.origin) throw new Error("download_path leaves the configured host");
    return url.href;
  }

  async download(doc: PbcDocument): Promise<string> {
    const path = this.localPath(doc);
    if (existsSync(path)) return path;
    if (this.cfg.local) {
      const [, , txId, name] = doc.download_path.split("/");
      copyFileSync(inside(inside(this.localDir, TxId.parse(txId ?? "")), safeFileName(name ?? "")), path);
      return path;
    }
    const res = await this.http(this.downloadUrl(doc.download_path), { headers: this.headers() });
    if (!res.ok) throw new Error(`download ${doc.document_id} failed: HTTP ${res.status}`);
    const body = new Uint8Array(await res.arrayBuffer());
    const expected = res.headers.get("X-Content-SHA256");
    if (expected && new Bun.CryptoHasher("sha256").update(body).digest("hex") !== expected.toLowerCase()) {
      throw new Error(`checksum mismatch for ${doc.document_id}`);
    }
    await Bun.write(path, body);
    appendTrail(trailPath(this.cfg.logDir), "document", {
      document_id: doc.document_id,
      filename: doc.filename,
      path,
      sha256: new Bun.CryptoHasher("sha256").update(body).digest("hex"),
      server_sha256: expected,
    });
    return path;
  }

  /** Every call to the API counts toward its rate limit, so all of them keep the same gap. */
  private async paced(url: string, init: RequestInit): Promise<Response> {
    await Bun.sleep(Math.max(0, this.lastSentAt + MIN_REQUEST_GAP_MS - Date.now()));
    this.lastSentAt = Date.now();
    return this.http(url, init);
  }

  /** Units the server has metered for the whole team on this dataset. */
  async teamUnitsUsed(): Promise<number> {
    const res = await this.paced(`${this.cfg.baseUrl}/api/${this.cfg.dataset}/usage`, { headers: this.headers() });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const units = ((await res.json()) as { metered_units?: unknown }).metered_units;
    if (typeof units !== "number" || !Number.isFinite(units) || units < 0) throw new Error("no metered_units");
    return units;
  }

  async usage(): Promise<unknown> {
    const res = await this.http(`${this.cfg.baseUrl}/api/${this.cfg.dataset}/usage`, { headers: this.headers() });
    if (!res.ok) throw new Error(`usage failed: HTTP ${res.status}`);
    return res.json();
  }

  /** The server's results for our team on this dataset (culprits found, accusations scored). Costs no units. */
  async team(): Promise<unknown> {
    if (this.cfg.local) throw new Error("local datasets have no challenge results");
    const res = await this.paced(`${this.cfg.baseUrl}/api/${this.cfg.dataset}/team`, { headers: this.headers() });
    if (!res.ok) throw new Error(`team results failed: HTTP ${res.status}`);
    return res.json();
  }
}
