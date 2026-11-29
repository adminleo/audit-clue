/**
 * The only way to call /accuse (ACCUSE.md). Every send passes `accuseGates` first; the client checks the switch
 * again itself, so a laptop (AUDIT_CLUE_ENV=local) can never send, whatever calls it. Same style as PbcClient:
 * idempotency key, retries on 429/503 per Retry-After, ≤ 1 call per second, every call in logs/{ds}/accuse.jsonl
 * and the hash-chained audit trail.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type AccusationDraft, SubmissionPayload } from "@audit-clue/contracts";
import { appendTrail, trailPath } from "../audit/trail.ts";
import type { Config } from "../config.ts";

const MIN_CALL_GAP_MS = 1000;
const RETRIES = 5;

export type GateId =
  | "production"
  | "challenge"
  | "switch"
  | "token"
  | "proven"
  | "stepup"
  | "documents"
  | "payload"
  | "staff";

/** Only the challenge's own datasets have an /accuse; a local or team dataset never sends. */
const isChallenge = (dataset: string) => dataset === "practice" || dataset === "final";
export type Gate = { id: GateId; ok: boolean; detail: string };
export type StaffEntry = { person_id: string; name: string; employee_no: string };

export type GateInput = {
  cfg: Pick<Config, "env" | "accuse" | "token" | "dataset">;
  draft: Pick<
    AccusationDraft,
    "draft_id" | "person_id" | "name" | "employee_id" | "transaction_ids" | "document_ids" | "reasoning"
  >;
  /** The draft's latest proof check (audit trail), or null if it never ran. */
  verdict: "proven" | "strong" | "insufficient" | null;
  /** The requesting user holds a fresh (≤ 10 min), unused Freigeben for exactly this draft. */
  stepUp: { role: string; fresh: boolean };
  /** Document IDs we received from requests (PBC cache). */
  received: ReadonlySet<string>;
  /** The draft's person in the staff directory, or null. */
  staff: StaffEntry | null;
};

/** The exact body /accuse receives. */
export function accusePayload(draft: GateInput["draft"]) {
  return {
    name: draft.name.trim(),
    employee_id: draft.employee_id.trim(),
    transaction_ids: draft.transaction_ids,
    document_ids: draft.document_ids,
    reasoning: draft.reasoning.trim(),
  };
}

/**
 * Every condition a send needs, each with a reason a person can act on. Sending is allowed only when all pass;
 * on a laptop the first two fail by design and the app shows the payload as a preview instead.
 */
export function accuseGates(i: GateInput): Gate[] {
  const payload = accusePayload(i.draft);
  const shape = SubmissionPayload.safeParse(payload);
  const missing = i.draft.document_ids.filter((d) => !i.received.has(d));
  const approver = i.stepUp.role === "admin" || i.stepUp.role === "auditor";
  return [
    {
      id: "production",
      ok: i.cfg.env === "production",
      detail:
        i.cfg.env === "production"
          ? "running in production"
          : "AUDIT_CLUE_ENV is local: this machine only previews the accusation, it never sends one",
    },
    {
      id: "challenge",
      ok: isChallenge(i.cfg.dataset),
      detail: isChallenge(i.cfg.dataset)
        ? `the challenge's ${i.cfg.dataset} dataset`
        : "this dataset is not one of the challenge's: its accusations are previews only, never sent",
    },
    {
      id: "switch",
      ok: i.cfg.accuse,
      detail: i.cfg.accuse ? "AUDIT_CLUE_ACCUSE is on" : "AUDIT_CLUE_ACCUSE is off: sending is switched off",
    },
    { id: "token", ok: Boolean(i.cfg.token), detail: i.cfg.token ? "token present" : "AUDIT_CLUE_TOKEN missing" },
    {
      id: "proven",
      ok: i.verdict === "proven",
      detail:
        i.verdict === "proven"
          ? "latest proof check: proven"
          : i.verdict
            ? `latest proof check says "${i.verdict}": only "proven" may be sent`
            : i.draft.document_ids.length
              ? "run the proof check first"
              : "needs documents: request the planned entry, then run the proof check",
    },
    {
      id: "stepup",
      ok: approver && i.stepUp.fresh,
      detail: !approver
        ? "only admins and auditors send accusations"
        : i.stepUp.fresh
          ? "Freigeben confirmed for this draft within the last 10 minutes"
          : "Freigeben (phone confirmation) for this draft is missing, used or older than 10 minutes",
    },
    {
      id: "documents",
      ok: i.draft.document_ids.length > 0 && missing.length === 0,
      detail: !i.draft.document_ids.length
        ? "no documents cited: at least one received document is required"
        : missing.length
          ? `not received from a request: ${missing.join(", ")}`
          : `${i.draft.document_ids.length} received document(s) cited`,
    },
    {
      id: "payload",
      ok: shape.success,
      detail: shape.success
        ? "name, employee ID, 1–100 entries, 1–20 documents, reasoning 50–4000 characters"
        : shape.error.issues.map((x) => `${x.path.join(".") || "payload"}: ${x.message}`).join("; "),
    },
    {
      id: "staff",
      ok:
        !!i.staff &&
        i.staff.person_id === i.draft.person_id &&
        i.staff.name === payload.name &&
        i.staff.employee_no === payload.employee_id,
      detail: !i.staff
        ? `person ${i.draft.person_id || "(none yet)"} is not in the staff directory`
        : i.staff.name !== payload.name || i.staff.employee_no !== payload.employee_id
          ? `name or employee ID differ from the staff directory (${i.staff.name}, ${i.staff.employee_no})`
          : "name and employee ID match the staff directory",
    },
  ];
}

