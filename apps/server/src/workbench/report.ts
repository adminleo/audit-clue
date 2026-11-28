/**
 * Report: one row per case with the auditor's conclusion, plus two exports — the workpaper (a self-contained
 * HTML page the auditor can file or print) and the decision log (CSV, one line per decision and undo).
 */
import type { WbCaseFile, WbDecision, WbReportRow } from "@audit-clue/contracts";
import { amount, n } from "./format.ts";

export const severity = (v: number): WbReportRow["severity"] =>
  v >= 100_000 ? "high" : v >= 10_000 ? "medium" : "low";

const CONCLUSION: Record<string, string> = { fraud: "Fraud", error: "Error, no intent", no_issue: "No issue" };

export function conclusionText(file: Pick<WbCaseFile, "card">): string {
  const c = file.card;
  if (c.state === "concluded") return CONCLUSION[c.conclusion ?? ""] ?? "Concluded";
  if (c.state === "cleared") return `Cleared${c.decided?.reason ? `: ${c.decided.reason}` : ""}`;
  return `Open · ${c.state[0]!.toUpperCase()}${c.state.slice(1)}`;
}

const esc = (s: string) =>
  s.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);

export function workpaper(opts: {
  engagement: string;
  dataset: string;
  files: WbCaseFile[];
  rows: WbReportRow[];
  decisions: WbDecision[];
  requestsUsed: number;
}): string {
  const now = new Date().toISOString().slice(0, 16).replace("T", " ");
  const caseSection = (f: WbCaseFile) => `
<section>
  <h2>${esc(f.card.name)} <small>${esc(f.role)} · ${esc(f.department)}</small></h2>
  <p><b>Conclusion:</b> ${esc(conclusionText(f))} · <b>Evidence:</b> ${esc(f.card.strength)} · <b>At stake:</b> ${amount(Number(f.card.amount))}</p>
  <table>
    <tr><th>Could they?</th><td>${esc(f.could.finding ?? "Nothing found")}</td></tr>
    <tr><th>Did they?</th><td>${esc(f.did.finding ?? "Nothing found")}</td></tr>
    <tr><th>Did they gain?</th><td>${esc(f.gain.finding ?? "Nothing found")}</td></tr>
  </table>
  <h3>Innocent explanations checked</h3>
  <ul>${f.explanations.map((e) => `<li>${esc(e.question)} <b>${esc(e.status)}</b>: ${esc(e.reason)}</li>`).join("")}</ul>
  <h3>Done</h3>
  <ul>${f.done.map((d) => `<li>${esc(d.text)}</li>`).join("")}</ul>
</section>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Workpaper · ${esc(opts.engagement)}</title>
<style>
body{font:14px/1.5 system-ui,sans-serif;max-width:900px;margin:40px auto;color:#1d1d1f}
h1{font-size:22px}h2{font-size:17px;margin-top:32px}h2 small{color:#666;font-weight:400}h3{font-size:14px}
table{border-collapse:collapse;width:100%;margin:8px 0}th,td{border-bottom:1px solid #ddd;padding:4px 8px;text-align:left;vertical-align:top}
td.num{text-align:right;font-variant-numeric:tabular-nums;font-family:ui-monospace,monospace}
</style></head><body>
<h1>Workpaper · ${esc(opts.engagement)}</h1>
<p>Dataset ${esc(opts.dataset)} · prepared ${now} UTC · ${n(opts.rows.length)} cases · ${n(opts.requestsUsed)} document requests used · ${n(opts.decisions.length)} auditor decisions</p>
<table><tr><th>Person</th><th>Conclusion</th><th>Severity</th><th>Amount</th><th>Evidence</th><th>Requests</th></tr>
${opts.rows
  .map(
    (r) =>
      `<tr><td>${esc(r.person)}</td><td>${esc(r.conclusion)}</td><td>${r.severity}</td><td class="num">${amount(Number(r.amount))}</td><td>${r.strength}</td><td class="num">${r.requests_used}</td></tr>`,
  )
  .join("\n")}</table>
${opts.files.map(caseSection).join("\n")}
</body></html>`;
}

const csvCell = (v: string | null | undefined) => {
  const s = v ?? "";
  return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};

export function decisionLogCsv(decisions: WbDecision[]): string {
  const head = [
    "decision_id",
    "at",
    "by",
    "target_kind",
    "target_id",
    "action",
    "value",
    "reason",
    "undone_at",
    "undone_by",
    "undo_reason",
  ];
  return [
    head.join(","),
    ...decisions.map((d) =>
      [
        d.decision_id,
        d.at,
        d.by.name,
        d.target.kind,
        d.target.id,
        d.action,
        d.value,
        d.reason,
        d.undone?.at,
        d.undone?.by.name,
        d.undone?.reason,
      ]
        .map(csvCell)
        .join(","),
    ),
  ].join("\n");
}
