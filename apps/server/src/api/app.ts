/** Backend HTTP API (CONTRACTS.md), consumed by apps/web. `?dataset=` defaults to config. */
import { existsSync, statSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { z } from "zod";
import {
  type AccusationDraft,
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
import { type Db, openDb } from "../db.ts";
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
import { narrativeRunner } from "../llm/narrative.ts";
import { loadLlmConfig } from "../llm/model.ts";
import { opinionRunner } from "../llm/second_opinion.ts";
import type { PreviewRuntime } from "../preview/runtime.ts";
import { listTeamDrafts, recordTeamDraft } from "../teams/drafts.ts";
import { teamRoutes } from "../teams/routes.ts";
import { teamOf } from "../teams/teams.ts";
import { WbError, workbenchFor, workbenchRoutes } from "../workbench/routes.ts";

type Ctx = { cfg: Config; db: Db; pbc: PbcClient; store: Store; figures: FigureStore };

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

/** One chDB session, PBC client and store per dataset; ingests the free data on first use. */
function makeContext(espresso: EspressoClient, preview?: PreviewRuntime) {
  const contexts = new Map<string, Promise<Ctx>>();
  return (req: Request): Promise<Ctx> => {
    const dataset = new URL(req.url).searchParams.get("dataset") ?? undefined;
    if (preview && dataset !== undefined && dataset !== preview.cfg.dataset)
      throw new HttpError(404, "only the synthetic dataset is available");
    const cfg = preview?.cfg ?? loadConfig(dataset);
    let ctx = contexts.get(cfg.dataset);
    if (!ctx) {
      ctx = (async () => {
        const db = preview?.db ?? (await openDb(cfg));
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
          return { cfg, db, pbc, store: new Store(cfg), figures: new FigureStore(cfg, espresso) };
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

/** Sending accusations: admins and auditors only (viewers read, they never release). */
export function requireApprover<U extends { role: string }>(user: U): U {
  if (user.role !== "admin" && user.role !== "auditor")
    throw new HttpError(403, "only admins and auditors send accusations");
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
  const context = makeContext(espresso, preview);
  // The preview has no accounts, so it has no store and no teams.
  const authStore = preview ? null : new AuthStore(join(homeDir(), "state"));
  /** Richard's team layer (teams/): datasets, and the accusation drafts a laptop prepares for production. */
  const teamCloud = !preview && baseCfg.clickhouse ? new Cloud(baseCfg.clickhouse) : null;
  // Desktop app only: a local single user and the key status page (desktop/runtime.ts).
  const desktop = options.desktop && authStore ? desktopRoutes(options.desktop, authStore, Bun.env) : null;
  const bench = workbenchFor(context);
  const auth =
    preview?.auth ??
    createAuth(authStore!, Bun.env, {
      draftExists: async (req, draftId) => (await context(req)).store.drafts().some((d) => d.draft_id === draftId),
      draftProven: async (req, draftId) => latestVerdicts((await context(req)).cfg).get(draftId)?.verdict === "proven",
    });
  // Teams and their datasets (teams/): the datasets live in ClickHouse Cloud when it is configured.
  const teams = authStore ? teamRoutes(authStore, teamCloud, auth.requireUser) : {};
  /**
   * This dataset's drafts: the ones stored here plus the user's team drafts (teams/drafts.ts), which a laptop prepared
   * for production. A draft stored here wins over the team copy with the same id. `team` is set for team drafts.
   */
  async function allDrafts(req: Request): Promise<{ draft: AccusationDraft; team: string | null }[]> {
    const { cfg, store } = await context(req);
    const local = store.drafts().filter((d) => d.dataset === cfg.dataset);
    const ids = new Set(local.map((d) => d.draft_id));
    const mine = await myTeamId(req);
    const shared = mine && teamCloud ? await listTeamDrafts(teamCloud, mine, cfg.dataset) : [];
    const all = [
      ...local.map((draft) => ({ draft, team: null })),
      ...shared
        .filter((t) => !ids.has(t.draft.draft_id))
        .map((t) => ({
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
      stepUp: { role: user.role, fresh: Boolean(authStore?.freshStepUp(user.user_id, draft.draft_id)) },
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
    "/api/config": async (req) => {
      const { cfg, pbc } = await context(req);
      const used = pbc.unitsUsed();
      return Response.json({
        dataset: cfg.dataset,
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
        const { cfg, db, pbc } = await context(req);
        const body = PbcRequestBody.parse(await req.json());
        const result = await pbc.request(body.tx_ids, body.reason, body.lead_id, body);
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

    "/api/drafts": async (req) => Response.json((await allDrafts(req)).map((d) => d.draft)),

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
        // One Freigeben releases one accusation: used up right before the call, never before the gates pass.
        if (!authStore?.consumeStepUp(user.user_id, draft.draft_id))
          throw new HttpError(409, "Freigeben for this draft was just used or expired: confirm again");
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