/** 403 for who may send (role, switch, environment), 409 for the draft not being ready. */
export function gateStatus(gates: Gate[]): 403 | 409 | null {
  const failed = gates.filter((g) => !g.ok).map((g) => g.id);
  if (!failed.length) return null;
  return failed.some((f) => f === "production" || f === "challenge" || f === "switch" || f === "token") ||
    gates.some((g) => g.id === "stepup" && !g.ok && g.detail.startsWith("only admins"))
    ? 403
    : 409;
}

/** The server's reason for a refusal, as text (its body is JSON from a third party). */
function serverReason(body: Record<string, unknown> | null, status: number): string {
  const text = [body?.code, body?.message, body?.reason].filter((v) => typeof v === "string").join(": ");
  return text || `HTTP ${status}`;
}

export class AccuseRefused extends Error {
  constructor(
    readonly status: 403 | 409,
    readonly gates: Gate[],
  ) {
    super(
      gates
        .filter((g) => !g.ok)
        .map((g) => g.detail)
        .join("; "),
    );
  }
}

export type AccuseLogEntry = {
  ts: string;
  dataset: string;
  action: "post" | "list" | "withdraw" | "refused";
  draft_id: string | null;
  idempotency_key: string | null;
  http_status: number | null;
  accusation_id: string | null;
  error: string | null;
  user: string | null;
};

