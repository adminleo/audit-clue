/**
 * The rulebook: one rule per policy line we can test, in plain language, with the policy quote it rests on.
 * Rules the free data can't test say so (`tested_on: "documents"`). Plus "where one person can act alone":
 * job titles whose access rights cover a whole chain (create, change, pay) without a second person.
 */
import type { WbActAlone, WbRule } from "@audit-clue/contracts";
import { type Decisions, decided } from "./decisions.ts";
import { type Facts, type PolicyRule, policy } from "./facts.ts";

type RuleDef = {
  rule_id: string;
  title: string;
  test: string;
  /** The policy line the rule rests on; null for an analytical rule no policy states. */
  policy: { doc: string; label: RegExp } | null;
  test_id: string | null;
};

/** Rules in policy order; `test` is the plain-language check the auditor accepts, edits or rejects. */
export const RULES: RuleDef[] = [
  {
    rule_id: "doa-journals",
    title: "Nobody approves their own entry",
    test: "Preparer and approver of an entry are different people, unless a written delegation covers that day.",
    policy: { doc: "POL-DOA", label: /^journals$/i },
    test_id: "self_approval",
  },
  {
    rule_id: "doa-limits",
    title: "Approvals stay within the role's limit",
    test: "Nobody approves an entry above the approval limit of their job title in the authority matrix, unless a delegation covers it.",
    policy: { doc: "POL-DOA", label: /^basis$/i },
    test_id: "over_limit",
  },
  {
    rule_id: "exp-second-approval",
    title: "Large claims get a second approval",
    test: "Claims at or above the second-approval limit get a second approver; many claims just under it suggest the limit is being avoided.",
    policy: { doc: "POL-EXP", label: /second approval/i },
    test_id: "expense_near_limit",
  },
  {
    rule_id: "exp-receipts",
    title: "Claims above the receipt limit have a receipt",
    test: "Every claim at or above the receipt limit has a receipt attached.",
    policy: { doc: "POL-EXP", label: /receipt required/i },
    test_id: null,
  },
  {
    rule_id: "pay-runs",
    title: "Suppliers are paid only in payment runs",
    test: "Supplier payments go out only on the payment-run days.",
    policy: { doc: "POL-PAY", label: /payment runs/i },
    test_id: "payment_run_day",
  },
  {
    rule_id: "pay-duplicate-check",
    title: "An invoice is paid once",
    test: "The same supplier invoice is never paid twice; letting a duplicate through needs an override with a reason.",
    policy: { doc: "POL-PAY", label: /duplicate check/i },
    test_id: "duplicate_invoice",
  },
  {
    rule_id: "pay-bank-changes",
    title: "Bank details change only on written notice",
    test: "A supplier's bank account changes only on written notice on the supplier record, entered by supplier maintenance.",
    policy: { doc: "POL-PAY", label: /supplier bank changes/i },
    test_id: null,
  },
  {
    rule_id: "proc-new-supplier",
    title: "Money goes only to set-up suppliers",
    test: "Every payment goes to a supplier on the supplier list, set up by supplier maintenance at the business's request.",
    policy: { doc: "POL-PROC", label: /new supplier/i },
    test_id: "payee_not_in_master",
  },
  {
    rule_id: "proc-three-way",
    title: "Goods invoices match an order and a receipt",
    test: "A goods invoice is paid only when it matches a purchase order and a goods receipt.",
    policy: { doc: "POL-PROC", label: /three way match/i },
    test_id: null,
  },
  {
    rule_id: "proc-interests",
    title: "Interests are declared before the supplier starts",
    test: "Anyone related to a supplier declares it before the supplier is taken on.",
    policy: { doc: "POL-PROC", label: /^interests$/i },
    test_id: null,
  },
  {
    rule_id: "rev-goods-on-shipment",
    title: "Goods revenue is booked on shipment",
    test: "A goods invoice has a shipment behind it; service invoices have nothing to ship.",
    policy: { doc: "POL-REV", label: /^goods$/i },
    test_id: "no_shipment",
  },
  {
    rule_id: "rev-bill-and-hold",
    title: "Bill and hold only with a signed agreement",
    test: "Goods billed but kept in our stores are covered by a signed customer agreement.",
    policy: { doc: "POL-REV", label: /bill and hold/i },
    test_id: null,
  },
  {
    rule_id: "pay-range",
    title: "Pay stays in its usual range",
    test: "A month's pay above three times the employee's usual month is backed by a documented plan (commission, bonus, back pay).",
    policy: null,
    test_id: "pay_spike",
  },
];

