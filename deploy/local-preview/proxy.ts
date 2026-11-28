export type RunningContainer = { id: string; sha: string; container: string };

export function previewHostname(id: string) {
  if (id === "main") return "main.localhost";
  if (!/^[1-9]\d*$/.test(id)) throw new Error("Invalid PR number");
  return `pr-${id}.localhost`;
}

// This script runs inside the network-isolated container. Request data is passed on stdin.
const forward = `
  import { once } from "node:events";
  const { method, path, cookie } = JSON.parse(await Bun.stdin.text());
  const response = await fetch("http://127.0.0.1:8787" + path, {
    method, headers: { cookie, "accept-encoding": "identity" }, redirect: "manual",
    signal: AbortSignal.timeout(30000),
  });
  const info = {
    status: response.status,
    type: response.headers.get("content-type"),
    disposition: response.headers.get("content-disposition"),
    location: response.headers.get("location"),
    cookies: response.headers.getSetCookie(),
  };
  process.stdout.write(JSON.stringify(info) + "\\n");
  if (response.body) {
    for await (const bytes of response.body) {
      if (!process.stdout.write(bytes)) await once(process.stdout, "drain");
    }
  }
`;

const cookiePattern = /(?:^|;\s*)(ac_preview_viewer=[A-Za-z0-9_-]{0,512})(?:;|$)/;

// The proxy owns browser policy, including the policy on the PDF worker's own response.
const pagePolicy = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self'",
  "connect-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "frame-src 'self'",
  "frame-ancestors 'none'",
  "form-action 'self'",
  "base-uri 'none'",
  "object-src 'none'",
].join("; ");
// The workbench displays HTML records in a sandboxed frame. Apply that boundary on direct visits as well.
const recordPolicy =
  "sandbox; default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'";

type ResponseInfo = {
  status: number;
  type: string | null;
  disposition: string | null;
  location: string | null;
  cookies: string[];
};

async function readInfo(reader: ReadableStreamDefaultReader<Uint8Array>) {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) throw new Error("Container stopped before sending headers");
    const split = value.indexOf(10);
    const header = split === -1 ? value : value.subarray(0, split);
    size += header.byteLength;
    if (size > 32_768) throw new Error("Container headers exceed size limit");
    chunks.push(header);
    if (split !== -1) {
      const info: ResponseInfo = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      return { info, firstBytes: value.subarray(split + 1) };
    }
  }
}

function responseHeaders(info: ResponseInfo, pathname: string) {
  const headers = new Headers({
    "Cache-Control": "no-store",
    "Content-Security-Policy": pathname.startsWith("/api/") ? recordPolicy : pagePolicy,
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-DNS-Prefetch-Control": "off",
  });
  if (info.type) headers.set("Content-Type", info.type);
  if (info.disposition) headers.set("Content-Disposition", info.disposition);
  if (info.location) {
    const origin = "http://127.0.0.1:8787";
    const target = new URL(info.location, origin);
    if (target.origin !== origin || target.pathname.startsWith("//")) throw new Error("External preview redirect");
    headers.set("Location", target.pathname + target.search + target.hash);
  }
  for (const cookie of info.cookies) {
    // The demo's only cookie is host-only and HttpOnly, including when a PR supplies broader attributes.
    const value = /^ac_preview_viewer=([A-Za-z0-9_-]{0,512})(?:;|$)/.exec(cookie)?.[1];
    if (value !== undefined)
      headers.append(
        "Set-Cookie",
        `ac_preview_viewer=${value}; HttpOnly; Path=/; SameSite=Strict; Max-Age=${value ? 3600 : 0}`,
      );
  }
  return headers;
}

function spawnBridge(argv: string[]) {
  return Bun.spawn(argv, { stdin: "pipe", stdout: "pipe", stderr: "ignore" });
}

export function startProxy(
  running: () => RunningContainer | undefined,
  docker: string,
  port = 8791,
  spawn = spawnBridge,
) {
  let pending = 0;
  return Bun.serve({
    hostname: "127.0.0.1",
    port,
    maxRequestBodySize: 1024,
    idleTimeout: 45,
    async fetch(request, server) {
      const target = running();
      if (!target)
        return new Response("No website is running. Select a build in the preview dashboard.", { status: 503 });
      const host = `${previewHostname(target.id)}:${server.port}`;
      if (request.headers.get("host") !== host) {
        return new Response("This build is no longer active. Open the website from the preview dashboard.", {
          status: 409,
        });
      }
      const url = new URL(request.url);
      // Browsers mark service worker installation and update requests. Dedicated PDF workers remain available.
      if (request.headers.has("service-worker") || request.headers.get("sec-fetch-dest") === "serviceworker") {
        return new Response("Service workers are disabled in previews.", { status: 403 });
      }
      const logout = request.method === "POST" && url.pathname === "/api/auth/logout";
      if (logout && request.headers.get("origin") !== `http://${host}`)
        return new Response("Same origin required", { status: 403 });
      if (!logout && request.method !== "GET" && request.method !== "HEAD") {
        return Response.json({ error: "This preview is read-only." }, { status: 405 });
      }
      if (pending >= 24) return new Response("Preview busy", { status: 503, headers: { "Retry-After": "1" } });

      let worker;
      try {
        worker = spawn([docker, "exec", "-i", target.container, "bun", "-e", forward]);
      } catch {
        return new Response("Could not reach the preview container.", { status: 502 });
      }
      const child = worker;
      pending++;
      const stop = () => child.kill();
      const timeout = setTimeout(stop, 35_000);
      request.signal.addEventListener("abort", stop, { once: true });
      if (request.signal.aborted) stop();
      void child.exited.finally(() => {
        clearTimeout(timeout);
        request.signal.removeEventListener("abort", stop);
        pending--;
      });
      try {
        await child.stdin.write(
          JSON.stringify({
            method: request.method,
            path: url.pathname + url.search,
            cookie: cookiePattern.exec(request.headers.get("cookie") ?? "")?.[1] ?? "",
          }),
        );
        await child.stdin.end();
        const reader = child.stdout.getReader();
        const { info, firstBytes } = await readInfo(reader);
        if (running()?.container !== target.container) {
          stop();
          return new Response("The active build changed. Reopen it from the dashboard.", { status: 409 });
        }
        const headers = responseHeaders(info, url.pathname);
        if (request.method === "HEAD" || [204, 205, 304].includes(info.status)) {
          stop();
          return new Response(null, { status: info.status, headers });
        }
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            if (firstBytes.length) controller.enqueue(firstBytes);
          },
          async pull(controller) {
            const chunk = await reader.read();
            if (!chunk.done) controller.enqueue(chunk.value);
            else if ((await child.exited) === 0) controller.close();
            else controller.error(new Error("Preview connection ended early"));
          },
          cancel: stop,
        });
        return new Response(body, { status: info.status, headers });
      } catch {
        stop();
        return new Response("Could not read the response from the preview container.", { status: 502 });
      }
    },
  });
}
