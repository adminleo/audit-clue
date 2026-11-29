/**
 * Which documents to ask for, ranked by how many cases one request settles and the money behind them.
 * Each suggestion names its purpose and what every possible answer would mean for the cases it touches.
 */
import type { Analysis } from "./analysis.ts";
import { n, plural, usd } from "./format.ts";
import type { Hit, TestRun } from "./tests.ts";

export type SuggestionModel = {
  suggestion_id: string;
  label: string;
  purpose: string;
  tx_ids: string[];
  /** Case IDs (`c-<person_id>`) the answer settles. */
  settles: string[];
  outcomes: { if: string; then: string }[];
  amount: number;
  test_id: string;
  /** The scheme-first lead a request asks about (its documents name who acted). */
  lead_id?: string;
};

export const caseIdOf = (personId: string) => `c-${personId}`;

const WIRES_PER_PREPARER = 3;
const sum = (hits: Hit[]) => hits.reduce((s, h) => s + h.amount, 0);

const unexplained = (run: TestRun) => run.hits.filter((h) => !h.explained && h.actors.length);
const actorsOf = (hits: Hit[]) => [...new Set(hits.flatMap((h) => h.actors))];
const top = (hits: Hit[]) => [...hits].sort((a, b) => b.amount - a.amount)[0];

/** One request per actor: their largest unexplained hit. */
function perActor(
  run: TestRun,
  make: (
    personId: string,
    hit: Hit,
    all: Hit[],
  ) => Omit<SuggestionModel, "suggestion_id" | "settles" | "amount" | "test_id">,
): SuggestionModel[] {
  const hits = unexplained(run);
  return actorsOf(hits).flatMap((p) => {
    const mine = hits.filter((h) => h.actors.includes(p));
    const best = top(mine);
    if (!best) return [];
    return [
      {
        ...make(p, best, mine),
        suggestion_id: `s-${run.test_id}-${p}`,
        settles: [caseIdOf(p)],
        amount: sum(mine),
        test_id: run.test_id,
      },
    ];
  });
}

