import { expect, test } from "bun:test";
import { renewUpdatedPreview } from "../../apps/web/src/preview-session.ts";

test("an open tab reloads only after a new commit of its own target has issued a viewer session", async () => {
  const previous = { label: "PR #17", sha: "abcdef1" };
  let health = Response.json({ ok: true, preview: previous });
  let entryStatus = 303;
  const requests: string[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      const path = new URL(req.url).pathname;
      requests.push(path);
      if (path === "/api/health") return health.clone();
      if (path === "/preview" && entryStatus === 303) {
        return new Response(null, {
          status: 303,
          headers: { Location: "/app/cases", "Set-Cookie": "ac_preview_viewer=new; Path=/" },
        });
      }
      if (path === "/preview") return new Response(null, { status: entryStatus });
      return new Response("sample case");
    },
  });
  const check = () => renewUpdatedPreview(server.url.origin, previous, AbortSignal.timeout(2000));
  try {
    expect(await check()).toBe(false);
    health = Response.json({ ok: true });
    expect(await check()).toBe(false);
    health = Response.json({ ok: true, preview: { label: "PR #18", sha: "abcdef2" } });
    expect(await check()).toBe(false);
    health = new Response(null, { status: 409 });
    expect(await check()).toBe(false);
    expect(requests).toEqual(Array(4).fill("/api/health"));

    health = Response.json({ ok: true, preview: { ...previous, sha: "abcdef2" } });
    entryStatus = 409;
    expect(await check()).toBe(false);
    expect(requests.slice(-2)).toEqual(["/api/health", "/preview"]);
    entryStatus = 303;
    expect(await check()).toBe(true);
    expect(requests.slice(-3)).toEqual(["/api/health", "/preview", "/app/cases"]);
  } finally {
    await server.stop(true);
  }
});
