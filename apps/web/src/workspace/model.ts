/** Derives the workspace view (one row per person, a 4-step track per case) from leads, drafts and the log. */
import type { AccusationDraft, Lead, PbcLogEntry, PersonSummary } from "@audit-clue/contracts";

export type CaseStatus = "open" | "suspect" | "proven" | "ready" | "sent" | "cleared";
export type StepState = "done" | "current" | "todo";

export type Person = {
  person_id: string;
  name: string;
  title: string;
  department: string;
  leads: Lead[];
  status: CaseStatus;
  /** Units spent on this person's leads (live requests only). */
  units: number;
  /** Expected value of the best candidate entry not requested yet; 0 when nothing is left to request. */
  worth: number;
  draft: AccusationDraft | null;
};

const RANK: Record<string, number> = { proven: 3, suspect: 2, open: 1, cleared: 0 };
const ORDER: Record<CaseStatus, number> = { ready: 0, proven: 1, suspect: 2, open: 3, sent: 4, cleared: 5 };

/**
 * Every tx_id that is done: requested for real, or already tried in a practice run (dry run). Either way the
 * workspace moves on to the next entry instead of offering the same one again. Logs are per dataset, so a
 * practice try never hides an entry on the Final.
 */
export function requestedIds(log: PbcLogEntry[]): Set<string> {
  return new Set(
    log.filter((e) => e.mode === "live" || e.mode === "cache_hit" || e.mode === "dry_run").flatMap((e) => e.tx_ids),
  );
}

/** Entries only tried in a practice run, so the UI can say "practised" instead of "requested". */
export function practicedIds(log: PbcLogEntry[]): Set<string> {
  const real = new Set(log.filter((e) => e.mode === "live" || e.mode === "cache_hit").flatMap((e) => e.tx_ids));
  return new Set(
    log
      .filter((e) => e.mode === "dry_run")
      .flatMap((e) => e.tx_ids)
      .filter((t) => !real.has(t)),
  );
}

export function buildPeople(
  leads: Lead[],
  people: PersonSummary[],
  drafts: AccusationDraft[],
  log: PbcLogEntry[],
): Person[] {
  const byId = new Map(people.map((p) => [p.person_id, p]));
  const leadPerson = new Map(leads.map((l) => [l.lead_id, l.person_id]));
  const requested = requestedIds(log);
  const units = new Map<string, number>();
  for (const e of log) {
    const pid = e.lead_id ? leadPerson.get(e.lead_id) : undefined;
    if (pid && e.mode === "live") units.set(pid, (units.get(pid) ?? 0) + e.units_charged);
  }
  const grouped = new Map<string, Lead[]>();
  for (const l of leads) grouped.set(l.person_id, [...(grouped.get(l.person_id) ?? []), l]);

  return [...grouped.entries()]
    .map(([pid, ls]) => {
      const p = byId.get(pid);
      const draft =
        drafts.find((d) => d.person_id === pid && d.status !== "rejected" && d.status !== "withdrawn") ?? null;
      const best = ls.map((l) => l.status).sort((a, b) => (RANK[b] ?? 0) - (RANK[a] ?? 0))[0] ?? "open";
      const status: CaseStatus = draft ? (draft.status === "sent" ? "sent" : "ready") : best;
      const open = status === "open" || status === "suspect";
      const worth = open
        ? Math.max(
            0,
            ...ls.flatMap((l) => l.candidate_tx.filter((c) => !requested.has(c.tx_id)).map((c) => c.expected_value)),
          )
        : 0;
      return {
        person_id: pid,
        name: p?.name ?? pid,
        title: p?.title ?? "",
        department: p?.department ?? "",
        leads: [...ls].sort((a, b) => b.suspicion_score - a.suspicion_score),
        status,
        units: units.get(pid) ?? 0,
        worth: worth * Math.max(...ls.map((l) => l.suspicion_score)),
        draft,
      };
    })
    .sort((a, b) => ORDER[a.status] - ORDER[b.status] || b.worth - a.worth);
}

