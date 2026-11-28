/** Master data and ledger facts the comparator needs, read from chDB (free data only). */
import type { Db } from "../db.ts";
import type { Directory, EntryOwner, InvoicePayment } from "./build.ts";
import type { DocFacts } from "./types.ts";

export async function loadDirectory(db: Db): Promise<Directory> {
  const persons = (await db.hasTable("persons"))
    ? await db.rows<{ person_id: string; name: string; title: string }>("SELECT person_id, name, title FROM persons")
    : [];
  const suppliers = (await db.hasTable("suppliers"))
    ? await db.rows<{ supplier_id: string; name: string }>("SELECT supplier_id, name FROM suppliers")
    : [];
  return { persons, suppliers };
}

/**
 * For every invoice number read from an invoice: the AP entry (Document number = INV-…) and the first cash
 * disbursement after it whose memo names the same invoice ("AP pymt - <supplier> inv INV-123" or "… inv 123").
 */
export async function loadPayments(db: Db, bundle: DocFacts[]): Promise<Map<string, InvoicePayment>> {
  const out = new Map<string, InvoicePayment>();
  if (!(await db.hasTable("ledger"))) return out;
  for (const d of bundle) {
    const inv = d.facts.find((f) => f.field === "invoice.number")?.value;
    if (!inv || out.has(inv)) continue;
    const [ap] = await db.rows<{ tx_id: string; booked_on: string; party: string }>(
      `SELECT tx_id, toString(min(posting_date)) AS booked_on, any(extract(memo, '^(.*) inv ')) AS party
       FROM ledger WHERE source = 'Accounts Payable' AND document_number = {inv:String}
       GROUP BY tx_id ORDER BY booked_on LIMIT 1`,
      { inv },
    );
    if (!ap) continue;
    const [pay] = await db.rows<{ tx_id: string; paid_on: string; days: string }>(
      `SELECT tx_id, toString(min(posting_date)) AS paid_on,
         dateDiff('day', toDate({d:String}), min(posting_date)) AS days
       FROM ledger
       WHERE source = 'Cash Disbursements' AND extract(memo, ' inv (\\\\S+)$') IN ({inv:String}, {num:String})
         AND ({party:String} = '' OR position(memo, {party:String}) > 0) AND posting_date >= toDate({d:String})
       GROUP BY tx_id ORDER BY paid_on LIMIT 1`,
      { inv, num: inv.replace(/^INV-/, ""), party: ap.party, d: ap.booked_on },
    );
    out.set(inv, {
      invoice_no: inv,
      invoice_tx: ap.tx_id,
      invoice_date: ap.booked_on,
      payment_tx: pay?.tx_id ?? null,
      payment_date: pay?.paid_on ?? null,
      days: pay ? Number(pay.days) : null,
    });
  }
  return out;
}

/** Owners of the ledger entries named as "first payment" on payee setup records (payroll / expense memos). */
export async function loadEntryOwners(db: Db, bundle: DocFacts[]): Promise<Map<string, EntryOwner>> {
  const out = new Map<string, EntryOwner>();
  const entries = [
    ...new Set(bundle.flatMap((d) => d.facts.filter((f) => f.field.endsWith(".first_payment")).map((f) => f.value))),
  ];
  if (!entries.length || !(await db.hasTable("ledger")) || !(await db.hasTable("persons"))) return out;
  const rows = await db.rows<EntryOwner>(
    `SELECT l.tx_id AS tx_id, p.person_id AS person_id, l.emp AS employee_no, l.source AS source
     FROM (SELECT tx_id, any(source) AS source, any(extract(memo, 'employee ([0-9]+)')) AS emp
           FROM ledger WHERE tx_id IN {entries:Array(String)} GROUP BY tx_id) AS l
     JOIN persons AS p ON p.employee_no = l.emp WHERE l.emp != ''`,
    { entries },
  );
  for (const r of rows) out.set(r.tx_id, r);
  return out;
}
