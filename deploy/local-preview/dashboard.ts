import { previewHostname } from "./proxy.ts";

export type PreviewRef = { id: string; title: string; sha: string; branch: string; url?: string };

export type PreviewState = {
  refs: PreviewRef[];
  selected: string;
  running?: { id: string; sha: string };
  status: string;
  error?: string;
  updatedAt?: string;
};

export interface PreviewManager {
  snapshot(): PreviewState;
  select(id: string): void | Promise<void>;
  refresh(): void | Promise<void>;
}

function escapeHtml(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

function refLabel(id: string) {
  return id === "main" ? "main" : `PR #${id}`;
}

function commit(sha: string) {
  return `<code title="${escapeHtml(sha)}">${escapeHtml(sha.slice(0, 8))}</code>`;
}

function sourceLink(ref: PreviewRef) {
  if (!ref.url || !ref.url.startsWith("https://github.com/")) return "";
  return ` <a class="source" href="${escapeHtml(ref.url)}" target="_blank" rel="noreferrer">GitHub ↗</a>`;
}

function row(ref: PreviewRef, selected: string) {
  const label = escapeHtml(refLabel(ref.id));
  const action =
    ref.id === selected
      ? '<span class="selected" aria-label="Selected build">Selected</span>'
      : `<form action="/select/${encodeURIComponent(ref.id)}" method="post">
           <button id="select-${escapeHtml(ref.id)}" aria-label="Preview ${label}">Preview</button></form>`;
  return `<li><div class="details"><strong>${label}</strong> ${escapeHtml(ref.title)}
    <small>${escapeHtml(ref.branch)} <span aria-hidden="true">·</span> ${commit(ref.sha)}${sourceLink(ref)}</small>
  </div>${action}</li>`;
}

const styles = `
  :root { color-scheme: light; font-family:Inter,system-ui,sans-serif; color:#15171b; background:#f7f7f5 }
  * { box-sizing:border-box }
  body { margin:0 }
  main { width:min(48rem,100%); margin:clamp(2rem,8vh,5rem) auto; padding:0 1.25rem }
  h1 { font-size:clamp(2.2rem,6vw,3.3rem); letter-spacing:-.055em; margin:0 0 1.3rem; line-height:1 }
  h2 { margin:0; font-size:1.1rem; letter-spacing:-.025em }
  a { color:#2547d0 }
  button,.open { font:inherit; font-size:.88rem; font-weight:600; padding:.55rem .8rem; border:1px solid #c9cbd1;
    border-radius:.4rem; background:white; color:#22252b; cursor:pointer }
  button:hover { background:#f1f2f5 }
  .open { white-space:nowrap; text-decoration:none; background:#2547d0; border-color:#2547d0; color:white }
  .open:hover { background:#1738b8 }
  a:focus-visible,button:focus-visible { outline:3px solid #6882ed; outline-offset:3px }
  .summary,.list-head,li { display:flex; gap:1rem; align-items:center; justify-content:space-between }
  .summary { background:#fff; border:1px solid #d9d9d5; border-left:4px solid #2547d0; padding:1.2rem; border-radius:.5rem }
  .summary p { margin:.4rem 0 0; color:#505762 }
  .list-head { margin:2.2rem 0 .6rem }
  ul { margin:0; padding:0; list-style:none; background:white; border:1px solid #dedfdb; border-radius:.5rem }
  li { padding:1rem; border-bottom:1px solid #e5e5e2 }
  li:last-child { border-bottom:0 }
  .details { min-width:0; overflow-wrap:anywhere; line-height:1.5 }
  .details strong { margin-right:.25rem }
  small { display:block; font-size:.81rem; color:#59606a }
  .source { margin-left:.6rem }
  .selected { color:#24429e; font-weight:600; font-size:.86rem }
  .message { color:#962c21; white-space:pre-wrap; overflow-wrap:anywhere }
  code { font-family:ui-monospace,monospace }
  @media(max-width:420px) { .summary { align-items:flex-start; flex-direction:column } }
`;

// Update only when the manager reports a change. Forms also submit normally with JavaScript disabled.
const pollingScript = `
  let panel = document.querySelector("main");
  async function poll() {
    try {
      const response = await fetch("/", {headers:{"If-None-Match":panel.dataset.revision}});
      if (response.status === 200) {
        const next = new DOMParser().parseFromString(await response.text(),"text/html").querySelector("main");
        if (next) {
          const focused = document.activeElement.id;
          panel.replaceWith(next);
          panel = next;
          if (focused) document.getElementById(focused)?.focus({preventScroll:true});
        }
      }
    } catch { /* The next poll reconnects when the local supervisor restarts. */ }
    setTimeout(poll, 4000);
  }
  setTimeout(poll, 4000);
`;

function dashboardPage(state: PreviewState, revision: string, appPort: number, notice?: string) {
  const running = state.running;
  const checked = state.updatedAt ? new Date(state.updatedAt) : undefined;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>Local previews · Audit Clue</title><style>${styles}</style></head><body>
    <main data-revision="${escapeHtml(revision)}"><h1>Local previews</h1>
    <section class="summary" aria-label="Website preview"><div>
      <h2>${running ? `Serving ${escapeHtml(refLabel(running.id))} · ${commit(running.sha)}` : "Preparing website"}</h2>
      <p>${escapeHtml(state.status)}</p></div>
      ${running ? `<a class="open" href="http://${previewHostname(running.id)}:${appPort}/preview" target="_blank" rel="noreferrer">Open website ↗</a>` : ""}
    </section>
    ${notice || state.error ? `<p class="message" role="alert">${escapeHtml(notice || state.error || "")}</p>` : ""}
    <div class="list-head"><h2>Branches &amp; pull requests</h2>
      <form action="/refresh" method="post"><button id="refresh">Refresh from GitHub</button></form></div>
    ${
      state.refs.length
        ? `<ul>${state.refs.map((ref) => row(ref, state.selected)).join("")}</ul>`
        : "<p>Waiting for branches from GitHub.</p>"
    }
    ${checked && !Number.isNaN(checked.getTime()) ? `<p><small>Last checked ${escapeHtml(checked.toLocaleTimeString())}</small></p>` : ""}
    </main><script>${pollingScript}</script></body></html>`;
}

export function startDashboard(manager: PreviewManager, port = 8790, appPort = 8791) {
  return Bun.serve({
    hostname: "127.0.0.1",
    port,
    maxRequestBodySize: 1024,
    async fetch(request, server) {
      const url = new URL(request.url);
      const host = request.headers.get("host");
      if (host !== `127.0.0.1:${server.port}` && host !== `localhost:${server.port}`) {
        return new Response("Loopback host required", { status: 403 });
      }

      const headers = {
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy":
          "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
      };
      if (request.method === "GET" && url.pathname === "/api/state") {
        return Response.json(manager.snapshot(), { headers });
      }
      if (request.method === "GET" && url.pathname === "/") {
        const state = manager.snapshot();
        const revision = `"${Bun.hash(JSON.stringify(state)).toString(16)}"`;
        if (request.headers.get("if-none-match") === revision) return new Response(null, { status: 304, headers });
        return new Response(dashboardPage(state, revision, appPort), {
          headers: { ...headers, "Content-Type": "text/html; charset=utf-8", ETag: revision },
        });
      }
      if (request.method === "POST") {
        if (request.headers.get("origin") !== `http://${host}`)
          return new Response("Same origin required", { status: 403 });
        const selected = /^\/select\/(main|[1-9]\d*)$/.exec(url.pathname)?.[1];
        try {
          if (url.pathname === "/refresh") void manager.refresh();
          else if (selected && manager.snapshot().refs.some((ref) => ref.id === selected))
            await manager.select(selected);
          else return new Response("Unknown preview", { status: 404 });
        } catch (error) {
          const notice = error instanceof Error ? error.message : "The preview request failed.";
          return new Response(dashboardPage(manager.snapshot(), "", appPort, notice), {
            status: 409,
            headers: { ...headers, "Content-Type": "text/html; charset=utf-8" },
          });
        }
        return new Response(null, { status: 303, headers: { ...headers, Location: "/" } });
      }
      return new Response("Not found", { status: 404 });
    },
  });
}
