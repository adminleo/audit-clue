/** People ↔ entries from the free data: preparer, approver, employee no in memo, sales rep. */
import type { Graph, LedgerEntry, Person } from "@audit-clue/contracts";
import type { Db } from "../db.ts";

const MEMO_EMPLOYEE = /\bemployee (\d+)/;
const MEMO_SALES_REP = /\bSR (\d+)/;
const PERSON_ENTRY_LIMIT = 200;

type EntryRow = {
  tx_id: string;
  posting_date: string;
  source: string;
  document_number: string;
  memo: string;
  preparer_id: string | null;
  approver_id: string | null;
  lines: [number, string, string | null, string | null][];
};

/** Ledger entries with their lines and linked people. `documentIds` maps tx_id → cached document IDs. */
export async function entries(
  db: Db,
  txIds: string[],
  documentIds: (txId: string) => string[],
): Promise<LedgerEntry[]> {
  if (!txIds.length) return [];
  const rows = await db.rows<EntryRow>(
    `SELECT tx_id, toString(any(posting_date)) AS posting_date, any(source) AS source,
       any(document_number) AS document_number, any(memo) AS memo,
       any(preparer_id) AS preparer_id, any(approver_id) AS approver_id,
       groupArray((line, account, toString(debit), toString(credit))) AS lines
     FROM ledger WHERE tx_id IN {ids:Array(String)}
     GROUP BY tx_id ORDER BY posting_date, tx_id`,
    { ids: txIds },
  );
  const employeeNos = rows.flatMap((r) => [MEMO_EMPLOYEE, MEMO_SALES_REP].flatMap((re) => r.memo.match(re)?.[1] ?? []));
  const byEmployeeNo = new Map(
    (
      await db.rows<{ employee_no: string; person_id: string }>(
        "SELECT employee_no, person_id FROM persons WHERE employee_no IN {nos:Array(String)}",
        { nos: employeeNos },
      )
    ).map((p) => [p.employee_no, p.person_id]),
  );

  return rows.map((r) => {
    const persons: LedgerEntry["persons"] = [];
    if (r.preparer_id) persons.push({ person_id: r.preparer_id, relation: "preparer" });
    if (r.approver_id) persons.push({ person_id: r.approver_id, relation: "approver" });
    for (const [re, relation] of [
      [MEMO_EMPLOYEE, "memo_employee"],
      [MEMO_SALES_REP, "sales_rep"],
    ] as const) {
      const personId = byEmployeeNo.get(r.memo.match(re)?.[1] ?? "");
      if (personId) persons.push({ person_id: personId, relation });
    }
    return {
      tx_id: r.tx_id,
      posting_date: r.posting_date,
      source: r.source,
      document_number: r.document_number,
      memo: r.memo,
      preparer_id: r.preparer_id,
      approver_id: r.approver_id,
      lines: r.lines
        .map(([line, account, debit, credit]) => ({ line, account, debit, credit }))
        .sort((a, b) => a.line - b.line),
      persons,
      document_ids: documentIds(r.tx_id),
    };
  });
}

type PersonRow = Omit<Person, "activity" | "manager_id"> & {
  manager: string;
  entries_prepared: string;
  entries_approved: string;
  entries_named_in_memo: string;
};

/** The person's master record, plus up to 200 entries they touched and the person ↔ entry graph. */
export async function personCase(
  db: Db,
  personId: string,
  documentIds: (txId: string) => string[],
): Promise<{ person: Person; entries: LedgerEntry[]; graph: Graph } | null> {
  const [row] = await db.rows<PersonRow>(
    `WITH p AS (SELECT * FROM persons WHERE person_id = {pid:String}),
       touched AS (
         SELECT tx_id,
           max(preparer_id = {pid:String}) AS prepared,
           max(approver_id = {pid:String}) AS approved,
           max(extract(memo, 'employee ([0-9]+)') = (SELECT employee_no FROM p)
               OR extract(memo, 'SR ([0-9]+)') = (SELECT employee_no FROM p)) AS in_memo
         FROM ledger GROUP BY tx_id)
     SELECT p.person_id AS person_id, p.employee_no AS employee_no, p.name AS name, p.title AS title,
       p.department AS department, p.site AS site, p.manager AS manager,
       (SELECT groupUniqArray(role) FROM access_rights WHERE title = p.title) AS roles,
       (SELECT any(approval_limit) FROM authority WHERE title = p.title) AS approval_limit,
       (SELECT countIf(prepared) FROM touched) AS entries_prepared,
       (SELECT countIf(approved) FROM touched) AS entries_approved,
       (SELECT countIf(in_memo) FROM touched) AS entries_named_in_memo
     FROM p`,
    { pid: personId },
  );
  if (!row) return null;
  const person: Person = {
    person_id: row.person_id,
    employee_no: row.employee_no,
    name: row.name,
    title: row.title,
    department: row.department,
    site: row.site,
    manager_id: row.manager || null,
    roles: row.roles,
    approval_limit: row.approval_limit || null,
    activity: {
      entries_prepared: Number(row.entries_prepared),
      entries_approved: Number(row.entries_approved),
      entries_named_in_memo: Number(row.entries_named_in_memo),
    },
  };

  const txIds = await db.rows<{ tx_id: string }>(
    `SELECT DISTINCT tx_id FROM ledger
     WHERE preparer_id = {pid:String} OR approver_id = {pid:String}
        OR ({emp:String} != '' AND (extract(memo, 'employee ([0-9]+)') = {emp:String}
                                 OR extract(memo, 'SR ([0-9]+)') = {emp:String}))
     ORDER BY tx_id LIMIT {limit:UInt32}`,
    { pid: personId, emp: person.employee_no ?? "", limit: PERSON_ENTRY_LIMIT },
  );
  const touched = await entries(
    db,
    txIds.map((t) => t.tx_id),
    documentIds,
  );

  const graph: Graph = { nodes: [{ id: personId, type: "person", label: person.name }], edges: [] };
  for (const e of touched) {
    graph.nodes.push({ id: e.tx_id, type: "entry", label: `${e.tx_id} ${e.source}` });
    for (const p of e.persons.filter((p) => p.person_id === personId)) {
      graph.edges.push({ source: personId, target: e.tx_id, relation: p.relation, evidence_id: null, tx_id: e.tx_id });
    }
  }
  return { person, entries: touched, graph };
}