/** Plain words for the case states, used everywhere in the UI. */
export const STATUS_LABEL: Record<CaseStatus, string> = {
  open: "New",
  suspect: "Suspicious",
  proven: "Proven",
  ready: "Ready to send",
  sent: "Sent",
  cleared: "Cleared",
};

/** How a person appears on a ledger entry, in plain words. */
export const ROLE_LABEL: Record<string, string> = {
  preparer: "entered it",
  approver: "approved it",
  memo_employee: "named in the memo",
  sales_rep: "sales rep on it",
  document: "named in a document",
};

/** How unusual a signal is among colleagues with the same job. */
export function rarity(baseRate: number): string {
  const pct = Math.round(baseRate * 100);
  if (pct >= 50) return `common for this job (${pct} % of colleagues do it)`;
  return `only ${pct} % of colleagues with the same job do this`;
}

export function strength(score: number): string {
  return score >= 0.7 ? "strong signal" : score >= 0.4 ? "medium signal" : "weak signal";
}

/** The four steps of a case: flagged, prove it, clear the others, send. */
export function steps(p: Person): { key: string; label: string; state: StepState; note: string }[] {
  const evidence = p.leads.reduce((n, l) => n + l.evidence_ids.length, 0);
  const neighbours = p.leads.flatMap((l) => l.neighbours);
  const proven = p.status === "proven" || p.status === "ready" || p.status === "sent";
  const ruledOut = proven && neighbours.every((n) => (n.why_not_to_blame ?? "").trim().length > 0);
  const released = p.status === "sent";
  const s = (done: boolean, current: boolean): StepState => (done ? "done" : current ? "current" : "todo");
  if (p.status === "cleared")
    return [
      { key: "spot", label: "Flagged", state: "done", note: "by the free data" },
      { key: "prove", label: "Prove it", state: "done", note: "documents explain it" },
      { key: "others", label: "Clear the others", state: "todo", note: "not needed" },
      { key: "release", label: "Send", state: "todo", note: "not needed" },
    ];
  return [
    { key: "spot", label: "Flagged", state: "done", note: "by the free data" },
    {
      key: "prove",
      label: "Prove it",
      state: s(proven, !proven),
      note: proven ? "2 documents support it" : `${evidence} of 2 documents`,
    },
    {
      key: "others",
      label: "Clear the others",
      state: s(ruledOut, proven && !ruledOut),
      note: neighbours.length
        ? `${neighbours.length} colleague${neighbours.length === 1 ? "" : "s"} checked`
        : "nobody else involved",
    },
    {
      key: "release",
      label: "Send",
      state: s(released, ruledOut && !released),
      note: released ? "sent" : "after your approval",
    },
  ];
}

/** One sentence on what to do now and why, for the current step. */
export function guide(p: Person, hasNext: boolean): { step: string; text: string } {
  switch (p.status) {
    case "open":
    case "suspect":
      return hasNext
        ? {
            step: "Prove it",
            text: "The free data says this is unusual, but only documents prove it. Get the paperwork for the most telling entry below. Each request counts against our score, so fewer is better.",
          }
        : {
            step: "Prove it",
            text: "No entry is left that is worth a request. If the documents did not back it up, mark the person cleared.",
          };
    case "proven":
      return {
        step: "Clear the others",
        text: "Two independent documents support it and nothing speaks against it. Check that the people around this person did nothing wrong, then draft the accusation.",
      };
    case "ready":
      return {
        step: "Send",
        text: "Read the draft: every sentence links to its proof. Then approve with Freigeben and the code from your phone.",
      };
    case "sent":
      return { step: "Done", text: "Sent. The evidence pack shows the full trail, source by source." };
    case "cleared":
      return { step: "Done", text: "Cleared: the documents explain the pattern. Nothing more to do here." };
  }
}
