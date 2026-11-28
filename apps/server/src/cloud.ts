/**
 * The team's shared ClickHouse Cloud service (CLICKHOUSE_URL, CLICKHOUSE_USER, CLICKHOUSE_PASSWORD in .env), over its
 * HTTPS interface. Team data that every colleague's local app writes and reads lives here (evaluation runs); the
 * ledger and the detectors stay on local chDB (db.ts).
 */
import { z } from "zod";
import type { Config } from "./config.ts";

export type CloudConfig = NonNullable<Config["clickhouse"]>;
/** The one call shape the client makes; tests pass a fake. */
export type CloudHttp = (url: URL, init: RequestInit) => Promise<Response>;

export class Cloud {
  constructor(
    readonly cfg: CloudConfig,
    private readonly http: CloudHttp = (url, init) => fetch(url, init),
  ) {}

  get host(): string {
    return new URL(this.cfg.url).host;
  }

  private async post(params: Record<string, string>, body: string): Promise<Response> {
    const url = new URL(this.cfg.url);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    const res = await this.http(url, {
      method: "POST",
      headers: { Authorization: `Basic ${btoa(`${this.cfg.user}:${this.cfg.password}`)}` },
      body,
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      // ClickHouse puts the reason in the body ("Code: 516. DB::Exception: default: Authentication failed…").
      const reason = (await res.text()).split("\n")[0]?.slice(0, 200);
      throw new Error(`ClickHouse Cloud HTTP ${res.status}${reason ? `: ${reason}` : ""}`);
    }
    return res;
  }

  /** Parameterised read: `{name:Type}` placeholders are bound server-side, never spliced into the SQL. */
  async query<S extends z.ZodType>(
    row: S,
    sql: string,
    params: Record<string, string | number> = {},
  ): Promise<z.infer<S>[]> {
    const bound = Object.fromEntries(Object.entries(params).map(([k, v]) => [`param_${k}`, String(v)]));
    const res = await this.post({ ...bound, default_format: "JSON" }, sql);
    return z.object({ data: z.array(row) }).parse(await res.json()).data;
  }

  async exec(sql: string): Promise<void> {
    await this.post({}, sql);
  }

  /** Rows as data (JSONEachRow), never spliced into SQL text. `table` must be a name the code owns. */
  async insert(table: string, rows: Record<string, unknown>[]): Promise<void> {
    if (!rows.length) return;
    await this.post(
      { query: `INSERT INTO ${table} FORMAT JSONEachRow` },
      rows.map((r) => JSON.stringify(r)).join("\n"),
    );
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
