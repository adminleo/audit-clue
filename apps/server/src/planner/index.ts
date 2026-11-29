/**
 * Deterministic request planner.
 *
 * Each entry costs one unit, even when the same records can resolve several open leads.
 * Orders unrequested candidates by:
 *   1. Lead probe round (first probe of every open lead before any second probe)
 *   2. Detector-family round-robin (least-probed detector family first)
 *   3. Aggregated multi-lead expected value (sum of suspicion_score * expected_value across unsettled leads)
 *   4. Scheme-first actor-naming flag, then lexicographic tx_id tie-break
 *
 * Settled targets (already proven people/schemes, or leads whose probed bundle returned parsed refuting
 * evidence with no supporting facts) are skipped unless another unsettled lead also needs the entry.
 * Empty (`unavailable[]`) responses carry no answer and never settle a target.
 */
import type { EvidenceItem, Lead, PlannerNext } from "@audit-clue/contracts";

export type CachedBundle = {
  documents?: { document_id: string }[];
  _requested_ids?: string[];
};

export type PlannerOptions = {
  /** Person IDs or lead IDs already settled (proven or cleared) that should not spend further units. */
  settledTargets?: ReadonlySet<string>;
  /** Optional ledger exposure (entry debit sum) per tx_id to prioritize more material/serious schemes first. */
  entryAmounts?: ReadonlyMap<string, number>;
};

/** Stable target identifier for a lead: the suspect person ID, or the lead ID for unattributed scheme leads. */
export const targetOf = (lead: Lead): string => lead.person_id || lead.lead_id;

/** Detector family for round-robin diversity across distinct fraud patterns. */
export const familyOf = (lead: Lead): string => lead.signals[0]?.detector_id ?? lead.pattern_id;

/**
 * Derives deterministically settled targets from stored evidence and cached PBC bundles:
 *  - Proven person: >= 2 distinct supporting PBC documents and 0 refuting PBC items.
 *  - Settled scheme-first lead: one of its requested entries is cited by a proven person's supporting docs.
 *  - Cleared probe: a requested entry's cached bundle returned parsed documents yielding refuting facts and
 *    0 supporting facts for the target (and the target has no partial supporting facts). Empty (`unavailable[]`)
 *    responses with 0 documents return no answer and never mark a target settled.
 */
export function settledTargetsFromStore(
  leads: Lead[],
  evidence: EvidenceItem[],
  cachedResponses: CachedBundle[],
): Set<string> {
  const settled = new Set<string>();
  const pbcEvidence = evidence.filter((e) => e.source === "pbc");
  const parsedDocIds = new Set(pbcEvidence.flatMap((e) => (e.document_id ? [e.document_id] : [])));

  // Per-person supporting docs and refuting counts from received PBC evidence.
  const supportDocsByPerson = new Map<string, Set<string>>();
  const refutesByPerson = new Map<string, number>();
  for (const e of pbcEvidence) {
    if (!e.person_id) continue;
    if (e.stance === "supports" && e.document_id) {
      const docs = supportDocsByPerson.get(e.person_id) ?? new Set<string>();
      docs.add(e.document_id);
      supportDocsByPerson.set(e.person_id, docs);
    } else if (e.stance === "refutes") {
      refutesByPerson.set(e.person_id, (refutesByPerson.get(e.person_id) ?? 0) + 1);
    }
  }

  const provenPeople = new Set<string>();
  for (const [personId, docs] of supportDocsByPerson) {
    if (docs.size >= 2 && (refutesByPerson.get(personId) ?? 0) === 0) {
      provenPeople.add(personId);
      settled.add(personId);
    }
  }

  // Map cached bundles by requested tx_id and track which tx_ids already produced a proven person's doc.
  const bundleByTx = new Map<string, CachedBundle>();
  const txOfDoc = new Map<string, Set<string>>();
  for (const res of cachedResponses) {
    const txs = res._requested_ids ?? [];
    for (const tx of txs) bundleByTx.set(tx, res);
    for (const d of res.documents ?? []) {
      const set = txOfDoc.get(d.document_id) ?? new Set<string>();
      for (const tx of txs) set.add(tx);
      txOfDoc.set(d.document_id, set);
    }
  }

  const provenTx = new Set<string>();
  for (const personId of provenPeople) {
    for (const docId of supportDocsByPerson.get(personId) ?? []) {
      for (const tx of txOfDoc.get(docId) ?? []) provenTx.add(tx);
    }
  }

  for (const lead of leads) {
    const target = targetOf(lead);
    if (settled.has(target) || settled.has(lead.lead_id)) continue;
    const candidateTxs = lead.candidate_tx.map((c) => c.tx_id);

    // Scheme-first lead settled once a requested candidate entry proves someone.
    if (!lead.person_id && candidateTxs.some((tx) => provenTx.has(tx))) {
      settled.add(target);
      continue;
    }

    // Do not stop a person who already has partial ("strong") supporting evidence that needs corroboration.
    if (lead.person_id && (supportDocsByPerson.get(lead.person_id)?.size ?? 0) > 0) continue;

    // Two-leg / pair schemes (P12 round-tripping, duplicate/split expense claims, external parent_line_splits) require >= 2 parsed bundles
    // before a clean single-entry bundle can settle the lead.
    const requiresPair =
      lead.pattern_id === "P12" ||
      lead.signals.some(
        (s) =>
          s.detector_id === "duplicate_expense_claim" ||
          s.detector_id === "split_expense_claim" ||
          s.detector_id === "parent_line_splits",
      );
    let parsedBundles = 0;
    let refutedBundles = 0;
    let supportedBundles = 0;
    for (const tx of candidateTxs) {
      const bundle = bundleByTx.get(tx);
      if (!bundle) continue;
      const docIds = (bundle.documents ?? []).map((d) => d.document_id);
      // 0 documents (unavailable[]) is no answer — never mark the target settled; probe the next candidate.
      if (docIds.length === 0) continue;
      const docSet = new Set(docIds);
      const bundleParsed = docIds.some((id) => parsedDocIds.has(id));
      if (!bundleParsed) continue;
      parsedBundles += 1;
      const bundleItems = pbcEvidence.filter((e) => e.document_id && docSet.has(e.document_id));
      const supports = bundleItems.filter(
        (e) => e.stance === "supports" && (!lead.person_id || e.person_id === lead.person_id),
      ).length;
      const refutes = bundleItems.filter(
        (e) => e.stance === "refutes" && (!lead.person_id || e.person_id === lead.person_id),
      ).length;
      if (supports > 0) supportedBundles += 1;
      else if (refutes > 0) refutedBundles += 1;
    }
    const minParsedToSettle = requiresPair ? 2 : 1;
    if (supportedBundles === 0 && refutedBundles > 0 && parsedBundles >= minParsedToSettle) {
      // Settle only this specific refuted lead (never the entire person_id, so other distinct leads still probe).
      settled.add(lead.lead_id);
    }
  }

  return settled;
}

