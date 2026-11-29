/** Backend HTTP API (CONTRACTS.md), consumed by apps/web. `?dataset=` defaults to config. */
import { existsSync, statSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { z } from "zod";
import {
  type AccusationDraft,
  Dataset,
  type AccuseStatus,
  type Document,
  type EspressoStatus,
  type FigurePreset,
  FigureRequest,
  LlmCall,
  PbcRequestBody,
  ProofOverride,
} from "@audit-clue/contracts";
import { type Config, homeDir, loadConfig, ROOT } from "../config.ts";
import { Cloud } from "../cloud.ts";
import { syntheticBenchmarkRoutes } from "../benchmark/routes.ts";
import type { Db } from "../db.ts";
import { openDbProcess } from "../db-process.ts";
import { ensureDetectorLeads } from "../detectors/run.ts";
import { documentHeaders, withSecurityHeaders } from "./headers.ts";
import { previewHealth } from "./preview-health.ts";
import { EspressoClient } from "../espresso/client.ts";
import { FigureStore } from "../espresso/figures.ts";
import { PRESETS } from "../espresso/presets.ts";
import { ensureGraph, entries, personCase } from "../graph/index.ts";
import { graphRoutes } from "../graph/routes.ts";
import { readReceived } from "../evidence/index.ts";
import { ingest } from "../ingest/index.ts";
import { AccuseClient, AccuseRefused, accuseGates, accusePayload, gateStatus, type StaffEntry } from "../pbc/accuse.ts";
import { PbcClient, type PbcDocument, RequestReviewChanged } from "../pbc/client.ts";
import { nextRequest, settledTargetsFromStore } from "../planner/index.ts";
import { Store } from "../store.ts";
import { indexExpense } from "../review/expense.ts";
import { pickUpDocuments } from "../review/pickup.ts";
import { latestVerdicts, proveDraft, recordOverride } from "../review/proof.ts";
import { validateDraft } from "../review/validate.ts";
import { AuthError, createAuth } from "../auth/routes.ts";
import { AuthStore } from "../auth/store.ts";
import { type DesktopOptions, desktopRoutes } from "../desktop/runtime.ts";
import { llmRoutes } from "../llm/routes.ts";
import { SharedRequests } from "../pbc/shared.ts";
import { setWithdrawal, SharedWithdrawals, syncWithdrawals, withWithdrawals } from "../review/withdraw.ts";
import { narrativeRunner } from "../llm/narrative.ts";
import { suspicionRunner } from "../llm/suspicion.ts";
import { loadLlmConfig } from "../llm/model.ts";
import { ensureAutoDrafts, plannedEntry, recordPaths } from "../review/auto-drafts.ts";
import { opinionRunner } from "../llm/second_opinion.ts";
import type { PreviewRuntime } from "../preview/runtime.ts";
import { listTeamDrafts, pushTeamDrafts, recordTeamDraft } from "../teams/drafts.ts";
import { prepareDrafts } from "../review/prepare.ts";
import { teamDatasetGate, teamDatasetId } from "../teams/open.ts";
import { teamRoutes } from "../teams/routes.ts";
import { teamOf } from "../teams/teams.ts";
import { WbError, workbenchFor, workbenchRoutes } from "../workbench/routes.ts";

type Ctx = {
  cfg: Config;
  db: Db;
  pbc: PbcClient;
  store: Store;
  figures: FigureStore;
  /** Withdrawn accusations shared with the team (review/withdraw.ts); null without ClickHouse Cloud. */
  withdrawals: SharedWithdrawals | null;
};

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const ESPRESSO_STATUS_TTL_MS = 60_000;

/** Figure SVGs come from a third party: serve them inert (no scripts, no outside loads). */
const FIGURE_HEADERS = {
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:",
  "X-Content-Type-Options": "nosniff",
};

/** How often every machine reads the team's shared request log (pbc/shared.ts). */
const TEAM_SYNC_MS = 30_000;
const teamSyncs = new Map<string, Promise<void>>();

/**
 * The team's requests on this machine: pulls the shared log (pbc/shared.ts), fetches every document an answer lists
 * that is not here yet (free, checksum-checked; without a token they stay on the other machine), and reads what
 * arrived, so evidence, attribution and the accuse gates see it. One run at a time per dataset; never throws.
 */
function syncTeam(ctx: Ctx): Promise<void> {
  const running = teamSyncs.get(ctx.cfg.dataset);
  if (running) return running;
  const run = (async () => {
    const added = await ctx.pbc.syncShared();
    const docs = await ctx.pbc.fetchMissingDocuments();
    if (docs.elsewhere) console.info(`[pbc] ${docs.elsewhere} documents are on another machine (no token here)`);
    if (added.responses || docs.fetched) {
      await readReceived(ctx.cfg, ctx.db, ctx.pbc, { download: false });
      ctx.pbc.generation += 1;
    }
  })()
    .catch((err: Error) => console.warn(`[pbc] team requests not read: ${err.message}`))
    .finally(() => teamSyncs.delete(ctx.cfg.dataset));
  teamSyncs.set(ctx.cfg.dataset, run);
  return run;
}

const WithdrawBody = z.object({ withdrawn: z.boolean(), reason: z.string().trim().min(5).max(500) });

/** The team's withdrawals are read at most every 30 s, in the background (a page never waits for the cloud). */
const withdrawalSyncAt = new Map<string, number>();
function syncWithdrawalsSoon(ctx: Ctx) {
  if (!ctx.withdrawals) return;
  const last = withdrawalSyncAt.get(ctx.cfg.dataset) ?? 0;
  if (Date.now() - last < 30_000) return;
  withdrawalSyncAt.set(ctx.cfg.dataset, Date.now());
  void syncWithdrawals(ctx.cfg, ctx.withdrawals).catch((err: Error) =>
    console.warn(`[drafts] team withdrawals not read: ${err.message}`),
  );
}

/** The team dataset the browser has open (web `dataset.ts`); admin data and the benchmarks never follow it. */
export const DATASET_COOKIE = "audit_clue_dataset";
export function openDatasetOf(req: Request): string | undefined {
  const url = new URL(req.url);
  const asked = url.searchParams.get("dataset");
  if (asked !== null) return asked;
  if (url.pathname.startsWith("/api/admin/") || url.pathname.startsWith("/api/benchmarks/")) return undefined;
  const cookie = (req.headers.get("cookie") ?? "")
    .split(/;\s*/)
    .find((c) => c.startsWith(`${DATASET_COOKIE}=`))
    ?.slice(DATASET_COOKIE.length + 1);
  const value = cookie ? decodeURIComponent(cookie) : undefined;
  // Only a team dataset is taken from the cookie: a stale or odd value falls back to the configured dataset.
  return value && teamDatasetId(value) !== null && Dataset.safeParse(value).success ? value : undefined;
}

/**
 * One chDB session, PBC client and store per dataset; ingests the free data on first use. The dataset is `?dataset=`,
 * else the open team dataset (`openDatasetOf`), else the configured one. A team dataset (`local-team-*`) goes
 * through `teamGate` on every request: membership is checked and the first open copies it from ClickHouse into
 * `data/<dataset>/` (teams/open.ts), before its chDB is opened.
 */
function makeContext(
  espresso: EspressoClient,
  preview?: PreviewRuntime,
  teamGate?: (req: Request, datasetId: string, dataDir: string) => Promise<void>,
) {
  const contexts = new Map<string, Promise<Ctx>>();
  return async (req: Request): Promise<Ctx> => {
    const dataset = preview ? (new URL(req.url).searchParams.get("dataset") ?? undefined) : openDatasetOf(req);
    if (preview && dataset !== undefined && dataset !== preview.cfg.dataset)
      throw new HttpError(404, "only the synthetic dataset is available");
    const cfg = preview?.cfg ?? loadConfig(dataset);
    const teamDataset = preview ? null : teamDatasetId(cfg.dataset);
    if (teamDataset !== null) {
      if (!teamGate) throw new HttpError(404, "team datasets are not available here");
      await teamGate(req, teamDataset, cfg.dataDir);
    }
    let ctx = contexts.get(cfg.dataset);
    if (!ctx) {
      ctx = (async () => {
        // chDB holds one data directory per process: each dataset gets its own child process (db-process.ts).
        const db = preview?.db ?? (await openDbProcess(cfg.dataDir));
        try {
          if (!preview) await ingest(cfg, db);
          await ensureDetectorLeads(cfg, db);
          if (!preview) await ensureGraph(db, cfg.dataset);
          // Requests are shared with the team through ClickHouse Cloud; local datasets stay on this machine.
          const shared =
            !preview && !cfg.local && cfg.clickhouse
              ? new SharedRequests(new Cloud(cfg.clickhouse), cfg.dataset)
              : null;
          const pbc = new PbcClient(cfg, fetch, shared);
          const withdrawals =
            !preview && !cfg.local && cfg.clickhouse
              ? new SharedWithdrawals(new Cloud(cfg.clickhouse), cfg.dataset)
              : null;
          const ready: Ctx = {
            cfg,
            db,
            pbc,
            store: new Store(cfg),
            figures: new FigureStore(cfg, espresso),
            withdrawals,
          };
          if (pbc.sharing) {
            // Every machine (prod included) takes in the team's requests and their documents on its own clock,
            // not only when someone opens a page: the reader, attribution and the accuse gates see them.
            void syncTeam(ready);
            setInterval(() => void syncTeam(ready), TEAM_SYNC_MS).unref();
          }
          return ready;
        } catch (error) {
          if (!preview) db.close();
          throw error;
        }
      })();
      ctx.catch(() => contexts.delete(cfg.dataset));
      contexts.set(cfg.dataset, ctx);
    }
    return ctx;
  };
}

/** The records files a dataset holds (`company/supplier-list.csv`, …): the unpacked records folder, or the zip's list. */
/** Received PBC documents with the transaction IDs whose requests returned them. */
function receivedDocuments(pbc: PbcClient): Map<string, { doc: PbcDocument; txIds: Set<string> }> {
  const docs = new Map<string, { doc: PbcDocument; txIds: Set<string> }>();
  for (const res of pbc.cachedResponses()) {
    for (const doc of res.documents ?? []) {
      const entry = docs.get(doc.document_id) ?? { doc, txIds: new Set<string>() };
      for (const t of res._requested_ids ?? []) entry.txIds.add(t);
      docs.set(doc.document_id, entry);
    }
  }
  return docs;
}

function documentIdsByTx(pbc: PbcClient): (txId: string) => string[] {
  const docs = [...receivedDocuments(pbc).values()];
  return (txId) => docs.filter((d) => d.txIds.has(txId)).map((d) => d.doc.document_id);
}

/** Resolves a path under `dir`, refusing anything that escapes it. */
export function safeJoin(dir: string, relative: string): string {
  const base = resolve(dir);
  const path = resolve(base, decodeURIComponent(relative));
  if (!path.startsWith(base + sep)) throw new HttpError(400, "path outside the allowed directory");
  return path;
}

const WEB_DIST = Bun.env.AUDIT_CLUE_WEB_DIST ? resolve(Bun.env.AUDIT_CLUE_WEB_DIST) : join(ROOT, "apps", "web", "dist");

type Handler = (req: Request & { params: Record<string, string> }) => Response | Promise<Response>;
export type RouteValue = Handler | Partial<Record<"GET" | "POST" | "PATCH" | "DELETE", Handler>>;

function param(req: { params: Record<string, string> }, name: string): string {
  const v = req.params[name];
  if (!v) throw new HttpError(400, `missing ${name}`);
  return v;
}

/** Admin data and anything that reruns work: `/api/admin/*`, and POSTs under `/api/benchmarks/`. */
export function adminOnly(path: string, method: string): boolean {
  return path.startsWith("/api/admin/") || (path.startsWith("/api/benchmarks/") && method !== "GET");
}

/** Sending accusations or approving PBC document requests: admins and auditors only (viewers read, never release). */
export function requireApprover<U extends { role: string }>(user: U, action = "send accusations"): U {
  if (user.role !== "admin" && user.role !== "auditor") throw new HttpError(403, `only admins and auditors ${action}`);
  return user;
}

/**
 * Wraps every route so it needs a logged-in user (the `/api/*` 404 fallback included); admin routes
 * (see `adminOnly`) need the admin role as well, whatever the handler checks itself.
 */
export function protect(routes: Record<string, RouteValue>, requireUser: (req: Request) => unknown) {
  const guard =
    (path: string, method: string, h: Handler): Handler =>
    (req) => {
      const user = requireUser(req) as { role?: string } | undefined;
      if (adminOnly(path, method) && user?.role !== "admin") throw new HttpError(403, "admin only");
      return h(req);
    };
  return Object.fromEntries(
    Object.entries(routes).map(([path, v]) => [
      path,
      typeof v === "function"
        ? guard(path, "ANY", v)
        : Object.fromEntries(Object.entries(v).map(([m, h]) => [m, guard(path, m, h as Handler)])),
    ]),
  ) as Record<string, RouteValue>;
}

/** Applies `wrap` to every handler of a route map, plain or per method. */
function mapHandlers(routes: object, wrap: (h: Handler) => Handler): Record<string, RouteValue> {
  return Object.fromEntries(
    Object.entries(routes as Record<string, RouteValue>).map(([path, v]) => [
      path,
      typeof v === "function"
        ? wrap(v)
        : Object.fromEntries(Object.entries(v).map(([m, h]) => [m, wrap(h as Handler)])),
    ]),
  );
}

/** Every route answer gets the security headers (errors get them in `error`). */
const secured =
  (h: Handler): Handler =>
  async (req) =>
    withSecurityHeaders(await h(req));

export function createServer(
  port: number,
  options: { preview?: PreviewRuntime; hostname?: string; desktop?: DesktopOptions } = {},
) {
  const preview = options.preview;
  const baseCfg = preview?.cfg ?? loadConfig();
  const espressoCfg = baseCfg.espresso;
  const espresso = new EspressoClient(espressoCfg.apiKey, espressoCfg.baseUrl);
  let espressoStatus: { at: number; status: EspressoStatus } | null = null;
  const cloud = !preview && baseCfg.clickhouse ? new Cloud(baseCfg.clickhouse) : null;
  const openTeamDataset = teamDatasetGate(cloud);
  // `auth` is defined below; the gate only runs on requests, after it exists.
  const context = makeContext(espresso, preview, (req, datasetId, dataDir) =>
    openTeamDataset(auth.requireUser(req).email, datasetId, dataDir),
  );
  // The preview has no accounts, so it has no store and no teams.
  const authStore = preview ? null : new AuthStore(join(homeDir(), "state"));
  /** Richard's team layer (teams/): datasets, and the accusation drafts a laptop prepares for production. */
  const teamCloud = cloud;
  // Desktop app only: a local single user and the key status page (desktop/runtime.ts).
  const desktop = options.desktop && authStore ? desktopRoutes(options.desktop, authStore, Bun.env) : null;
  const bench = workbenchFor(context);
  const auth =
    preview?.auth ??
    createAuth(authStore!, Bun.env, {
      // A withdrawn draft cannot be sent in, so it gets no phone confirmation either.
      draftExists: async (req, draftId) => {
        const { cfg } = await context(req);
        return withWithdrawals(
          cfg,
          (await allDrafts(req)).map((d) => d.draft),
        ).some((d) => d.draft_id === draftId && d.status !== "withdrawn");
      },
      draftProven: async (req, draftId) => latestVerdicts((await context(req)).cfg).get(draftId)?.verdict === "proven",
    });
  // Teams and their datasets (teams/): the datasets live in ClickHouse Cloud when it is configured.
  const teams = authStore ? teamRoutes(authStore, teamCloud, auth.requireUser) : {};
  /**
   * This dataset's drafts: the ones stored here plus the user's team drafts (teams/drafts.ts), which a laptop prepared
   * for production. A draft stored here wins over the team copy with the same id. `team` is set for team drafts.
   */
  async function allDrafts(req: Request): Promise<{ draft: AccusationDraft; team: string | null }[]> {
    const ctx = await context(req);
    const { cfg, store } = ctx;
    const mine = await myTeamId(req);
    const shared = mine && teamCloud ? await listTeamDrafts(teamCloud, mine, cfg.dataset) : [];
    // Every person on the Analyst list gets a draft without a laptop step (review/auto-drafts.ts); people, leads and
    // draft IDs the team or this server already drafted are skipped.
    if (!preview) {
      const people = (await (await bench(req)).cases()).map((c) => c.person_id);
      const known = [...store.drafts().filter((d) => d.dataset === cfg.dataset), ...shared.map((t) => t.draft)];
      await ensureAutoDrafts(ctx, people, known, loadLlmConfig()).catch((err: Error) =>
        console.warn(`[drafts] automatic drafts failed: ${err.message}`),
      );
    }
    // The team's copy wins over this server's own draft with the same id (it may already carry a verdict or a send).
    const teamIds = new Set(shared.map((t) => t.draft.draft_id));
    const local = store.drafts().filter((d) => d.dataset === cfg.dataset && !teamIds.has(d.draft_id));
    const all = [
      ...local.map((draft) => ({ draft, team: null })),
      ...shared.map((t) => ({
        team: mine,
        draft: {
          ...t.draft,
          status:
            t.accuse_status === "sent"
              ? ("sent" as const)
              : t.accuse_status === "withdrawn"
                ? ("withdrawn" as const)
                : t.draft.status,
          response: t.accusation_id ? { accusation_id: t.accusation_id, correct: null, raw: {} } : t.draft.response,
        },
      })),
    ];
    return Promise.all(all.map((d) => pickUp(req, d)));
  }

  /**
   * A prepared draft whose planned request has come back (here or synced from a teammate) takes its documents and,
   * for a subject case, the person they name (review/pickup.ts); then the proof check runs and the change is stored
   * (team table or drafts.json). Once a draft cites documents this does nothing.
   */
  async function pickUp(
    req: Request,
    d: { draft: AccusationDraft; team: string | null },
  ): Promise<{ draft: AccusationDraft; team: string | null }> {
    const { cfg, db, pbc, store } = await context(req);
    const picked = await pickUpDocuments(cfg, db, pbc, d.draft).catch(() => ({ draft: d.draft, changed: false }));
    if (!picked.changed) return d;
    const draft = picked.draft;
    const proof = draft.person_id
      ? await proveDraft(cfg, db, pbc, draft, accusePayload(draft)).catch(() => null)
      : null;
    if (d.team) await recordTeam(req, d.team, draft.draft_id, { draft, ...(proof ? { verdict: proof.verdict } : {}) });
    else store.updateDraft(draft);
    return { draft, team: d.team };
  }

  async function myTeamId(req: Request): Promise<string | null> {
    if (!teamCloud) return null;
    const user = auth.requireUser(req);
    return (await teamOf(teamCloud, user.email))?.team_id ?? null;
  }

  async function recordTeam(
    req: Request,
    teamId: string,
    draftId: string,
    change: Parameters<typeof recordTeamDraft>[4],
  ) {
    const { cfg } = await context(req);
    await recordTeamDraft(teamCloud!, teamId, cfg.dataset, draftId, change, {
      email: auth.requireUser(req).email,
      env: cfg.env,
    });
  }

  /** The draft, its gates and the preview for one accusation (pbc/accuse.ts). */
  async function accuseCheck(req: Request, user: { role: string; user_id: string }) {
    const ctx = await context(req);
    // A document a teammate's request brought in counts once it is here: read the team's log first (at most 10 s).
    if (ctx.pbc.sharing) await Promise.race([syncTeam(ctx), Bun.sleep(10_000)]);
    const draftId = param(req as Request & { params: Record<string, string> }, "draft_id");
    const found = (await allDrafts(req)).find((d) => d.draft.draft_id === draftId);
    if (!found) throw new HttpError(404, "Draft not found");
    const draft = found.draft;
    const [staff] = draft.person_id
      ? await ctx.db.rows<StaffEntry>(
          "SELECT person_id, name, employee_no FROM persons WHERE person_id = {p:String} LIMIT 1",
          { p: draft.person_id },
        )
      : [];
    const gates = accuseGates({
      cfg: ctx.cfg,
      draft,
      verdict: latestVerdicts(ctx.cfg).get(draft.draft_id)?.verdict ?? null,
      role: user.role,
      received: ctx.pbc.receivedDocumentIds(),
      staff: staff ?? null,
    });
    return { ctx, draft, team: found.team, gates, status: gateStatus(gates) };
  }

  async function accuseStatus(req: Request, user: { role: string; user_id: string }): Promise<AccuseStatus> {
    const { ctx, draft, gates, status } = await accuseCheck(req, user);
    return {
      draft_id: draft.draft_id,
      can_send: status === null,
      preview_only: ctx.cfg.env !== "production",
      gates,
      payload: accusePayload(draft),
      needs: draft.needs,
    };
  }
  const workbench: Record<string, RouteValue> = {
    ...syntheticBenchmarkRoutes,
    "/api/datasets/configured": () =>
      Response.json({
        dataset: baseCfg.dataset,
        challenge: baseCfg.dataset === "practice" || baseCfg.dataset === "final",
        env: baseCfg.env,
        preview: Boolean(preview),
      }),
    "/api/config": async (req) => {
      const { cfg, pbc } = await context(req);
      const used = pbc.unitsUsed();
      return Response.json({
        dataset: cfg.dataset,
        configured_dataset: baseCfg.dataset,
        dry_run: cfg.dryRun,
        budget: { limit: cfg.budget, used, remaining: Math.max(0, cfg.budget - used) },
      });
    },

    "/api/people": async (req) => {
      const { db } = await context(req);
      return Response.json(await db.rows("SELECT person_id, name, title, department FROM persons ORDER BY person_id"));
    },

    "/api/leads": async (req) => Response.json((await context(req)).store.leads()),

    "/api/leads/:lead_id": async (req) => {
      const lead = (await context(req)).store.leads().find((l) => l.lead_id === param(req, "lead_id"));
      if (!lead) throw new HttpError(404, `lead ${param(req, "lead_id")} not found`);
      return Response.json(lead);
    },

    "/api/persons/:person_id": async (req) => {
      const { db, pbc, store } = await context(req);
      const found = await personCase(db, param(req, "person_id"), documentIdsByTx(pbc));
      if (!found) throw new HttpError(404, `person ${param(req, "person_id")} not found`);
      return Response.json({ ...found, leads: store.leads().filter((l) => l.person_id === param(req, "person_id")) });
    },

    "/api/entries/:tx_id": async (req) => {
      const { db, pbc } = await context(req);
      const [entry] = await entries(db, [param(req, "tx_id")], documentIdsByTx(pbc));
      if (!entry) throw new HttpError(404, `entry ${param(req, "tx_id")} not found`);
      if (entry.document_ids.length) await indexExpense(pbc, entry.tx_id);
      return Response.json(entry);
    },

    "/api/documents/:document_id": async (req) => {
      const { cfg, pbc, store } = await context(req);
      const found = receivedDocuments(pbc).get(param(req, "document_id"));
      if (!found) throw new HttpError(404, `document ${param(req, "document_id")} was not received`);
      const localPath = pbc.localPath(found.doc);
      const local = existsSync(localPath);
      const document: Document = {
        document_id: found.doc.document_id,
        dataset: cfg.dataset,
        tx_ids: [...found.txIds],
        filename: found.doc.filename,
        content_type: found.doc.content_type,
        sha256: found.doc.sha256 ?? null,
        bytes: found.doc.bytes ?? null,
        local_path: local ? localPath : null,
        downloaded_at: local ? statSync(localPath).mtime.toISOString() : null,
      };
      const evidence = store.evidence().filter((e) => e.document_id === document.document_id);
      return Response.json({ document, evidence });
    },

    // Downloads are not metered (SCOPE F10): fetch on first view, then serve from the cache.
    "/api/documents/:document_id/raw": async (req) => {
      const { pbc } = await context(req);
      const found = receivedDocuments(pbc).get(param(req, "document_id"));
      if (!found) throw new HttpError(404, `document ${param(req, "document_id")} was not received`);
      const path = await pbc.download(found.doc);
      return new Response(Bun.file(path), { headers: documentHeaders(found.doc.content_type) });
    },

    // /api/zip/<path> → { zip_path, evidence }; add ?raw=1 for the file itself.
    "/api/zip/*": async (req) => {
      const { cfg, store } = await context(req);
      const url = new URL(req.url);
      const zipPath = decodeURIComponent(url.pathname.slice("/api/zip/".length));
      const path = safeJoin(join(cfg.dataDir, "records"), zipPath);
      if (!existsSync(path)) throw new HttpError(404, `${zipPath} not in the records zip`);
      if (url.searchParams.has("raw")) {
        const file = Bun.file(path);
        return new Response(file, { headers: documentHeaders(file.type) });
      }
      return Response.json({ zip_path: zipPath, evidence: store.evidence().filter((e) => e.zip_path === zipPath) });
    },

    "/api/planner/received": async (req) => Response.json((await context(req)).pbc.cachedIds()),

    "/api/planner/next": async (req) => {
      const { db, pbc, store } = await context(req);
      const unavailable = new Set([...pbc.requestedIds(), ...pbc.cachedIds()]);
      const leads = store.leads();
      const settledTargets = settledTargetsFromStore(leads, store.evidence(), pbc.cachedResponses());
      const candTxs = [
        ...new Set(leads.flatMap((l) => l.candidate_tx.map((c) => c.tx_id)).filter((t) => !unavailable.has(t))),
      ];
      const entryAmounts = new Map<string, number>();
      if (candTxs.length && (await db.hasTable("ledger"))) {
        const rows = await db.rows<{ tx_id: string; amt: number }>(
          "SELECT tx_id, sum(toFloat64(ifNull(debit, 0))) AS amt FROM ledger WHERE tx_id IN {t:Array(String)} GROUP BY tx_id",
          { t: candTxs },
        );
        for (const r of rows) entryAmounts.set(r.tx_id, Number(r.amt) || 0);
      }
      return Response.json(nextRequest(leads, (t) => unavailable.has(t), { settledTargets, entryAmounts }));
    },

    "/api/pbc": {
      POST: async (req) => {
        const user = requireApprover(auth.requireUser(req), "approve document requests");
        const { cfg, db, pbc } = await context(req);
        const body = PbcRequestBody.parse(await req.json());
        const result = await pbc.request(body.tx_ids, body.reason, body.lead_id, body, user.name);
        (await bench(req)).decisions.add(
          {
            target: { kind: "suggestion", id: body.lead_id ? `pbc:${body.lead_id}` : `pbc:${body.tx_ids.join(",")}` },
            action: "send",
            reason: body.reason,
            value: result.mode,
          },
          { user_id: user.user_id, name: user.name },
        );
        if (result.mode === "live") {
          await readReceived(cfg, db, pbc, { download: true }).catch((err) =>
            console.warn(`[pbc] reading returned documents failed: ${err instanceof Error ? err.message : err}`),
          );
        }
        if (body.tx_ids.length === 1 && (result.mode === "live" || result.mode === "cache_hit")) {
          try {
            await indexExpense(pbc, body.tx_ids[0]!, !pbc.cfg.dryRun);
          } catch {
            return Response.json({
              ...result,
              error:
                "The request is cached. Open the claim and receipt originals, then reopen the entry to retry the comparison.",
            });
          }
        }
        return Response.json(result);
      },
    },

    "/api/drafts": async (req) => {
      const ctx = await context(req);
      syncWithdrawalsSoon(ctx);
      return Response.json(
        withWithdrawals(
          ctx.cfg,
          (await allDrafts(req)).map((d) => d.draft),
        ),
      );
    },

    // Draft the accusation of one case's person from the page, like `accuse:prepare` does from the command line: the
    // person's strongest lead, its entries and records, the reasoning decided in code (Gemini may word it). Sends
    // nothing: the draft then needs its proof check and the send's confirmation (ReleaseGate). Shared with the
    // team so every server shows it. Auditors and admins only; asking again returns the existing draft.
    "/api/wb/cases/:case_id/draft": {
      POST: async (req) => {
        const { cfg, db, store } = await context(req);
        const user = requireApprover(auth.requireUser(req));
        const personId = (req as Request & { params: { case_id: string } }).params.case_id.replace(/^c-/, "");
        if (!/^p-\d+$/.test(personId)) throw new HttpError(400, "Only a person's case can be drafted");
        const existing = (await allDrafts(req)).find(
          (d) => d.draft.person_id === personId && d.draft.status !== "withdrawn",
        );
        if (existing) return Response.json(existing.draft);
        const lead = store
          .leads()
          .filter((l) => l.person_id === personId)
          .sort((a, b) => b.suspicion_score - a.suspicion_score)[0];
        const { pbc } = await context(req);
        const first = lead && plannedEntry(lead, new Set([...pbc.requestedIds(), ...pbc.cachedIds()]));
        if (!lead || !first)
          throw new HttpError(
            409,
            "No lead names this person with a ledger entry yet, so there is nothing to draft from.",
          );
        const staff = new Map(
          (
            await db.rows<{ person_id: string; name: string; employee_no: string }>(
              "SELECT person_id, name, employee_no FROM persons WHERE person_id = {person:String}",
              { person: personId },
            )
          ).map((p) => [p.person_id, p]),
        );
        const { drafts } = await prepareDrafts(
          cfg,
          [{ lead_id: lead.lead_id, pattern: lead.pattern_id, who: personId, first, summary: lead.hypothesis }],
          { llm: loadLlmConfig(), staff, records: recordPaths(cfg.dataDir) },
        );
        const draft = drafts[0];
        if (!draft) throw new HttpError(409, "The lead could not be turned into a draft.");
        store.saveDrafts([...store.drafts().filter((d) => d.draft_id !== draft.draft_id), draft]);
        const team = await myTeamId(req);
        if (team && teamCloud) await pushTeamDrafts(teamCloud, team, [draft], { email: user.email, env: cfg.env });
        return Response.json(draft, { status: 201 });
      },
    },
    // Withdraw an accusation (other leads look more suspicious, the proof no longer holds) or restore it. Auditors
    // and admins only; the call is shared with the team and lands in the audit trail.
    "/api/drafts/:draft_id/withdraw": {
      POST: async (req) => {
        const ctx = await context(req);
        const user = auth.requireUser(req);
        if (user.role !== "admin" && user.role !== "auditor")
          throw new HttpError(403, "Only admins and auditors withdraw accusations");
        const body = WithdrawBody.parse(await req.json());
        const draftId = param(req, "draft_id");
        if (!(await allDrafts(req)).some((d) => d.draft.draft_id === draftId))
          throw new HttpError(404, "Draft not found");
        // Already sent to the challenge: withdrawing it there is AccuseClient.withdraw (pbc/ACCUSE.md, step 6), an
        // outward call this button does not make.
        const sent = new AccuseClient(ctx.cfg)
          .log()
          .filter((e) => e.draft_id === draftId && e.accusation_id)
          .at(-1);
        if (body.withdrawn && sent?.action === "post" && sent.http_status && sent.http_status < 300)
          throw new HttpError(
            409,
            `This accusation was already sent (ID ${sent.accusation_id}). Withdrawing a sent accusation is done at the challenge (pbc/ACCUSE.md, step 6).`,
          );
        return Response.json(
          await setWithdrawal(ctx.cfg, ctx.withdrawals, draftId, {
            withdrawn: body.withdrawn,
            reason: body.reason,
            by: user.name,
          }),
        );
      },
    },

    "/api/drafts/:draft_id/validate": {
      POST: async (req) => {
        const { cfg, store, pbc, db } = await context(req);
        const draftId = param(req, "draft_id");
        const draft = store.drafts().find((d) => d.draft_id === draftId && d.dataset === cfg.dataset);
        if (!draft) throw new HttpError(404, "Draft not found");
        const expense = store.reviews().find((r) => r.draft.draft_id === draftId && r.draft.dataset === cfg.dataset);
        return Response.json(await validateDraft(db, pbc, draft, await req.json(), expense));
      },
    },

    "/api/drafts/:draft_id/proof": {
      POST: async (req) => {
        const { cfg, store, pbc, db } = await context(req);
        const draftId = param(req, "draft_id");
        const found = (await allDrafts(req)).find((d) => d.draft.draft_id === draftId);
        const draft =
          found?.draft ??
          store.reviews().find((r) => r.draft.draft_id === draftId && r.draft.dataset === cfg.dataset)?.draft;
        if (!draft) throw new HttpError(404, "Draft not found");
        const verdict = await proveDraft(cfg, db, pbc, draft, await req.json());
        if (found?.team) await recordTeam(req, found.team, draftId, { verdict: verdict.verdict });
        return Response.json(verdict);
      },
    },

    // Accusation sender (pbc/accuse.ts, ACCUSE.md): GET shows every gate and the exact JSON; POST sends only when all
    // pass. Admins and auditors only; on a laptop (AUDIT_CLUE_ENV=local) it is always a preview. Never requests documents.
    "/api/wb/drafts/:draft_id/accuse": {
      GET: async (req) => {
        const user = requireApprover(auth.requireUser(req));
        return Response.json(await accuseStatus(req, user));
      },
      POST: async (req) => {
        const user = requireApprover(auth.requireUser(req));
        const ctx = await context(req);
        const { draft, team, gates } = await accuseCheck(req, user);
        const client = new AccuseClient(ctx.cfg);
        const refuse = gateStatus(gates);
        if (refuse) {
          client.refused(draft.draft_id, user.email, gates);
          throw new HttpError(refuse, new AccuseRefused(refuse, gates).message);
        }
        // No phone step-up any more (Leo, v1.7): the app's confirmation dialog is the release; who sent it is logged.
        const res = await client.post(draft, user.email);
        const sent = res.status >= 200 && res.status < 300;
        // Only the status goes back to the team table: never documents or the token.
        if (sent && team)
          await recordTeam(req, team, draft.draft_id, { accuse_status: "sent", accusation_id: res.accusation_id });
        if (sent)
          ctx.store.updateDraft({
            ...draft,
            status: "sent",
            response: {
              accusation_id: res.accusation_id,
              correct: null,
              raw: (res.body ?? {}) as Record<string, unknown>,
            },
          });
        return Response.json({
          draft_id: draft.draft_id,
          http_status: res.status,
          accusation_id: res.accusation_id,
          sent,
        });
      },
    },

    "/api/drafts/:draft_id/override": {
      POST: async (req) => {
        const { cfg } = await context(req);
        const user = auth.requireUser(req);
        const override = ProofOverride.parse(await req.json());
        return Response.json({ recorded: recordOverride(cfg, param(req, "draft_id"), user.email, override) });
      },
    },

    "/api/reviews": async (req) => Response.json((await context(req)).store.reviews()),

    "/api/reviews/:tx_id/validate": {
      POST: async (req) => {
        const { cfg, store, pbc, db } = await context(req);
        const review = store.reviews().find((r) => r.tx_id === param(req, "tx_id") && r.draft.dataset === cfg.dataset);
        if (!review) throw new HttpError(404, "Expense review not found");
        return Response.json(await validateDraft(db, pbc, review.draft, await req.json(), review));
      },
    },

    "/api/log": async (req) => {
      const { db, pbc, store } = await context(req);
      const llm = await db.rows<Record<string, unknown>>(
        "SELECT * REPLACE (formatDateTime(ts, '%Y-%m-%dT%H:%i:%S.%fZ', 'UTC') AS ts) FROM llm_calls ORDER BY ts",
      );
      return Response.json({
        pbc: pbc.log(),
        accusations: store.accusationLog(),
        llm: z.array(LlmCall).parse(llm),
      });
    },

    "/api/admin/espresso": async () => {
      if (!espressoStatus || Date.now() - espressoStatus.at > ESPRESSO_STATUS_TTL_MS) {
        const base = { configured: espresso.configured, key_expires: espressoCfg.keyExpires };
        const status: EspressoStatus = espresso.configured
          ? await espresso.check().then(
              () => ({ ...base, reachable: true, error: null }),
              (err: Error) => ({ ...base, reachable: false, error: err.message }),
            )
          : { ...base, reachable: false, error: "ESPRESSO_API_KEY is not set in .env." };
        espressoStatus = { at: Date.now(), status };
      }
      return Response.json(espressoStatus.status);
    },

    "/api/admin/figures": {
      GET: async (req) => Response.json((await context(req)).figures.list()),
      POST: async (req) => {
        if (!espresso.configured) throw new HttpError(503, "ESPRESSO_API_KEY is not set in .env.");
        const input = FigureRequest.parse(await req.json());
        return Response.json((await context(req)).figures.draw(input), { status: 202 });
      },
    },

    "/api/admin/figures/presets": async (req) => {
      const { db, store, figures } = await context(req);
      const presets: FigurePreset[] = await Promise.all(
        PRESETS.map(async (p) => {
          const built = await p.build(db, store);
          return {
            preset_id: p.preset_id,
            title: p.title,
            description: p.description,
            request: "request" in built ? built.request : null,
            unavailable: "unavailable" in built ? built.unavailable : null,
            figure: figures.latestForPreset(p.preset_id),
          };
        }),
      );
      return Response.json(presets);
    },

    // The server writes a preset's request from the data; the body only says whether to redraw.
    "/api/admin/figures/presets/:preset_id": {
      POST: async (req) => {
        if (!espresso.configured) throw new HttpError(503, "ESPRESSO_API_KEY is not set in .env.");
        const presetId = param(req, "preset_id");
        const spec = PRESETS.find((p) => p.preset_id === presetId);
        if (!spec) throw new HttpError(404, `no figure preset ${presetId}`);
        const { db, store, figures } = await context(req);
        const built = await spec.build(db, store);
        if ("unavailable" in built) throw new HttpError(409, built.unavailable);
        const { fresh } = z.object({ fresh: z.boolean().default(false) }).parse(await req.json().catch(() => ({})));
        const input = FigureRequest.parse({ request: built.request, fresh });
        return Response.json(figures.draw(input, spec.preset_id), { status: 202 });
      },
    },

    "/api/admin/figures/:figure_id": async (req) => {
      const figureId = param(req, "figure_id");
      const figure = (await context(req)).figures.get(figureId);
      if (!figure) throw new HttpError(404, `no figure ${figureId}`);
      return Response.json(figure);
    },

    "/api/admin/figures/:figure_id/svg": async (req) => {
      const { figures } = await context(req);
      const figureId = param(req, "figure_id");
      const figure = figures.get(figureId);
      if (figure?.status !== "done") throw new HttpError(404, `no drawing for ${figureId}`);
      return new Response(Bun.file(figures.svgPath(figure.figure_id)), {
        headers: { ...FIGURE_HEADERS, "Content-Type": "image/svg+xml" },
      });
    },

    "/api/admin/figures/:figure_id/png": async (req) => {
      const { figures } = await context(req);
      const figureId = param(req, "figure_id");
      const figure = figures.get(figureId);
      if (!figure?.has_photo) throw new HttpError(404, `no photo for ${figureId}`);
      return new Response(Bun.file(figures.pngPath(figure.figure_id)), {
        headers: { ...FIGURE_HEADERS, "Content-Type": "image/png" },
      });
    },

    ...graphRoutes(async (req) => {
      const { db, store } = await context(req);
      return { db, leads: () => store.leads() };
    }),

    // Gemini layer (llm/): read-only, 503 without GEMINI_API_KEY.
    ...llmRoutes(
      async (req) => {
        const ctx = await context(req);
        return {
          ...ctx,
          docIds: documentIdsByTx(ctx.pbc),
          suggestions: async () => (await (await bench(req)).requests()).suggestions,
        };
      },
      { llm: loadLlmConfig(preview ? {} : Bun.env) },
    ),

    // Auditor workbench (workbench/): steps, cases, requests, report; decisions carry the session user. The second
    // opinion on a case (Gemini, advisory) rides on these routes and is off without GEMINI_API_KEY.
    ...workbenchRoutes(
      context,
      auth.requireUser,
      opinionRunner(loadLlmConfig(preview ? {} : Bun.env)),
      narrativeRunner(loadLlmConfig(preview ? {} : Bun.env)),
      suspicionRunner(loadLlmConfig(preview ? {} : Bun.env)),
      bench,
    ),

    ...desktop?.guarded,

    ...teams,

    "/api/*": () => {
      throw new HttpError(404, "no such endpoint");
    },
  };

  return Bun.serve({
    port,
    hostname: options.desktop ? "127.0.0.1" : (options.hostname ?? Bun.env.AUDIT_CLUE_HOST),
    // Gemini answers (ask, second opinion) take 10-60 s and a team dataset upload waits for ClickHouse for up to 180 s;
    // Bun's default 10 s idle timeout cut them off mid-call.
    idleTimeout: 200,
    routes: mapHandlers(
      {
        // Liveness only (Docker HEALTHCHECK): no data, no login.
        "/api/health": () => Response.json(previewHealth(Boolean(options.preview), Bun.env)),
        ...auth.routes,
        ...desktop?.open,
        ...protect(preview ? preview.readRoutes(workbench) : workbench, auth.requireUser),
      },
      secured,
    ),

    // Production: serve the built web app (apps/web/dist) with SPA fallback.
    async fetch(req) {
      const { pathname } = new URL(req.url);
      const file = pathname !== "/" && existsSync(WEB_DIST) ? Bun.file(safeJoin(WEB_DIST, pathname.slice(1))) : null;
      if (file && (await file.exists())) return withSecurityHeaders(new Response(file), { page: true });
      const index = Bun.file(join(WEB_DIST, "index.html"));
      if (await index.exists()) return withSecurityHeaders(new Response(index), { page: true });
      return withSecurityHeaders(
        new Response("Web app not built. Run `bun run dev` (Vite) or `bun run build` first.", { status: 404 }),
      );
    },

    error(err) {
      const status =
        err instanceof HttpError ||
        err instanceof AuthError ||
        err instanceof WbError ||
        err instanceof RequestReviewChanged
          ? err.status
          : err instanceof z.ZodError
            ? 400
            : 500;
      if (status === 500) console.error(err);
      // Internal errors stay in the server log; the client gets no stack or internals.
      const error = status === 500 ? "internal error" : err instanceof z.ZodError ? z.prettifyError(err) : err.message;
      return withSecurityHeaders(Response.json({ error }, { status }));
    },
  });
}
