/** Each entry costs one unit, even when the same records can resolve several open leads. */
import type { Lead, PlannerNext } from "@audit-clue/contracts";

export function nextRequest(leads: Lead[], alreadyRequested: (txId: string) => boolean): PlannerNext | null {
  const entries = new Map<string, { lead: Lead; candidate: Lead["candidate_tx"][number]; score: number }[]>();
  for (const lead of leads) {
    if (lead.status !== "open" && lead.status !== "suspect") continue;
    for (const candidate of lead.candidate_tx) {
      if (alreadyRequested(candidate.tx_id)) continue;
      const matches = entries.get(candidate.tx_id) ?? [];
      if (matches.some((m) => m.lead.lead_id === lead.lead_id)) continue;
      matches.push({ lead, candidate, score: lead.suspicion_score * candidate.expected_value });
      entries.set(candidate.tx_id, matches);
    }
  }
  const ranked = Array.from(entries, ([txId, matches]) => ({
    txId,
    matches: matches.sort((a, b) => b.score - a.score || a.lead.lead_id.localeCompare(b.lead.lead_id)),
    value: matches.reduce((sum, m) => sum + m.score, 0),
  })).sort((a, b) => b.value - a.value || a.txId.localeCompare(b.txId));
  const best = ranked[0];
  if (!best) return null;
  const [primary] = best.matches;
  const reasons = [...new Set(best.matches.map((m) => m.candidate.reason))];
  return {
    tx_ids: [best.txId],
    lead_id: primary!.lead.lead_id,
    reason: best.matches.length > 1 ? `Checks ${best.matches.length} open leads. ${reasons.join(" ")}` : reasons[0]!,
    expected_value: primary!.candidate.expected_value,
    units: 1,
  };
}
