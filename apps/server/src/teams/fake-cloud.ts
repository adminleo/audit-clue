/** A fake ClickHouse HTTP layer for the team tests: records every request and answers the few reads the code makes. */
import { Cloud, type CloudHttp } from "../cloud.ts";

export type Call = {
  /** The statement: the `query` URL parameter (inserts) or the request body (everything else). */
  sql: string;
  /** Bound `{name:Type}` values, without the `param_` prefix. */
  params: Record<string, string>;
  /** The settings and everything else that went in the URL. */
  url: URL;
  headers: Record<string, string>;
  body: string | Uint8Array;
};

export type FakeOptions = {
  /** Returns a ClickHouse error text to answer this call with an HTTP 500, or null to let it through. */
  fail?: (call: Call) => string | null;
  /** What `count()` answers for the ledger lines (ClickHouse sends UInt64 as a string). */
  lines?: number;
  /** Datasets that exist, for the uploader lookup (team-scoped, like the real query). */
  datasets?: { team_id: string; dataset_id: string; created_by: string }[];
  /** Rows the listing answers. */
  listed?: Record<string, unknown>[];
};

export type FakeCloud = { cloud: Cloud; calls: Call[] };

export function fakeCloud(opts: FakeOptions = {}): FakeCloud {
  const calls: Call[] = [];
  const http: CloudHttp = async (url, init) => {
    const body = init.body as string | Uint8Array;
    const params: Record<string, string> = {};
    for (const [k, v] of url.searchParams) if (k.startsWith("param_")) params[k.slice("param_".length)] = v;
    const call: Call = {
      sql: (url.searchParams.get("query") ?? (typeof body === "string" ? body : "")).trim(),
      params,
      url,
      headers: init.headers as Record<string, string>,
      body,
    };
    calls.push(call);
    const failure = opts.fail?.(call);
    if (failure) return new Response(`${failure}\nmore detail on a second line`, { status: 500 });
    if (call.sql.startsWith("SELECT count()")) return Response.json({ data: [{ n: String(opts.lines ?? 3) }] });
    if (call.sql.startsWith("SELECT created_by")) {
      const found = opts.datasets?.find((d) => d.team_id === params.team_id && d.dataset_id === params.dataset_id);
      return Response.json({ data: found ? [{ created_by: found.created_by }] : [] });
    }
    if (call.sql.startsWith("SELECT dataset_id")) return Response.json({ data: opts.listed ?? [] });
    return new Response("");
  };
  return { cloud: new Cloud({ url: "https://example.invalid:8443", user: "u", password: "p" }, http), calls };
}

/** The statements of the calls, one short label each: `CREATE`, `INSERT <table>`, `DELETE <table>`, `SELECT`. */
export function labels(calls: Call[]): string[] {
  return calls.map((c) => {
    const insert = c.sql.match(/^INSERT INTO (\S+)/);
    if (insert) return `INSERT ${insert[1]}`;
    const del = c.sql.match(/^DELETE FROM (\S+)/);
    if (del) return `DELETE ${del[1]}`;
    return c.sql.split(" ")[0]!;
  });
}
