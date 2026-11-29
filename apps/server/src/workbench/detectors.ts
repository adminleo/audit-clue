/**
 * Every detector's findings as red flags. Detectors (`apps/server/src/detectors`, whoever wrote them) write their
 * leads to state/{dataset}/leads.json; each detector becomes one red flag here, each lead's entries its hits, the
 * lead's person the actor. Detectors the workbench already runs as its own test are left out, so nothing shows
 * twice. A new detector shows up on the next detector run (`bun run detect`) without touching the workbench.
 */
import type { Lead } from "@audit-clue/contracts";
import type { Facts } from "./facts.ts";
import type { Hit, TestRun } from "./tests.ts";

/** Detector ids the workbench covers with its own test (same rule, same people). */
const COVERED: Record<string, string> = {
  expense_near_limit: "expense_near_limit",
  self_approval: "self_approval",
  approval_over_limit: "over_limit",
  // The journal-payee test weighs each payee against what is usual for its preparer; the raw wire list does not.
  manual_wires: "payee_not_in_master",
};

/** Plain names for known detectors; any other id is turned into words ("ghost_employee" → "Ghost employee"). */
const TITLES: Record<string, string> = {
  year_end_credit: "Sales reversed right after the year-end close",
  duplicate_net_payment: "The same invoice paid twice",
  duplicate_invoice: "The same supplier billed the same amount twice",
  duplicate_ap_altered: "Paid duplicate supplier invoices under altered invoice numbers",
  ghost_employee: "Someone on payroll who never worked here",
  ghost_payroll: "Mid-year hourly hires with flat pay and no expenses (ghost payroll)",
  manual_wires: "Manual journal wire payments to undisclosed payees",
  forged_approval: "Approvals recorded in someone else's name",
  three_way_match_bypass: "Goods paid without order, delivery and invoice matching",
  goods_3way_bypass_fast_pay: "Goods invoices bypassing three-way match with fast payment",
  revenue_cutoff: "Sales booked before the goods shipped",
  revenue_cutoff_cn: "Sales invoiced before fiscal year-end but shipped after",
  price_drift: "Supplier unit prices drifting above standard cost",
  split_po: "Split supplier invoices clustered just below approval limit",
  capitalized_opex: "Operating spend or year-end journals capitalized to assets",
  stock_count_outliers: "Stock-count and asset-disposal write-off outliers far above peers",
  parent_line_splits: "Non-reversal journal entries split across parent lines",
  expense_near_limit: "Expense claims clustered just below the second-approval limit",
  payroll_peer_outlier: "Pay far above title peers or mid-year hire with no other footprint",
  year_end_reclass: "Year-end journals moving operating expenses into assets or prepaids",
  shell_service_supplier: "Service supplier paid round amounts fast below authority limit",
  roundtrip_sales_funding: "Recurring cash outflows matched days later by customer receipts",
  duplicate_expense_claim: "Same non-round expense claim submitted more than once",
  post_termination_payroll: "Payroll continuing after final pay with no further activity",
  year_end_reserve_release: "Material period-end reserve or accrual releases into operating expenses",
  split_expense_claim: "Consecutive-day expense claims split below the second-approval limit",
  supplier_velocity_shift: "Established supplier suddenly switched to urgent fast payment",
  offcycle_payroll: "Repeated off-cycle payroll runs outside company bonus months",
  invoice_overpayment: "Supplier invoices paid multiple times above the billed amount",
  deferred_revenue_release: "Material year-end manual releases from deferred or unearned revenue",
  peer_anomaly: "Peer-conditioned statistical outliers (Isolation Forest + Mahalanobis)",
  graph_pmi: "High-risk preparer–approver pairs far above routine workflow (PMI)",
  policy_sql: "Policy-to-SQL rule exceptions",
};
const words = (id: string) => {
  const s = id
    .replace(/^v\d+[_-]/, "")
    .replace(/[_-]+/g, " ")
    .trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
};
export const detectorTitle = (id: string) => TITLES[id] ?? words(id);

const TX_SQL = (ids: string[]) =>
  `SELECT tx_id AS tx, toString(min(posting_date)) AS day, toUInt32(count()) AS lines,
     sum(toFloat64(ifNull(debit, 0))) AS amt, any(memo) AS memo
   FROM ledger WHERE tx_id IN (${ids.map((t) => `'${t.replace(/'/g, "")}'`).join(",")}) GROUP BY tx_id`;

export async function detectorRuns(f: Facts, leads: Lead[]): Promise<TestRun[]> {
  const byDetector = new Map<string, { lead: Lead; summary: string; tx_ids: string[] }[]>();
  for (const lead of leads)
    for (const s of lead.signals) {
      if (COVERED[s.detector_id]) continue;
      const list = byDetector.get(s.detector_id);
      const item = { lead, summary: s.summary, tx_ids: s.tx_ids };
      if (list) list.push(item);
      else byDetector.set(s.detector_id, [item]);
    }
  const allTx = [...new Set([...byDetector.values()].flat().flatMap((x) => x.tx_ids))];
  const tx = new Map(
    allTx.length
      ? (await f.db.rows<{ tx: string; day: string; lines: number; amt: number; memo: string }>(TX_SQL(allTx))).map(
          (r) => [r.tx, r],
        )
      : [],
  );
  return [...byDetector.entries()].map(([id, found]) => {
    const hits: Hit[] = found.flatMap(({ lead, summary, tx_ids }) =>
      (tx_ids.length ? tx_ids : [lead.lead_id]).map((t) => {
        const r = tx.get(t);
        return {
          key: `${lead.lead_id}:${t}`,
          tx_ids: r ? [t] : [],
          lines: r?.lines ?? 0,
          day: r?.day ?? "",
          amount: r?.amt ?? 0,
          // A scheme-first lead has no suspect yet; whoever only keyed its entries is shown, never made a case.
          actors: lead.person_id ? [lead.person_id] : [],
          keyed: lead.neighbours.filter((n) => n.relation === "processor").map((n) => n.person_id),
          explained: lead.status === "cleared" ? "cleared by the detector" : null,
          detail: lead.subject ? `${lead.subject.label}: ${summary}` : summary,
          meta: { lead_id: lead.lead_id, detector: id },
        };
      }),
    );
    return {
      test_id: `det_${id}`,
      rule_id: `detector:${id}`,
      title: detectorTitle(id),
      population: f.ledgerLines,
      unit: "ledger lines",
      hits: hits.sort((a, b) => b.amount - a.amount),
      rule: `Detector “${id}” (apps/server/src/detectors). ${found[0]?.lead.hypothesis ?? ""}`.trim(),
      query: `state/${f.dataset}/leads.json · detector_id = '${id}' · ${found.length} finding${found.length === 1 ? "" : "s"}`,
    };
  });
}
