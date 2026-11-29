/**
 * Server side of the proof check: reads the draft's cited documents from the PBC cache, builds evidence with the
 * reader's invariants and runs `checkProof`. Every check and every human override lands in the audit trail.
 * Spends no units: only documents already received are read.
 */
import { SubmissionPayload, type ProofOverride, type ProofVerdict } from "@audit-clue/contracts";
import { appendTrail, readTrail, trailPath } from "../audit/trail.ts";
import type { Config } from "../config.ts";
import type { Db } from "../db.ts";
import { buildEvidence, readBundle, receivedRefs } from "../evidence/index.ts";
import { loadDirectory, loadEntryOwners, loadPayments } from "../evidence/master.ts";
import { checkProof } from "../evidence/proof.ts";
import type { PbcClient } from "../pbc/client.ts";

async function delegationWindows(db: Db) {
  const out = new Map<string, [string, string][]>();
  if (!(await db.hasTable("delegations"))) return out;
  for (const d of await db.rows<{ to: string; valid_from: string; valid_to: string }>(
    "SELECT `to`, valid_from, valid_to FROM delegations",
  )) {
    const p = d.to.match(/\((p-\d+)\)/)?.[1];
    if (p) out.set(p, [...(out.get(p) ?? []), [d.valid_from, d.valid_to]]);
  }
  return out;
}

export async function proveDraft(
  cfg: Config,
  db: Db,
  pbc: PbcClient,
  draft: { draft_id: string; person_id: string },
  input: unknown,
): Promise<ProofVerdict> {
  const payload = SubmissionPayload.parse(input);
  const verdict = await computeProof(cfg, db, pbc, draft, payload);
  appendTrail(trailPath(cfg.logDir), "proof_check", {
    draft_id: draft.draft_id,
    person_id: draft.person_id,
    verdict: verdict.verdict,
    transaction_ids: payload.transaction_ids,
    document_ids: payload.document_ids,
    failed: verdict.checks.filter((c) => !c.ok).map((c) => c.id),
  });
  return verdict;
}

/** The reader's evidence over these received documents (read only from the folder the PBC client wrote them to). */
export async function evidenceFor(cfg: Config, db: Db, pbc: PbcClient, documentIds: readonly string[]) {
  const received = await receivedRefs(pbc);
  const cited = received.filter((r) => r.document_id && documentIds.includes(r.document_id));
  const { docs } = await readBundle(cited, { doclingUrl: Bun.env.DOCLING_URL || null, roots: [pbc.docDir] });
  const built = buildEvidence(docs, {
    dataset: cfg.dataset,
    directory: await loadDirectory(db),
    payments: await loadPayments(db, docs),
    entryOwners: await loadEntryOwners(db, docs),
  });
  return { received, docs, built };
}

/** The proof check alone, written nowhere: for reading the verdict back (the case narrative), not for recording it. */
export async function computeProof(
  cfg: Config,
  db: Db,
  pbc: PbcClient,
  draft: { person_id: string },
  input: unknown,
): Promise<ProofVerdict> {
  const payload = SubmissionPayload.parse(input);
  const { received, docs, built } = await evidenceFor(cfg, db, pbc, payload.document_ids);
  const dates = await db.rows<{ tx_id: string; d: string }>(
    "SELECT tx_id, toString(min(posting_date)) AS d FROM ledger WHERE tx_id IN {t:Array(String)} GROUP BY tx_id",
    { t: payload.transaction_ids },
  );
  return checkProof({ person_id: draft.person_id, ...payload }, built, {
    received: new Set(received.flatMap((r) => (r.document_id ? [r.document_id] : []))),
    docText: new Map(docs.map((d) => [d.ref.document_id!, d.text])),
    entryDate: new Map(dates.map((r) => [r.tx_id, r.d])),
    delegations: await delegationWindows(db),
  });
}

export type LatestVerdict = { draft_id: string; person_id: string; verdict: ProofVerdict["verdict"]; at: string };

/** The last proof check per draft, read back from the audit trail (each check is logged there by `proveDraft`). */
export function latestVerdicts(cfg: Config): Map<string, LatestVerdict> {
  const out = new Map<string, LatestVerdict>();
  for (const r of readTrail(trailPath(cfg.logDir))) {
    if (r.kind !== "proof_check") continue;
    const p = r.payload as { draft_id?: string; person_id?: string; verdict?: ProofVerdict["verdict"] };
    if (p.draft_id && p.person_id && p.verdict)
      out.set(p.draft_id, { draft_id: p.draft_id, person_id: p.person_id, verdict: p.verdict, at: r.ts });
  }
  return out;
}

/** Records who released a draft below "proven" and why. Returns the trail record's hash. */
export function recordOverride(cfg: Config, draftId: string, user: string, override: ProofOverride): string {
  return appendTrail(trailPath(cfg.logDir), "proof_override", { draft_id: draftId, user, ...override }).hash;
}
