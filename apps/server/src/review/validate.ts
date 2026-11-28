import { SubmissionPayload, type AccusationDraft, type ExpenseReview } from "@audit-clue/contracts";
import type { Db } from "../db.ts";
import type { PbcClient, PbcResponse } from "../pbc/client.ts";

type DirectoryPerson = { person_id: string; employee_no: string; name: string };
export function validatePayload(
  draft: AccusationDraft,
  input: unknown,
  person: DirectoryPerson | undefined,
  ledgerIds: Set<string>,
  grants: PbcResponse[],
  requiredDocuments: string[] = [],
) {
  const result = SubmissionPayload.safeParse(input);
  if (!result.success)
    return { valid: false, issues: result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`), payload: null };
  const p = result.data;
  const issues: string[] = [];
  if (
    !person ||
    person.person_id !== draft.person_id ||
    p.name !== person.name ||
    ![person.person_id, person.employee_no].includes(p.employee_id)
  )
    issues.push("The name and employee ID must identify the draft's person in the staff directory.");
  if (
    new Set(p.transaction_ids).size !== p.transaction_ids.length ||
    p.transaction_ids.some((id) => !ledgerIds.has(id) || !draft.transaction_ids.includes(id))
  ) {
    issues.push("Each Entry number must be a distinct ledger entry cited by this draft.");
  }
  // An overlapping grant establishes receipt. The reviewer confirms the document's
  // relevance from the original because batches do not attribute each file to an entry.
  const scopedDocuments = new Set(
    grants
      .filter((g) => g._requested_ids?.some((id) => p.transaction_ids.includes(id)))
      .flatMap((g) => (g.documents ?? []).map((d) => d.document_id)),
  );
  if (
    new Set(p.document_ids).size !== p.document_ids.length ||
    p.document_ids.some((id) => !scopedDocuments.has(id) || !draft.document_ids.includes(id))
  )
    issues.push(
      "Choose distinct documents from this draft received in a request covering at least one selected entry.",
    );
  if (requiredDocuments.some((id) => !p.document_ids.includes(id)))
    issues.push("Include both originals supporting the expense comparison.");
  return { valid: !issues.length, issues, payload: issues.length ? null : p };
}

export async function validateDraft(
  db: Db,
  pbc: PbcClient,
  draft: AccusationDraft,
  input: unknown,
  expense?: ExpenseReview,
) {
  const [person] = await db.rows<DirectoryPerson>(
    "SELECT person_id, employee_no, name FROM persons WHERE person_id = {id:String}",
    { id: expense?.claimant.person_id ?? draft.person_id },
  );
  const entries = await db.rows<{ tx_id: string }>(
    "SELECT DISTINCT tx_id FROM ledger WHERE tx_id IN {ids:Array(String)}" +
      (expense ? " AND document_number = {claim:String}" : ""),
    expense ? { ids: [expense.tx_id], claim: expense.claim_number } : { ids: draft.transaction_ids },
  );
  return validatePayload(
    draft,
    input,
    person,
    new Set(entries.map((e) => e.tx_id)),
    pbc.cachedResponses(),
    expense ? [expense.claim_doc_id, expense.receipt_doc_id] : [],
  );
}
