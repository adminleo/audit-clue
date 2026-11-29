/**
 * A prepared draft waits for its planned request (`needs`, ACCUSE.md). Once a response for that entry is in this
 * machine's cache, from this app or synced from a teammate through `audit_clue_requests`, the draft takes the
 * response's document IDs. A draft without a person (a subject case) takes the person the reader's evidence names
 * most often, with the staff directory's name and employee number. The proof check then runs on the cited documents.
 * Reads only what is already received: no request, no download, no units.
 */
import type { AccusationDraft, EvidenceItem } from "@audit-clue/contracts";
import type { Config } from "../config.ts";
import type { Db } from "../db.ts";
import type { PbcClient } from "../pbc/client.ts";
import { evidenceFor } from "./proof.ts";

/** The planned entries' received document IDs, or null while none of them has come back with documents. */
export function plannedDocuments(draft: AccusationDraft, pbc: Pick<PbcClient, "cached">): string[] | null {
  if (draft.document_ids.length || !draft.needs.length) return null;
  const ids = draft.needs.flatMap((n) => (pbc.cached(n.tx_id)?.documents ?? []).map((d) => d.document_id));
  const unique = [...new Set(ids)].slice(0, 20);
  return unique.length ? unique : null;
}

/** The person the documents name most often among supporting findings; ties go to the smaller person ID. */
export function namedPerson(evidence: EvidenceItem[]): string | null {
  const count = new Map<string, number>();
  for (const e of evidence)
    if (e.stance === "supports" && e.person_id && /^p-\d+$/.test(e.person_id))
      count.set(e.person_id, (count.get(e.person_id) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null;
}

export type Pickup = { draft: AccusationDraft; changed: boolean };

/**
 * The draft with its planned documents cited and, for a subject case, the person they name. `changed` is false when
 * nothing came back yet (or the draft already cites documents).
 */
export async function pickUpDocuments(cfg: Config, db: Db, pbc: PbcClient, draft: AccusationDraft): Promise<Pickup> {
  const documentIds = plannedDocuments(draft, pbc);
  if (!documentIds) return { draft, changed: false };
  let next: AccusationDraft = { ...draft, document_ids: documentIds };
  if (!draft.person_id) {
    const { built } = await evidenceFor(cfg, db, pbc, documentIds);
    const personId = namedPerson(built.evidence);
    if (personId) {
      const [staff] = await db.rows<{ name: string; employee_no: string }>(
        "SELECT name, employee_no FROM persons WHERE person_id = {p:String} LIMIT 1",
        { p: personId },
      );
      next = { ...next, person_id: personId, name: staff?.name ?? "", employee_id: staff?.employee_no ?? "" };
    }
  }
  return { draft: next, changed: true };
}
