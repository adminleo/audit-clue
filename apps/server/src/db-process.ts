/**
 * A dataset's chDB in a child process. chDB allows one data directory per process, so the server keeps its configured
 * dataset in-process (`db.ts`) and opens any other one (a team dataset, `?dataset=final` beside Practice) here: the
 * same `Db` interface, each call sent over IPC to a Bun child that holds the session. Run with a data directory as its
 * argument, this file is that child; it exits when the server goes away.
 */
import { type Db, openDbAt } from "./db.ts";

type Op = "rows" | "exec" | "insertCsv" | "insertJson" | "hasTable";
type Call = { id: number; op: Op; args: unknown[] };
type Reply = { id: number; value?: unknown; error?: string } | { ready: true } | { failed: string };

/** Opens `<dataDir>/chdb` in its own process. Resolves once the session is open; rejects when it cannot open. */
export async function openDbProcess(dataDir: string): Promise<Db> {
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  let seq = 0;
  let gone: Error | null = null;
  let started!: { resolve: () => void; reject: (e: Error) => void };
  const ready = new Promise<void>((resolve, reject) => (started = { resolve, reject }));

  const child = Bun.spawn([process.execPath, import.meta.path, dataDir], {
    stdio: ["ignore", "inherit", "inherit"],
    serialization: "advanced",
    ipc(message: Reply) {
      if ("ready" in message) return started.resolve();
      if ("failed" in message) return started.reject(new Error(message.failed));
      const call = pending.get(message.id);
      if (!call) return;
      pending.delete(message.id);
      if (message.error !== undefined) call.reject(new Error(message.error));
      else call.resolve(message.value);
    },
  });
  void child.exited.then((code) => {
    gone = new Error(`the chDB process for ${dataDir} stopped (exit ${code})`);
    started.reject(gone);
    for (const call of pending.values()) call.reject(gone);
    pending.clear();
  });
  await ready;

  const call = <T>(op: Op, ...args: unknown[]) =>
    new Promise<T>((resolve, reject) => {
      if (gone) return reject(gone);
      const id = ++seq;
      pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      child.send({ id, op, args } satisfies Call);
    });
  return {
    rows: <T>(sql: string, params?: Record<string, unknown>) => call<T[]>("rows", sql, params),
    exec: (sql) => call<void>("exec", sql),
    insertCsv: (table, csv) => call<void>("insertCsv", table, csv),
    insertJson: (table, rows) => call<void>("insertJson", table, rows),
    hasTable: (name) => call<boolean>("hasTable", name),
    close: () => child.kill(),
  };
}

// --- the child ------------------------------------------------------------------------------------------------------

if (import.meta.main) {
  const dir = process.argv[2];
  const send = (m: Reply) => process.send?.(m);
  try {
    if (!dir) throw new Error("db-process: no data directory given");
    const db = await openDbAt(dir);
    // The server went away (or closed this database): close the session and leave.
    process.on("disconnect", () => {
      db.close();
      process.exit(0);
    });
    process.on("message", async ({ id, op, args }: Call) => {
      try {
        const fn = db[op] as (...a: unknown[]) => Promise<unknown>;
        send({ id, value: await fn(...args) });
      } catch (err) {
        send({ id, error: err instanceof Error ? err.message : String(err) });
      }
    });
    send({ ready: true });
  } catch (err) {
    send({ failed: err instanceof Error ? err.message : String(err) });
    process.exit(1);
  }
}
