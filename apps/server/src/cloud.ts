/**
 * The team's shared ClickHouse Cloud service (CLICKHOUSE_URL, CLICKHOUSE_USER, CLICKHOUSE_PASSWORD in .env), over its
 * HTTPS interface. Team data that every colleague's local app writes and reads lives here (evaluation runs, team
 * datasets); the ledger and the detectors stay on local chDB (db.ts).
 */
import { z } from "zod";
import type { Config } from "./config.ts";

export type CloudConfig = NonNullable<Config["clickhouse"]>;
/** The one call shape the client makes; tests pass a fake. */
export type CloudHttp = (url: URL, init: RequestInit) => Promise<Response>;

const DEFAULT_TIMEOUT_MS = 15_000;
type PostOptions = { timeoutMs?: number; headers?: Record<string, string> };
type Bind = Record<string, string | number>;

/** `{name:Type}` values travel as `param_name` URL parameters, never inside the SQL text. */
const bind = (params: Bind) => Object.fromEntries(Object.entries(params).map(([k, v]) => [`param_${k}`, String(v)]));
const stringify = (settings: Bind) => Object.fromEntries(Object.entries(settings).map(([k, v]) => [k, String(v)]));

export class Cloud {
  constructor(
    readonly cfg: CloudConfig,
    private readonly http: CloudHttp = (url, init) => fetch(url, init),
  ) {}

  get host(): string {
    return new URL(this.cfg.url).host;
  }

  private async post(
    params: Record<string, string>,
    body: string | Uint8Array,
    opts: PostOptions = {},
  ): Promise<Response> {
    const url = new URL(this.cfg.url);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    const res = await this.http(url, {
      method: "POST",
      headers: { Authorization: `Basic ${btoa(`${this.cfg.user}:${this.cfg.password}`)}`, ...opts.headers },
      body,
      signal: AbortSignal.timeout(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    });
    if (!res.ok) {
      // ClickHouse puts the reason in the body ("Code: 516. DB::Exception: default: Authentication failed…").
      const reason = (await res.text()).split("\n")[0]?.slice(0, 200);
      throw new Error(`ClickHouse Cloud HTTP ${res.status}${reason ? `: ${reason}` : ""}`);
    }
    return res;
  }

  /** Parameterised read: `{name:Type}` placeholders are bound server-side, never spliced into the SQL. */
  async query<S extends z.ZodType>(row: S, sql: string, params: Bind = {}, settings: Bind = {}): Promise<z.infer<S>[]> {
    const res = await this.post({ ...stringify(settings), ...bind(params), default_format: "JSON" }, sql);
    return z.object({ data: z.array(row) }).parse(await res.json()).data;
  }

  /** A statement with no result; `{name:Type}` placeholders are bound like in `query`. */
  async exec(sql: string, params: Bind = {}): Promise<void> {
    await this.post(bind(params), sql);
  }

  /**
   * A read whose result comes back as the bytes ClickHouse wrote (`sql` names the format, e.g. CSVWithNames), for
   * results too big to parse row by row; `{name:Type}` placeholders are bound like in `query`.
   */
  async bytes(
    sql: string,
    params: Bind = {},
    opts: { settings?: Bind; timeoutMs?: number } = {},
  ): Promise<Uint8Array<ArrayBuffer>> {
    const res = await this.post({ ...stringify(opts.settings ?? {}), ...bind(params) }, sql, {
      timeoutMs: opts.timeoutMs,
    });
    return new Uint8Array(await res.arrayBuffer());
  }

  /** Rows as data (JSONEachRow), never spliced into SQL text. `table` must be a name the code owns. */
  async insert(table: string, rows: Record<string, unknown>[], opts: { timeoutMs?: number } = {}): Promise<void> {
    if (!rows.length) return;
    await this.post(
      { query: `INSERT INTO ${table} FORMAT JSONEachRow` },
      rows.map((r) => JSON.stringify(r)).join("\n"),
      opts,
    );
  }

  /**
   * An INSERT whose data is an already gzip-compressed body, sent as it is with `Content-Encoding: gzip` (ClickHouse
   * decompresses it). `sql` names the format and must be built from code-owned text only; values go in `params`.
   */
  async insertGzip(
    sql: string,
    gzipped: Uint8Array,
    opts: { params?: Bind; settings?: Bind; timeoutMs?: number } = {},
  ): Promise<void> {
    await this.post({ ...stringify(opts.settings ?? {}), ...bind(opts.params ?? {}), query: sql }, gzipped, {
      timeoutMs: opts.timeoutMs ?? 120_000,
      headers: { "Content-Encoding": "gzip" },
    });
  }

  private checked: { at: number; ok: boolean; error: string | null } | null = null;

  /** Reachable with these credentials? Checked at most once a minute. */
  async status(): Promise<{ host: string; ok: boolean; error: string | null }> {
    if (!this.checked || Date.now() - this.checked.at > 60_000) {
      const error = !this.cfg.password
        ? "CLICKHOUSE_PASSWORD is empty in .env"
        : await this.query(z.object({ ok: z.number() }), "SELECT 1 AS ok").then(
            () => null,
            (err: Error) => err.message,
          );
      this.checked = { at: Date.now(), ok: error === null, error };
    }
    return { host: this.host, ok: this.checked.ok, error: this.checked.error };
  }
}
