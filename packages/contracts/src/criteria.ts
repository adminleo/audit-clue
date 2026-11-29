/**
 * Per-person criteria behind the red flags (eval/CRITERIA.md, "Per-person criteria"). Each red flag measures one
 * criterion, named by a short tag: the Analyst chips show the tag, and two red flags that measure the same thing (a
 * journal payment to an unlisted payee and a manual wire to one) count once. Specific fraud-pattern criteria
 * (`standalone: true`) are enough on their own to put a suspect on the Analyst page; broad control-exception checks
 * (`standalone: false`) stay secondary until paired with a second warning sign. Context criteria are shown but never
 * count toward "detected": a peer statistic or a pair pattern is computed from the other flags or from no rule.
 */
export type Criterion = { id: string; tag: string; counts: boolean; standalone: boolean };

const criterion = (id: string, tag: string, counts = true, standalone = counts): Criterion => ({
  id,
  tag,
  counts,
  standalone,
});

export const CRITERIA = {
  selfApproved: criterion("self-approved", "Self-approved", true, false),
  offListPayee: criterion("off-list-payee", "Off-list payee"),
  overLimit: criterion("over-limit", "Over own limit", true, false),
  claimsUnderLimit: criterion("claims-under-limit", "Claims under limit"),
  paySpike: criterion("pay-spike", "Pay spike"),
  ghostHire: criterion("ghost-hire", "Ghost hire"),
  paidTwice: criterion("paid-twice", "Paid twice"),
  matchBypassed: criterion("match-bypassed", "Match bypassed"),
  splitInvoices: criterion("split-invoices", "Split invoices"),
  revenueTiming: criterion("revenue-timing", "Revenue timing", true, false),
  stockWriteOff: criterion("stock-write-off", "Stock write-off"),
  capitalised: criterion("capitalised", "Capitalised cost"),
  priceDrift: criterion("price-drift", "Price drift"),
  offCyclePayment: criterion("off-cycle-payment", "Off-cycle payment", true, false),
  splitLines: criterion("split-lines", "Split lines"),
  forgedApproval: criterion("forged-approval", "Forged approval"),
  namedInDocuments: criterion("named-in-documents", "Named in documents"),
  peerOutlier: criterion("peer-outlier", "Peer outlier", false),
  riskyPairing: criterion("risky-pairing", "Risky pairing", false),
  policyRule: criterion("policy-rule", "Policy rule", false),
} as const;

const revenuePattern: Criterion = { ...CRITERIA.revenueTiming, standalone: true };

/** Workbench test ids and detector ids (their red flags are `det_<id>`) → the criterion they measure. */
const BY_TEST: Record<string, Criterion> = {
  self_approval: CRITERIA.selfApproved,
  payee_not_in_master: CRITERIA.offListPayee,
  manual_wires: CRITERIA.offListPayee,
  over_limit: CRITERIA.overLimit,
  approval_over_limit: CRITERIA.overLimit,
  expense_near_limit: CRITERIA.claimsUnderLimit,
  split_expense_claim: CRITERIA.claimsUnderLimit,
  duplicate_expense_claim: CRITERIA.claimsUnderLimit,
  pay_spike: CRITERIA.paySpike,
  offcycle_payroll: CRITERIA.paySpike,
  ghost_payroll: CRITERIA.ghostHire,
  ghost_employee: CRITERIA.ghostHire,
  payroll_peer_outlier: CRITERIA.ghostHire,
  post_termination_payroll: CRITERIA.ghostHire,
  duplicate_invoice: CRITERIA.paidTwice,
  duplicate_net_payment: CRITERIA.paidTwice,
  duplicate_ap_altered: CRITERIA.paidTwice,
  invoice_overpayment: CRITERIA.paidTwice,
  goods_3way_bypass_fast_pay: CRITERIA.matchBypassed,
  three_way_match_bypass: CRITERIA.matchBypassed,
  shell_service_supplier: CRITERIA.matchBypassed,
  supplier_velocity_shift: CRITERIA.matchBypassed,
  split_po: CRITERIA.splitInvoices,
  // Broad revenue-timing screens require a second sign; specific cut-off / reversal detectors list on their own.
  no_shipment: CRITERIA.revenueTiming,
  year_end_credit: CRITERIA.revenueTiming,
  revenue_cutoff: revenuePattern,
  revenue_cutoff_cn: revenuePattern,
  deferred_revenue_release: revenuePattern,
  roundtrip_sales_funding: revenuePattern,
  stock_count_outliers: CRITERIA.stockWriteOff,
  capitalized_opex: CRITERIA.capitalised,
  year_end_reclass: CRITERIA.capitalised,
  year_end_reserve_release: CRITERIA.capitalised,
  price_drift: CRITERIA.priceDrift,
  payment_run_day: CRITERIA.offCyclePayment,
  parent_line_splits: CRITERIA.splitLines,
  forged_approval: CRITERIA.forgedApproval,
  document_attribution: CRITERIA.namedInDocuments,
  peer_anomaly: CRITERIA.peerOutlier,
  graph_pmi: CRITERIA.riskyPairing,
  policy_sql: CRITERIA.policyRule,
};

/**
 * The criterion a red flag measures; a red flag nobody catalogued is its own criterion, tagged with its title.
 * Uncatalogued pattern detectors (`det_*`) list on their own; generic/uncatalogued tests require a second sign.
 */
export function criterionOf(test: { test_id: string; title: string }): Criterion {
  const key = test.test_id.replace(/^det_/, "");
  return BY_TEST[key] ?? criterion(test.test_id, test.title, true, test.test_id.startsWith("det_"));
}
