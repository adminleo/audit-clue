/**
 * Document attribution: a scheme-first lead (on a supplier or employee record) gets its person once a received
 * document names who acted. The evidence reader's supporting findings in the documents of the lead's own entries
 * decide: a bank change, a record created without an HR action, an onboarding, a requisition or goods receipt, an
 * account held or an address shared. The person who acted becomes the lead's person_id with those findings as a
 * "document_attribution" signal; processors stay neighbours, and one a document says acted on instruction is
 * cleared outright. Nothing here accuses: the proof check still decides.
 */
import type { EvidenceItem, Lead } from "@audit-clue/contracts";

/** Findings that show someone acting on the scheme's object, not just keying an entry. */
const ACTED =
  /\.(bank_change|record_created|hr_actions_none|onboarded_by|requested_by|accepted_by|keyed_address|holder_address|address|account_holder|bank_account|owner|officer|entered_by|first_payment|forged_approval|self_approval|self_handling)$/;
const ON_INSTRUCTION = /\b(on (his|her|their) instruction|acted on instruction|as instructed by|at the request of)\b/i;

export type ReceivedDoc = { document_id: string; tx_ids: string[]; text: string };

export function attributeLeads(leads: Lead[], evidence: EvidenceItem[], docs: ReceivedDoc[]): Lead[] {
  const txOfDoc = new Map(docs.map((d) => [d.document_id, d.tx_ids]));
  return leads.map(attribute).sort((a, b) => b.suspicion_score - a.suspicion_score);

  function attribute(lead: Lead): Lead {
    if (lead.person_id || !lead.subject) return lead;
    const entries = new Set([...lead.candidate_tx.map((c) => c.tx_id), ...lead.signals.flatMap((s) => s.tx_ids)]);
    const ownDocs = new Set(docs.filter((d) => d.tx_ids.some((t) => entries.has(t))).map((d) => d.document_id));
    if (!ownDocs.size) return lead;
    const processors = new Set(lead.neighbours.filter((n) => n.relation === "processor").map((n) => n.person_id));
    // The subject itself (a ghost's own record) is the instrument, never the actor.
    const acted = evidence.filter(
      (e) =>
        e.stance === "supports" &&
        e.person_id &&
        e.person_id !== lead.subject!.id &&
        e.document_id &&
        ownDocs.has(e.document_id) &&
        ACTED.test(e.field),
    );
    const byPerson = new Map<string, EvidenceItem[]>();
    for (const e of acted) {
      const arr = byPerson.get(e.person_id!);
      if (arr) arr.push(e);
      else byPerson.set(e.person_id!, [e]);
    }
    const ranked = [...byPerson].sort((a, b) => b[1].length - a[1].length);
    const [actor, items] = ranked[0] ?? [];
    const instructed = docs.some((d) => ownDocs.has(d.document_id) && ON_INSTRUCTION.test(d.text));
    const neighbours = lead.neighbours
      .filter((n) => n.person_id !== actor)
      .map((n) =>
        instructed && processors.has(n.person_id)
          ? { ...n, why_not_to_blame: `${n.why_not_to_blame}; a received document says they acted on instruction` }
          : n,
      );
    if (!actor || !items) return { ...lead, neighbours };
    const docIds = [...new Set(items.map((e) => e.document_id!))];
    const weight = Math.min(1, 0.5 + 0.1 * docIds.length);
    return {
      ...lead,
      person_id: actor,
      // A document naming who acted is independent of the free-data signal: combine as a noisy-OR.
      suspicion_score: Math.round((1 - (1 - lead.suspicion_score) * (1 - weight)) * 1000) / 1000,
      status: lead.status === "open" ? "suspect" : lead.status,
      evidence_ids: [...new Set([...lead.evidence_ids, ...items.map((e) => e.evidence_id)])],
      neighbours,
      signals: [
        ...lead.signals,
        {
          detector_id: "document_attribution",
          pattern_id: lead.pattern_id,
          summary: `${lead.subject.label}: documents name ${actor} (${[...new Set(items.map((e) => e.field.split(".").pop()))].join(", ")})`,
          tx_ids: [...new Set(items.flatMap((e) => (e.tx_id ? [e.tx_id] : (txOfDoc.get(e.document_id!) ?? []))))].slice(
            0,
            5,
          ),
          zip_paths: [],
          weight,
          base_rate: 0,
        },
      ],
    };
  }
}
