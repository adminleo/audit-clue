/**
 * Per-person criteria behind the red flags (eval/CRITERIA.md, "Per-person criteria"). Each red flag measures one
 * criterion, named by a short tag: the Analyst chips show the tag, and two red flags that measure the same thing (a
 * journal payment to an unlisted payee and a manual wire to one) count once. Context criteria are shown but never
 * count toward "detected": a peer statistic or a pair pattern is computed from the other flags or from no rule.
 */
export type Criterion = { id: string; tag: string; counts: boolean };

const criterion = (id: string, tag: string, counts = true): Criterion => ({ id, tag, counts });

export const CRITERIA = {
  selfApproved: criterion("self-approved", "Self-approved"),
  offListPayee: criterion("off-list-payee", "Off-list payee"),
  overLimit: criterion("over-limit", "Over own limit"),
  claimsUnderLimit: criterion("claims-under-limit", "Claims under limit"),
  paySpike: criterion("pay-spike", "Pay spike"),
  ghostHire: criterion("ghost-hire", "Ghost hire"),
  paidTwice: criterion("paid-twice", "Paid twice"),
  matchBypassed: criterion("match-bypassed", "Match bypassed"),
  splitInvoices: criterion("split-invoices", "Split invoices"),
  revenueTiming: criterion("revenue-timing", "Revenue timing"),
  stockWriteOff: criterion("stock-write-off", "Stock write-off"),
  capitalised: criterion("capitalised", "Capitalised cost"),
  priceDrift: criterion("price-drift", "Price drift"),
  offCyclePayment: criterion("off-cycle-payment", "Off-cycle payment"),
  splitLines: criterion("split-lines", "Split lines"),
  forgedApproval: criterion("forged-approval", "Forged approval"),
  namedInDocuments: criterion("named-in-documents", "Named in documents"),
  peerOutlier: criterion("peer-outlier", "Peer outlier", false),
  riskyPairing: criterion("risky-pairing", "Risky pairing", false),
  policyRule: criterion("policy-rule", "Policy rule", false),
} as const;

/** Workbench test ids and detector ids (their red flags are `det_<id>`) → the criterion they measure. */
const BY_TEST: Record<string, Criterion> = {
  self_approval: CRITERIA.selfApproved,
  payee_not_in_master: CRITERIA.offListPayee,
  manual_wires: CRITERIA.offListPayee,
  over_limit: CRITERIA.overLimit,
  approval_over_limit: CRITERIA.overLimit,
  expense_near_limit: CRITERIA.claimsUnderLimit,
  pay_spike: CRITERIA.paySpike,
  ghost_payroll: CRITERIA.ghostHire,
  ghost_employee: CRITERIA.ghostHire,
  payroll_peer_outlier: CRITERIA.ghostHire,
  duplicate_invoice: CRITERIA.paidTwice,
  duplicate_net_payment: CRITERIA.paidTwice,
  duplicate_ap_altered: CRITERIA.paidTwice,
  goods_3way_bypass_fast_pay: CRITERIA.matchBypassed,
  three_way_match_bypass: CRITERIA.matchBypassed,
  split_po: CRITERIA.splitInvoices,
  // Goods invoiced before they ship and sales reversed after the close are one behaviour: revenue booked early.
  no_shipment: CRITERIA.revenueTiming,
  revenue_cutoff: CRITERIA.revenueTiming,
  revenue_cutoff_cn: CRITERIA.revenueTiming,
  year_end_credit: CRITERIA.revenueTiming,
  stock_count_outliers: CRITERIA.stockWriteOff,
  capitalized_opex: CRITERIA.capitalised,
  year_end_reclass: CRITERIA.capitalised,
  price_drift: CRITERIA.priceDrift,
  payment_run_day: CRITERIA.offCyclePayment,
  parent_line_splits: CRITERIA.splitLines,
  forged_approval: CRITERIA.forgedApproval,
  document_attribution: CRITERIA.namedInDocuments,
  peer_anomaly: CRITERIA.peerOutlier,
  graph_pmi: CRITERIA.riskyPairing,
  policy_sql: CRITERIA.policyRule,
};

/** The criterion a red flag measures; a red flag nobody catalogued is its own criterion, tagged with its title. */
export function criterionOf(test: { test_id: string; title: string }): Criterion {
  return BY_TEST[test.test_id.replace(/^det_/, "")] ?? criterion(test.test_id, test.title);
}