/** Full deterministic ranking of unrequested candidate entries across open/suspect unsettled leads. */
export function rankRequests(
  leads: Lead[],
  alreadyRequested: (txId: string) => boolean,
  options: PlannerOptions = {},
): PlannerNext[] {
  const settled = options.settledTargets;
  const active = leads.filter(
    (lead) =>
      (lead.status === "open" || lead.status === "suspect") &&
      !(settled && (settled.has(targetOf(lead)) || settled.has(lead.lead_id))),
  );

  // Count how many candidate entries have already been requested per lead and per detector family.
  const leadProbes = new Map<string, number>();
  const familyProbes = new Map<string, Set<string>>();
  for (const lead of leads) {
    const fam = familyOf(lead);
    let count = 0;
    for (const c of lead.candidate_tx) {
      if (!alreadyRequested(c.tx_id)) continue;
      count += 1;
      const set = familyProbes.get(fam) ?? new Set<string>();
      set.add(c.tx_id);
      familyProbes.set(fam, set);
    }
    leadProbes.set(lead.lead_id, count);
  }

  type Match = {
    lead: Lead;
    candidate: Lead["candidate_tx"][number];
    score: number;
    leadRound: number;
    familyRound: number;
  };
  const entries = new Map<string, Match[]>();

  for (const lead of active) {
    const leadRound = leadProbes.get(lead.lead_id) ?? 0;
    const familyRound = familyProbes.get(familyOf(lead))?.size ?? 0;
    for (const candidate of lead.candidate_tx) {
      if (alreadyRequested(candidate.tx_id)) continue;
      const matches = entries.get(candidate.tx_id) ?? [];
      if (matches.some((m) => m.lead.lead_id === lead.lead_id)) continue;
      matches.push({
        lead,
        candidate,
        score: lead.suspicion_score * candidate.expected_value,
        leadRound,
        familyRound,
      });
      entries.set(candidate.tx_id, matches);
    }
  }

  const amounts = options.entryAmounts;
  const ranked = Array.from(entries, ([txId, matches]) => {
    const sorted = matches.sort((a, b) => b.score - a.score || a.lead.lead_id.localeCompare(b.lead.lead_id));
    const exposure = amounts ? Math.max(0, amounts.get(txId) ?? 0) : 0;
    const materialityBoost = exposure > 0 ? 1 + 0.35 * Math.log10(1 + exposure / 1000) : 1;
    return {
      txId,
      matches: sorted,
      minLeadRound: Math.min(...sorted.map((m) => m.leadRound)),
      minFamilyRound: Math.min(...sorted.map((m) => m.familyRound)),
      namesActor: sorted.some((m) => m.candidate.names_actor),
      exposure,
      value: sorted.reduce((sum, m) => sum + m.score, 0) * materialityBoost,
    };
  }).sort(
    (a, b) =>
      a.minLeadRound - b.minLeadRound ||
      a.minFamilyRound - b.minFamilyRound ||
      b.value - a.value ||
      b.exposure - a.exposure ||
      Number(b.namesActor) - Number(a.namesActor) ||
      a.txId.localeCompare(b.txId),
  );

  return ranked.map((item) => {
    const [primary] = item.matches;
    const reasons = [...new Set(item.matches.map((m) => m.candidate.reason))];
    return {
      tx_ids: [item.txId],
      lead_id: primary!.lead.lead_id,
      reason: item.matches.length > 1 ? `Checks ${item.matches.length} open leads. ${reasons.join(" ")}` : reasons[0]!,
      expected_value: primary!.candidate.expected_value,
      units: 1,
    };
  });
}

export function nextRequest(
  leads: Lead[],
  alreadyRequested: (txId: string) => boolean,
  options: PlannerOptions = {},
): PlannerNext | null {
  return rankRequests(leads, alreadyRequested, options)[0] ?? null;
}
