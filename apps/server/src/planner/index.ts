/** Picks the next PBC request: the best unrequested candidate transaction of the strongest live lead. */
import type { Lead, PlannerNext } from "@audit-clue/contracts";

export function nextRequest(leads: Lead[], alreadyRequested: (txId: string) => boolean): PlannerNext | null {
  const candidates = leads
    .filter((l) => l.status === "open" || l.status === "suspect")
    .flatMap((lead) => lead.candidate_tx.map((c) => ({ lead, c })))
    .filter(({ c }) => !alreadyRequested(c.tx_id))
    .sort((a, b) => b.lead.suspicion_score * b.c.expected_value - a.lead.suspicion_score * a.c.expected_value);
  const best = candidates[0];
  if (!best) return null;
  return {
    tx_ids: [best.c.tx_id],
    lead_id: best.lead.lead_id,
    reason: best.c.reason,
    expected_value: best.c.expected_value,
    units: 1,
  };
}