export class AccuseClient {
  readonly logPath: string;
  private lastSentAt = 0;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    readonly cfg: Config,
    private readonly http: typeof fetch = fetch,
  ) {
    this.logPath = join(cfg.logDir, "accuse.jsonl");
    mkdirSync(cfg.logDir, { recursive: true });
  }

  /** Same dataset + same accusation → same key, so a resend is the same accusation (free), never a second one. */
  idempotencyKey(payload: ReturnType<typeof accusePayload>): string {
    const body = JSON.stringify({ ...payload, transaction_ids: [...payload.transaction_ids].sort() });
    return `acc-${new Bun.CryptoHasher("sha256").update(`${this.cfg.dataset}|${body}`).digest("hex").slice(0, 40)}`;
  }

  log(): AccuseLogEntry[] {
    if (!existsSync(this.logPath)) return [];
    return readFileSync(this.logPath, "utf8")
      .split("\n")
      .filter((l) => l.trim())
      .map((l) => JSON.parse(l) as AccuseLogEntry);
  }

  private record(entry: Omit<AccuseLogEntry, "ts" | "dataset">, extra: Record<string, unknown> = {}) {
    const full: AccuseLogEntry = { ts: new Date().toISOString(), dataset: this.cfg.dataset, ...entry };
    appendFileSync(this.logPath, JSON.stringify(full) + "\n");
    appendTrail(trailPath(this.cfg.logDir), `accuse_${entry.action}`, { ...full, ...extra });
    return full;
  }

  /** The last line of defence: never talk to /accuse unless this process is production with the switch on. */
  private assertSwitchedOn() {
    if (this.cfg.env !== "production" || !this.cfg.accuse || !this.cfg.token)
      throw new Error(
        "accusations are switched off here (needs AUDIT_CLUE_ENV=production, AUDIT_CLUE_ACCUSE=on and a token)",
      );
    if (!isChallenge(this.cfg.dataset))
      throw new Error(`${this.cfg.dataset} is not a challenge dataset: it has no /accuse`);
  }

  private async paced(url: string, init: RequestInit): Promise<Response> {
    const run = this.queue.then(async () => {
      await Bun.sleep(Math.max(0, this.lastSentAt + MIN_CALL_GAP_MS - Date.now()));
      let res!: Response;
      for (let attempt = 0; attempt < RETRIES; attempt++) {
        this.lastSentAt = Date.now();
        res = await this.http(url, init);
        if (res.status !== 429 && res.status !== 503) break;
        await Bun.sleep(Number(res.headers.get("Retry-After") ?? 2 ** attempt) * 1000);
      }
      return res;
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  private url(path = "") {
    return `${this.cfg.baseUrl}/api/${this.cfg.dataset}/accuse${path}`;
  }

  private headers(extra: Record<string, string> = {}) {
    return { Authorization: `Bearer ${this.cfg.token}`, ...extra };
  }

  /** Sends one accusation whose gates the caller has checked. Returns the server's answer as recorded. */
  async post(
    draft: GateInput["draft"],
    user: string,
  ): Promise<{ status: number; accusation_id: string | null; body: unknown }> {
    this.assertSwitchedOn();
    const payload = SubmissionPayload.parse(accusePayload(draft));
    const key = this.idempotencyKey(payload);
    const res = await this.paced(this.url(), {
      method: "POST",
      headers: this.headers({ "Content-Type": "application/json", "Idempotency-Key": key }),
      body: JSON.stringify(payload),
    });
    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    const id =
      typeof body?.accusation_id === "string" ? body.accusation_id : typeof body?.id === "string" ? body.id : null;
    this.record(
      {
        action: "post",
        draft_id: draft.draft_id,
        idempotency_key: key,
        http_status: res.status,
        accusation_id: id,
        error: res.ok ? null : serverReason(body, res.status),
        user,
      },
      { payload },
    );
    return { status: res.status, accusation_id: id, body };
  }

  /** Our accusations on this dataset, as the server lists them. */
  async list(): Promise<unknown> {
    this.assertSwitchedOn();
    const res = await this.paced(this.url(), { headers: this.headers() });
    this.record({
      action: "list",
      draft_id: null,
      idempotency_key: null,
      http_status: res.status,
      accusation_id: null,
      error: res.ok ? null : `HTTP ${res.status}`,
      user: null,
    });
    if (!res.ok) throw new Error(`listing accusations failed: HTTP ${res.status}`);
    return res.json();
  }

  /** Withdraws one of our accusations by its server ID. */
  async withdraw(accusationId: string, user: string): Promise<number> {
    this.assertSwitchedOn();
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(accusationId)) throw new Error("unexpected accusation id");
    const res = await this.paced(this.url(`/${accusationId}`), { method: "DELETE", headers: this.headers() });
    this.record({
      action: "withdraw",
      draft_id: null,
      idempotency_key: null,
      http_status: res.status,
      accusation_id: accusationId,
      error: res.ok ? null : `HTTP ${res.status}`,
      user,
    });
    return res.status;
  }

  /** A refused send is recorded too: who tried, which draft, which gates failed. */
  refused(draftId: string, user: string, gates: Gate[]) {
    this.record({
      action: "refused",
      draft_id: draftId,
      idempotency_key: null,
      http_status: null,
      accusation_id: null,
      error: gates
        .filter((g) => !g.ok)
        .map((g) => g.id)
        .join(","),
      user,
    });
  }
}