const ruleTarget = (rule_id: string) => ({ kind: "rule" as const, id: rule_id });

function policyOf(f: Facts, r: RuleDef): { p: PolicyRule; quote: string } | null {
  const p = r.policy && policy(f, r.policy.doc, r.policy.label);
  return p && { p, quote: `${p.label}: ${p.value}` };
}

export function rulebook(f: Facts, decisions: Decisions): WbRule[] {
  const live = decisions.live();
  return RULES.map((r) => {
    const found = policyOf(f, r);
    const d = decisions.latest(ruleTarget(r.rule_id), ["accept", "edit", "reject"], live);
    return {
      rule_id: r.rule_id,
      title: r.title,
      test: d?.action === "edit" && d.value ? d.value : r.test,
      original_test: r.test,
      policy: found && {
        doc: found.p.doc,
        label: found.p.label,
        quote: found.quote,
        pdf_url: `/api/zip/${found.p.pdf_path ?? found.p.zip_path}?raw=1`,
        source: { source_id: `policy:${found.p.doc}:${found.p.label}`, label: found.p.doc },
      },
      tested_on: r.test_id ? "ledger" : "documents",
      test_id: r.test_id,
      status: d ? (d.action === "accept" ? "accepted" : d.action === "edit" ? "edited" : "rejected") : "proposed",
      decided: decided(d),
    };
  });
}

/** Chains of rights that let one person finish a money flow alone. */
const CHAINS: { rights: string[]; why: string }[] = [
  {
    rights: ["enter supplier invoices", "edit payment bank details", "release payment runs"],
    why: "can enter a supplier invoice, point the supplier's bank details at any account and release the payment run",
  },
  {
    rights: ["create employee record", "edit payroll bank details", "run payroll"],
    why: "can add an employee, set where their pay goes and run payroll",
  },
  {
    rights: ["maintain supplier master", "enter supplier invoices", "override duplicate check"],
    why: "can set up a supplier, enter its invoices and push a duplicate past the check",
  },
  {
    rights: ["request supplier onboarding", "accept goods and services"],
    why: "can bring in a new supplier and confirm its deliveries themselves",
  },
];

export function actAlone(f: Facts): WbActAlone[] {
  const out: WbActAlone[] = [];
  for (const [title, { role, rights }] of f.rights) {
    for (const chain of CHAINS) {
      if (!chain.rights.every((r) => rights.includes(r))) continue;
      out.push({
        role,
        title,
        people: [...f.people.values()]
          .filter((p) => p.title === title)
          .map((p) => ({ person_id: p.person_id, name: p.name })),
        rights: chain.rights,
        why: chain.why,
        source: { source_id: `rights:title:${title}`, label: "access rights" },
      });
    }
  }
  return out.sort((a, b) => b.people.length - a.people.length || a.title.localeCompare(b.title));
}

/** Rights relevant to a person (by job title), for "Could they?". */
export function rightsOf(f: Facts, personId: string): { role: string; rights: string[]; limit: number | null } {
  const title = f.people.get(personId)?.title ?? "";
  const r = f.rights.get(title);
  const limit = f.limits.get(title);
  return { role: r?.role ?? "", rights: r?.rights ?? [], limit: limit ?? null };
}
