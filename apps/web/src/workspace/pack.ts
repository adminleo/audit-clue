/**
 * Evidence pack: one self-contained HTML file per person that an auditor can read offline or hand on.
 * Claim → entry → document field → quote, who around the person was cleared and why, and what it cost.
 */
import type { Graph, LedgerEntry, PbcLogEntry } from "@audit-clue/contracts";
import { relationText } from "../components/EvidenceGraph.tsx";
import { PATTERNS } from "../patterns.ts";
import { type Person, rarity, ROLE_LABEL, STATUS_LABEL, steps, strength } from "./model.ts";

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const code = (s: string) => `<code>${esc(s)}</code>`;

export function buildPack(
  p: Person,
  graph: Graph,
  entries: LedgerEntry[],
  log: PbcLogEntry[],
  dataset: string,
): string {
  const label = (id: string) => graph.nodes.find((n) => n.id === id)?.label ?? id;
  const leadIds = new Set(p.leads.map((l) => l.lead_id));
  const requests = log.filter((e) => e.lead_id && leadIds.has(e.lead_id));
  const edges = graph.edges.filter((e) => e.source === p.person_id || e.target === p.person_id);
  const neighbours = p.leads.flatMap((l) => l.neighbours);
  const first = p.name.split(" ")[0] ?? p.name;

  const signals = p.leads
    .map((l) => {
      const s = l.signals[0];
      return `<li><b>${esc(PATTERNS[l.pattern_id] ?? l.pattern_id)}</b>: ${esc(s?.summary ?? l.hypothesis)}.
        ${esc(cap(rarity(s?.base_rate ?? 0)))}, ${esc(strength(l.suspicion_score))}.
        <div class="src">Entries: ${(s?.tx_ids ?? []).map(code).join(" ") || "—"}
        ${(s?.zip_paths ?? []).length ? ` · Records: ${s!.zip_paths.map(code).join(" ")}` : ""}</div></li>`;
    })
    .join("");

  const links = edges
    .map((e) => {
      const out = e.source === p.person_id;
      const other = esc(label(out ? e.target : e.source));
      const sentence = out
        ? `${esc(first)} ${esc(relationText(e))} ${other}`
        : `${other} ${esc(relationText(e))} ${esc(first)}`;
      const src = [
        e.document_id ? `Document ${code(e.document_id)}` : "",
        e.quote ? `<q>${esc(e.quote)}</q>` : "",
        e.zip_path ? `Records ${code(e.zip_path)}` : "",
        (e.tx_ids ?? (e.tx_id ? [e.tx_id] : [])).length
          ? `Entries ${(e.tx_ids ?? [e.tx_id!]).slice(0, 5).map(code).join(" ")}`
          : "",
      ]
        .filter(Boolean)
        .join(" · ");
      const tone = e.stance === "refutes" ? ' class="clears"' : "";
      return `<li${tone}>${sentence}${e.count && e.count > 1 ? ` (${e.count}×)` : ""}.<div class="src">${src || "—"}</div></li>`;
    })
    .join("");

  const rows = entries
    .slice(0, 40)
    .map(
      (e) =>
        `<tr><td>${code(e.tx_id)}</td><td>${esc(e.posting_date)}</td><td>${esc(e.memo)}</td><td>${esc(
          e.persons
            .filter((x) => x.person_id === p.person_id)
            .map((x) => ROLE_LABEL[x.relation] ?? x.relation)
            .join(", "),
        )}</td></tr>`,
    )
    .join("");

  const trail = requests
    .map(
      (e) =>
        `<tr><td>${esc(e.ts.slice(0, 16).replace("T", " "))}</td><td>${e.tx_ids.map(code).join(" ")}</td><td>${esc(
          e.reason,
        )}</td><td>${esc(e.mode.replaceAll("_", " "))}</td><td>${e.units_charged}</td></tr>`,
    )
    .join("");

  const rail = steps(p)
    .map((s, i) => `<span class="${s.state}">${i + 1} ${esc(s.label)}${s.state === "done" ? " ✓" : ""}</span>`)
    .join("");

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Evidence pack · ${esc(p.name)}</title>
<style>
body{font:15px/1.55 Inter,system-ui,sans-serif;color:#0e0f11;max-width:820px;margin:40px auto;padding:0 20px}
h1{font-size:28px;margin:4px 0}h2{font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:#6b7079;margin:32px 0 8px}
.meta{color:#6b7079;font-size:13px}ul{padding-left:18px}li{margin:8px 0}.src{color:#6b7079;font-size:13px;margin-top:2px}
code{font:12px "JetBrains Mono",ui-monospace,monospace;background:#eef1fd;color:#2547d0;padding:1px 5px;border-radius:4px}
q{color:#2b2e33}.clears{color:#15803d}table{width:100%;border-collapse:collapse;font-size:13px}td,th{border-top:1px solid #e6e6e3;padding:6px 6px 6px 0;text-align:left;vertical-align:top}
.rail span{display:inline-block;margin-right:14px;font-size:13px}.rail .done{font-weight:600}.rail .current{color:#2547d0;font-weight:600}.rail .todo{color:#6b7079}
footer{margin-top:40px;color:#6b7079;font-size:12px}@media print{body{margin:0}}
</style></head><body>
<p class="meta">Audit Clue · evidence pack · dataset ${esc(dataset)} · ${esc(p.person_id)}</p>
<h1>${esc(p.name)}</h1>
<p class="meta">${esc(p.title)}${p.department ? ` · ${esc(p.department)}` : ""} · ${esc(STATUS_LABEL[p.status])} · ${p.units} request${p.units === 1 ? "" : "s"} used</p>
<p class="rail">${rail}</p>
<h2>Why this person</h2><ul>${signals}</ul>
<h2>Connections and proof</h2>${links ? `<ul>${links}</ul>` : "<p class=meta>No links yet.</p>"}
<h2>Why not the people around them</h2>${
    neighbours.length
      ? `<ul>${neighbours.map((n) => `<li>${code(n.person_id)} (${esc(n.relation)}): ${esc(n.why_not_to_blame ?? "")}</li>`).join("")}</ul>`
      : "<p class=meta>Nobody else is involved so far.</p>"
  }
<h2>Requests and why</h2>${
    trail
      ? `<table><tr><th>Time</th><th>Entries</th><th>Reason</th><th>Mode</th><th>Counted</th></tr>${trail}</table>`
      : "<p class=meta>No requests for this person yet.</p>"
  }
<h2>Ledger entries (${entries.length}${entries.length > 40 ? ", first 40" : ""})</h2>
<table><tr><th>Entry</th><th>Date</th><th>Memo</th><th>Their part</th></tr>${rows}</table>
<footer>Generated ${esc(new Date().toISOString().slice(0, 16).replace("T", " "))} UTC from the stored ledger, company records, received documents and the request log.
Free-data signals are not proof; only documents are. Machine-made text is not part of this pack.</footer>
</body></html>`;
}

/** Builds the pack and hands it to the browser as a file. */
export function downloadPack(html: string, person: Person) {
  const url = URL.createObjectURL(new Blob([html], { type: "text/html" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `evidence-pack-${person.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.html`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
