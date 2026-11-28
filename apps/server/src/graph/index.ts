/** People ↔ entries from the free data: preparer, approver, employee no in memo, sales rep. */
import type { Graph, GraphEdge, GraphNode, LedgerEntry, Person } from "@audit-clue/contracts";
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

  const graph = await egoGraph(db, person);
  return { person, entries: touched, graph };
}

const PARTY = `multiIf(
  source = 'Accounts Payable', extract(memo, '^(?:Correction of keying error - |Void duplicate entry - )?(.*) inv '),
  source = 'Cash Disbursements', extract(memo, 'AP pymt - (.*) inv '),
  source = 'Sales', extract(memo, '^(.*) inv '),
  source = 'Cash Receipts', extract(memo, 'Deposit - (.*)$'), '')`;
const PERSON_LABEL = /\((p-\d+)\)/;
const MAX_PARTIES = 8;

/**
 * The evidence graph around one person, aggregated so it stays readable: org links, the suppliers and customers
 * they keyed or approved, who approved their expense claims, sales booked under them, delegations and declared
 * interests. Every edge carries its source (sample entries or a records-zip path).
 */
export async function egoGraph(db: Db, person: Person): Promise<Graph> {
  const pid = person.person_id;
  const emp = person.employee_no ?? "";
  const nodes = new Map<string, GraphNode>();
  const edges: GraphEdge[] = [];
  const people = new Map(
    (
      await db.rows<{ person_id: string; name: string; title: string; manager: string }>(
        "SELECT person_id, name, title, manager FROM persons",
      )
    ).map((p) => [p.person_id, p]),
  );
  const addPerson = (id: string, focus = false) => {
    const p = people.get(id);
    if (p && !nodes.has(id))
      nodes.set(id, { id, type: "person", label: p.name, title: p.title, ...(focus ? { focus } : {}) });
    return Boolean(p);
  };
  const edge = (e: Omit<GraphEdge, "evidence_id" | "tx_id"> & Partial<GraphEdge>) =>
    edges.push({ evidence_id: null, tx_id: e.tx_ids?.[0] ?? null, ...e });

  addPerson(pid, true);
  const manager = people.get(pid)?.manager;
  if (manager && addPerson(manager))
    edge({ source: pid, target: manager, relation: "reports to", zip_path: "company/staff-directory.csv" });
  for (const p of [...people.values()].filter((p) => p.manager === pid).slice(0, 6)) {
    addPerson(p.person_id);
    edge({ source: p.person_id, target: pid, relation: "reports to", zip_path: "company/staff-directory.csv" });
  }

  for (const r of await db.rows<{ party: string; source: string; rel: string; n: string; amt: number; txs: string[] }>(
    `SELECT ${PARTY} AS party, source, if(preparer_id = {pid:String}, 'keyed', 'approved') AS rel, uniqExact(tx_id) AS n,
       round(sum(toFloat64(ifNull(debit, 0)))) AS amt, arraySlice(groupUniqArray(tx_id), 1, 5) AS txs
     FROM ledger WHERE preparer_id = {pid:String} OR approver_id = {pid:String}
     GROUP BY party, source, rel HAVING party != '' ORDER BY amt DESC LIMIT {max:UInt32}`,
    { pid, max: MAX_PARTIES },
  )) {
    const type = r.source === "Sales" || r.source === "Cash Receipts" ? "customer" : "supplier";
    const id = `${type}:${r.party}`;
    nodes.set(id, nodes.get(id) ?? { id, type, label: r.party });
    edge({
      source: pid,
      target: id,
      relation: `${r.rel} ${r.n} ${r.source.toLowerCase()}`,
      count: Number(r.n),
      amount: r.amt,
      tx_ids: r.txs,
    });
  }

  if (emp) {
    for (const r of await db.rows<{ a: string; n: string; amt: number; txs: string[] }>(
      `SELECT approver_id AS a, uniqExact(document_number) AS n, round(sumIf(toFloat64(debit), debit > 0)) AS amt,
         arraySlice(groupUniqArray(tx_id), 1, 5) AS txs
       FROM ledger WHERE source = 'Expense Claims' AND extract(memo, 'employee ([0-9]+)') = {emp:String} AND approver_id IS NOT NULL
       GROUP BY a`,
      { emp },
    )) {
      if (addPerson(r.a))
        edge({
          source: r.a,
          target: pid,
          relation: `approved ${r.n} expense claims of`,
          count: Number(r.n),
          amount: r.amt,
          tx_ids: r.txs,
        });
    }
    for (const r of await db.rows<{ party: string; n: string; amt: number; txs: string[] }>(
      `SELECT ${PARTY} AS party, uniqExact(tx_id) AS n, round(sum(toFloat64(ifNull(credit, 0)))) AS amt,
         arraySlice(groupUniqArray(tx_id), 1, 5) AS txs
       FROM ledger WHERE source = 'Sales' AND extract(memo, 'SR ([0-9]+)') = {emp:String} AND account LIKE '%REVENUE%'
       GROUP BY party ORDER BY amt DESC LIMIT 5`,
      { emp },
    )) {
      const id = `customer:${r.party}`;
      nodes.set(id, nodes.get(id) ?? { id, type: "customer", label: r.party });
      edge({ source: pid, target: id, relation: `sold ${r.n}`, count: Number(r.n), amount: r.amt, tx_ids: r.txs });
    }
  }

  if (await db.hasTable("delegations")) {
    for (const d of await db.rows<{ from: string; to: string; valid_from: string; valid_to: string; scope: string }>(
      "SELECT `from`, `to`, valid_from, valid_to, scope FROM delegations",
    )) {
      const a = d.from.match(PERSON_LABEL)?.[1];
      const b = d.to.match(PERSON_LABEL)?.[1];
      if (!a || !b || (a !== pid && b !== pid) || !addPerson(a) || !addPerson(b)) continue;
      edge({
        source: a,
        target: b,
        relation: `delegated ${d.scope}`,
        zip_path: "delegations/all.csv",
        detail: `${d.valid_from} → ${d.valid_to}`,
      });
    }
  }
  if (await db.hasTable("disclosures")) {
    for (const d of await db.rows<{
      employee: string;
      supplier: string;
      supplier_id: string;
      nature: string;
      filed_on: string;
    }>("SELECT employee, supplier, supplier_id, nature, filed_on FROM disclosures")) {
      if (d.employee.match(PERSON_LABEL)?.[1] !== pid || d.supplier === "-") continue;
      const id = `supplier:${d.supplier}`;
      nodes.set(id, nodes.get(id) ?? { id, type: "supplier", label: d.supplier });
      edge({
        source: pid,
        target: id,
        relation: "declared interest",
        zip_path: "disclosures/all.csv",
        detail: `${d.nature} (filed ${d.filed_on})`,
        stance: "refutes",
      });
    }
  }
  return { nodes: [...nodes.values()], edges };
}
