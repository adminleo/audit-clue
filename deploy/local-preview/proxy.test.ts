import { expect, test } from "bun:test";
import { startDashboard, type PreviewState } from "./dashboard.ts";
import { startProxy } from "./proxy.ts";

test("dashboard changes builds only from its own origin and escapes PR titles", async () => {
  const state: PreviewState = {
    refs: [{ id: "3", title: "<svg onload=alert(1)>", branch: "review", sha: "1234567890" }],
    selected: "main",
    running: { id: "3", sha: "1234567890" },
    status: "Ready",
  };
  const dashboard = startDashboard(
    {
      snapshot: () => state,
      select(id) {
        state.selected = id;
      },
      refresh() {},
    },
    0,
  );
  try {
    const origin = `http://127.0.0.1:${dashboard.port}`;
    const html = await (await fetch(origin)).text();
    expect(html).toContain("http://pr-3.localhost:8791/preview");
    expect(html).toContain("&lt;svg");
    expect(html).not.toContain("<svg");
    const select = (source: string) =>
      fetch(origin + "/select/3", {
        method: "POST",
        headers: { Origin: source },
        redirect: "manual",
      });
    expect((await select("http://pr-3.localhost:8791")).status).toBe(403);
    expect(state.selected).toBe("main");
    expect((await select(origin)).status).toBe(303);
    expect(state.selected).toBe("3");
  } finally {
    await dashboard.stop(true);
  }
});

test("the branch-bound proxy forwards the guest session, redirects and binary assets", async () => {
  const wasm = new Uint8Array(128 * 1024).fill(0xff);
  const upstream = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const path = new URL(request.url).pathname;
      if (path === "/preview")
        return new Response(null, {
          status: 303,
          headers: { Location: "/app/cases", "Set-Cookie": "ac_preview_viewer=guest; Domain=localhost" },
        });
      if (path === "/api/me") return new Response(request.headers.get("cookie"));
      if (path === "/api/auth/logout") return new Response(request.method);
      if (path === "/worker.js")
        return new Response("export {};", {
          headers: { "Content-Type": "text/javascript", "Content-Security-Policy": "default-src *" },
        });
      return new Response(wasm, { headers: { "Content-Type": "application/wasm" } });
    },
  });
  let id = "3";
  const proxy = startProxy(
    () => ({ id, sha: "123", container: `sample-${id}` }),
    "docker",
    0,
    (argv) => {
      expect(argv.slice(0, 6)).toEqual(["docker", "exec", "-i", `sample-${id}`, "bun", "-e"]);
      // Exercise the actual container script against a real server without depending on a Docker daemon.
      const script = argv[6]!.replace("127.0.0.1:8787", `127.0.0.1:${upstream.port}`);
      return Bun.spawn([process.execPath, "-e", script], { stdin: "pipe", stdout: "pipe", stderr: "ignore" });
    },
  );
  const host = `pr-3.localhost:${proxy.port}`;
  const call = (path: string, method = "GET", extra?: Record<string, string>) =>
    fetch(`http://127.0.0.1:${proxy.port}${path}`, { method, headers: { Host: host, ...extra }, redirect: "manual" });
  try {
    const login = await call("/preview");
    expect(login.status).toBe(303);
    expect(login.headers.get("Location")).toBe("/app/cases");
    expect(login.headers.get("Set-Cookie")).toContain("ac_preview_viewer=guest;");
    expect(login.headers.get("Set-Cookie")).not.toContain("Domain");
    const me = await call("/api/me", "GET", { Cookie: "other=private; ac_preview_viewer=guest" });
    expect(await me.text()).toBe("ac_preview_viewer=guest");
    expect(me.headers.get("content-security-policy")).toContain("sandbox; default-src 'none'");
    // Service worker installation cannot persist an old PR build. The PDF's dedicated worker still loads WASM.
    expect((await call("/worker.js", "GET", { "Service-Worker": "script" })).status).toBe(403);
    expect((await call("/worker.js", "GET", { "Sec-Fetch-Dest": "serviceworker" })).status).toBe(403);
    const worker = await call("/worker.js", "GET", { "Sec-Fetch-Dest": "worker" });
    expect(await worker.text()).toBe("export {};");
    const policy = worker.headers.get("content-security-policy");
    expect(policy).toContain("worker-src 'self'");
    expect(policy).toContain("script-src 'self' 'wasm-unsafe-eval'");
    expect(policy).toContain("connect-src 'self'");
    expect(policy).not.toContain("default-src *");
    const asset = await call("/module.wasm");
    expect(asset.headers.get("content-type")).toBe("application/wasm");
    expect(new Uint8Array(await asset.arrayBuffer())).toEqual(wasm);
    expect((await call("/module.wasm", "HEAD")).status).toBe(200);
    expect((await call("/api/auth/logout", "POST")).status).toBe(403);
    expect(await (await call("/api/auth/logout", "POST", { Origin: `http://${host}` })).text()).toBe("POST");
    expect((await call("/api/other", "POST")).status).toBe(405);
    id = "main";
    expect((await call("/api/me")).status).toBe(409);
  } finally {
    await Promise.all([proxy.stop(true), upstream.stop(true)]);
  }
});