export function buildSuggestions(a: Analysis): SuggestionModel[] {
  const out: SuggestionModel[] = [];
  const name = (p: string) => a.facts.people.get(p)?.name ?? p;

  // Pay: one payslip with its workings settles every unusual pay month at once (same mechanism).
  const pay = unexplained(a.run("pay_spike"));
  const payTop = top(pay);
  if (payTop) {
    const k = actorsOf(pay).length;
    out.push({
      suggestion_id: "s-pay_spike",
      label: "Request commission calc",
      purpose: `See how the largest unusual pay month (${usd(payTop.amount)} above usual) was worked out: the payslip and its commission or bonus calculation.`,
      tx_ids: payTop.tx_ids,
      settles: actorsOf(pay).map(caseIdOf),
      outcomes: [
        { if: "A commission or bonus plan pays these amounts", then: `${k} ${plural(k, "case")} cleared` },
        {
          if: "No plan, or a manual change to pay",
          then: `${k} ${plural(k, "case")} stay Supported; whoever changed the pay becomes a lead`,
        },
      ],
      amount: sum(pay),
      test_id: "pay_spike",
    });
  }

  // Journal payments: one wire per unlisted payee shows who really got the money. Only each preparer's
  // largest few payees are worth a request; the rest follow from what those answers show.
  const wires = unexplained(a.run("payee_not_in_master"));
  const payees = new Map<string, Hit[]>();
  for (const h of wires) {
    const k = String(h.meta.payee);
    const list = payees.get(k);
    if (list) list.push(h);
    else payees.set(k, [h]);
  }
  const worth = new Set(
    actorsOf(wires).flatMap((p) =>
      [...payees]
        .filter(([, hits]) => hits.some((h) => h.actors.includes(p)))
        .sort((x, y) => sum(y[1]) - sum(x[1]))
        .slice(0, WIRES_PER_PREPARER)
        .map(([payee]) => payee),
    ),
  );
  for (const [payee, hits] of payees) {
    if (!worth.has(payee)) continue;
    const best = top(hits)!;
    const preparers = actorsOf(hits);
    out.push({
      suggestion_id: `s-wire-${payee.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
      label: "Request wire details",
      purpose: `See who received the ${n(hits.length)} ${plural(hits.length, "wire")} to ${payee} (${usd(sum(hits))}): beneficiary name, bank account and any contract.`,
      tx_ids: best.tx_ids,
      settles: preparers.map(caseIdOf),
      outcomes: [
        {
          if: "The account belongs to an employee or their relative",
          then: `${preparers.map(name).join(", ")}: Proven`,
        },
        { if: "A real supplier with a contract", then: `explains the ${payee} wires; other payees stay open` },
      ],
      amount: sum(hits),
      test_id: "payee_not_in_master",
    });
  }

  out.push(
    ...perActor(a.run("self_approval"), (p, h) => ({
      label: "Request approval trail",
      purpose: `See who signed off ${h.tx_ids[0]} (${usd(h.amount)}) that ${name(p)} prepared and approved, and any delegation on file.`,
      tx_ids: h.tx_ids,
      outcomes: [
        { if: "A written delegation or second sign-off", then: `${name(p)}: cleared for this entry` },
        { if: "No second sign-off", then: `${name(p)}: Supported` },
      ],
    })),
    ...perActor(a.run("over_limit"), (p, h) => ({
      label: "Request approval trail",
      purpose: `See who else approved ${h.tx_ids[0]} (${usd(h.amount)}), which is above ${name(p)}'s limit of ${usd(Number(h.meta.limit))}.`,
      tx_ids: h.tx_ids,
      outcomes: [
        { if: "A second approver within their limit signed it", then: `${name(p)}: cleared for this entry` },
        { if: "Only their own approval", then: `${name(p)}: Supported` },
      ],
    })),
    ...perActor(a.run("expense_near_limit"), (p, h, all) => ({
      label: "Request receipts",
      purpose: `Check the receipts behind ${name(p)}'s claim ${String(h.key).split(":")[1]} (${usd(h.amount)}), one of ${n(all.length)} kept just under the second-approval limit.`,
      tx_ids: h.tx_ids,
      outcomes: [
        { if: "Receipts add up to less than claimed", then: `${name(p)}: Proven` },
        { if: "Receipts match the claim", then: `${name(p)}: stays a lead on the pattern alone` },
      ],
    })),
    ...perActor(a.run("no_shipment"), (p, h) => ({
      label: "Request proof of shipment",
      purpose: `See whether ${String(h.meta.doc)} (${usd(h.amount)}) was ever shipped, or held under a bill-and-hold agreement.`,
      tx_ids: h.tx_ids,
      outcomes: [
        { if: "Shipped, or a signed bill-and-hold agreement", then: `${name(p)}: cleared` },
        { if: "No shipment and no agreement", then: `${name(p)}: Supported (revenue without goods)` },
      ],
    })),
  );

  // Schemes on a supplier or employee record: who acted is not in the ledger. One request for the entry whose
  // documents name them; the person they name becomes a case.
  const behind = new Map<string, number>();
  for (const run of a.runs)
    for (const h of run.hits)
      if (h.meta.lead_id) behind.set(String(h.meta.lead_id), (behind.get(String(h.meta.lead_id)) ?? 0) + h.amount);
  for (const l of a.leads) {
    const first = l.candidate_tx.find((c) => c.names_actor) ?? l.candidate_tx[0];
    if (l.person_id || !l.subject || !first || l.status === "cleared") continue;
    out.push({
      suggestion_id: `s-subject-${l.lead_id}`,
      label: "Find who acted",
      purpose: `${l.subject.label}: ${first.reason}`,
      tx_ids: [first.tx_id],
      settles: [],
      outcomes: [
        { if: "A document names who acted", then: "they become a case on this scheme's entries" },
        { if: "The documents show an ordinary transaction", then: `${l.subject.label} is cleared` },
      ],
      amount: behind.get(l.lead_id) ?? 0,
      test_id: `det_${l.signals[0]?.detector_id ?? "lead"}`,
      lead_id: l.lead_id,
    });
  }

  // Extra detector leads attributed to a person (e.g. split_po, year_end_reclass, revenue_cutoff_cn, policy_sql)
  // that are not covered by the six core workbench tests above. Group by candidate entry so one request can settle
  // multiple cases at once.
  const COVERED_DETECTORS = new Set([
    "expense_near_limit",
    "self_approval",
    "approval_over_limit",
    "manual_wires",
    "pay_spike",
    "no_shipment",
  ]);
  const coveredPersonTx = new Set(out.flatMap((s) => s.settles.flatMap((c) => s.tx_ids.map((t) => `${c}|${t}`))));
  const byExtraTx = new Map<
    string,
    { lead: Analysis["leads"][number]; first: Analysis["leads"][number]["candidate_tx"][number] }[]
  >();
  for (const l of a.leads) {
    if (!l.person_id || l.status === "cleared" || !a.facts.people.has(l.person_id)) continue;
    const det = l.signals[0]?.detector_id ?? "";
    if (COVERED_DETECTORS.has(det)) continue;
    const first = l.candidate_tx.find((c) => c.names_actor) ?? l.candidate_tx[0];
    if (!first || coveredPersonTx.has(`${caseIdOf(l.person_id)}|${first.tx_id}`)) continue;
    const list = byExtraTx.get(first.tx_id);
    if (list) list.push({ lead: l, first });
    else byExtraTx.set(first.tx_id, [{ lead: l, first }]);
  }
  for (const [txId, group] of [...byExtraTx.entries()].sort((x, y) => x[0].localeCompare(y[0]))) {
    const ranked = [...group].sort(
      (x, y) => y.lead.suspicion_score - x.lead.suspicion_score || x.lead.lead_id.localeCompare(y.lead.lead_id),
    );
    const primary = ranked[0]!;
    const peopleIds = [...new Set(ranked.map((g) => g.lead.person_id))];
    const peopleNames = peopleIds.map(name).join(", ");
    const reason =
      primary.first.reason.trim().length >= 10 ? primary.first.reason : `${primary.lead.hypothesis} (${txId})`;
    out.push({
      suggestion_id: `s-det-${primary.lead.lead_id}`,
      label: "Request supporting docs",
      purpose: peopleIds.length > 1 ? `Checks ${n(peopleIds.length)} leads (${peopleNames}): ${reason}` : reason,
      tx_ids: [txId],
      settles: peopleIds.map(caseIdOf),
      outcomes: [
        { if: "Documents show an unauthorised act or undisclosed tie", then: `${peopleNames}: Proven` },
        {
          if: "Documents show valid authorisation or routine business",
          then: `${peopleNames}: cleared for this entry`,
        },
      ],
      amount: ranked.reduce((acc, g) => acc + (behind.get(g.lead.lead_id) ?? 0), 0),
      test_id: `det_${primary.lead.signals[0]?.detector_id ?? "lead"}`,
      lead_id: primary.lead.lead_id,
    });
  }

  // A scheme request names one person, like a request on one case; ties go to the money behind it.
  return out
    .sort((x, y) => Math.max(y.settles.length, 1) - Math.max(x.settles.length, 1) || y.amount - x.amount)
    .map((s) => ({ ...s, tx_ids: [...new Set(s.tx_ids)] }));
}
