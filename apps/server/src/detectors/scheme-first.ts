/**
 * Scheme-first findings. Some schemes run outside the ledger: a supplier's bank details are changed, goods are
 * "received" by the requester, an employee record is created for nobody. The ledger then only shows the people who
 * keyed the invoices or ran payroll, and a lead on them points at the processor, not at whoever acted.
 *
 * For those detectors the finding moves onto the object the scheme runs through (the supplier or the employee
 * record). Ledger actors become neighbours: "processor" when their role holds none of the rights the hidden act
 * needs, "could have acted" when it does. Nobody is a suspect until a document names them; the first candidate entry
 * is the one whose request bundle carries the record that names who acted. Free data is never used to accuse.
 */
import type { Lead, LeadSubject } from "@audit-clue/contracts";
import type { FreeRecords } from "../benchmark/types.ts";
import type { DetectorFinding, DetectorRunResult, DetectorV1Id } from "./v1.ts";

type Scheme = {
  subject: LeadSubject["kind"];
  /** Rights (access-rights listing) needed for the act the ledger does not show. */
  upstream: RegExp;
  /** The record whose request bundle names who acted. */
  names: string;
};

const SCHEMES: Partial<Record<DetectorV1Id, Scheme>> = {
  duplicate_ap_altered: {
    subject: "supplier",
    upstream: /supplier bank|supplier master|bank details/i,
    names: "the supplier's change history and bank notice",
  },
  goods_3way_bypass_fast_pay: {
    subject: "supplier",
    upstream: /accept goods|supplier onboarding|supplier master/i,
    names: "the requisition, purchase order and goods receipt",
  },
  ghost_payroll: {
    subject: "employee_record",
    upstream: /create employee record/i,
    names: "the employee record's change history and onboarding",
  },
  payroll_peer_outlier: {
    subject: "employee_record",
    upstream: /create employee record/i,
    names: "the employee record's change history and onboarding",
  },
  post_termination_payroll: {
    subject: "employee_record",
    upstream: /payroll master|payroll bank|bank details|edit payroll|hr/i,
    names: "the personnel file, payroll bank change history and change log",
  },
  shell_service_supplier: {
    subject: "supplier",
    upstream: /supplier onboarding|supplier master|supplier bank|bank details|vendor/i,
    names: "the supplier master, registry extract, payee setup and bank details",
  },
  roundtrip_sales_funding: {
    subject: "supplier",
    upstream: /supplier onboarding|supplier master|supplier bank|bank details|release payment|billing/i,
    names: "the conduit payment records, registry extracts, bank details and correspondence",
  },
  supplier_velocity_shift: {
    subject: "supplier",
    upstream: /supplier bank|supplier master|bank details|release payment/i,
    names: "the supplier's bank change history, entry change log, payee setup and account holder",
  },
  offcycle_payroll: {
    subject: "employee_record",
    upstream: /payroll master|run payroll|edit payroll|off-?cycle|hr/i,
    names: "the off-cycle payroll change history, personnel file, payee setup and account holder",
  },
  invoice_overpayment: {
    subject: "supplier",
    upstream: /supplier bank|supplier master|bank details|release payment/i,
    names: "the overpaying disbursement's bank change history, entry change log, payee setup and account holder",
  },
};

export const SCHEME_FIRST_DETECTORS = Object.keys(SCHEMES) as DetectorV1Id[];

type Neighbour = Lead["neighbours"][number];

export type SchemeFinding = DetectorFinding & { subject?: LeadSubject; neighbours?: Neighbour[] };

export function schemeFirst(results: DetectorRunResult[], free: FreeRecords): DetectorRunResult[] {
  const byEntry = new Map<string, { memo: string; actors: Set<string> }>();
  for (const l of free.ledger) {
    const e = byEntry.get(l.entryNumber) ?? { memo: l.memo, actors: new Set<string>() };
    for (const id of [l.preparerId, l.approverId]) if (id) e.actors.add(id);
    byEntry.set(l.entryNumber, e);
  }
  const staff = new Map(free.staff.map((p) => [p.personId, p]));
  const byEmpNo = new Map(free.staff.map((p) => [p.employeeNo, p]));
  const suppliers = [...free.suppliers].sort(
    (a, b) => b.name.length - a.name.length || a.supplierId.localeCompare(b.supplierId),
  );
  const rightsOf = (title: string) =>
    free.accessRights
      .filter((r) => r.title === title)
      .map((r) => r.right)
      .sort();
  const titlesWith = (re: RegExp) =>
    [...new Set(free.accessRights.filter((r) => re.test(r.right)).map((r) => r.title))].sort();

  return results.map((r) => {
    const scheme = SCHEMES[r.detectorId];
    if (!scheme || !r.available) return r;
    const findings = r.findings.map((f): SchemeFinding => {
      const txs = [f.txId, ...(f.additionalTxIds ?? [])];
      const memos = txs.map((t) => byEntry.get(t)?.memo ?? "").join(" ");
      const subject = subjectOf(scheme.subject, f, memos, suppliers, byEmpNo, staff);
      if (!subject) return f;
      // Everyone the detector or the ledger ties to these entries, except the subject itself.
      const actors = new Set([...txs.flatMap((t) => [...(byEntry.get(t)?.actors ?? [])]), f.personId]);
      actors.delete("");
      actors.delete(subject.id);
      const neighbours: Neighbour[] = [...actors].sort().flatMap((pid) => {
        const p = staff.get(pid);
        if (!p) return [];
        const right = rightsOf(p.title).find((x) => scheme.upstream.test(x));
        return [
          right
            ? {
                person_id: pid,
                relation: "could have acted",
                why_not_to_blame: `${p.title} holds the right "${right}", but no record shows them using it here`,
              }
            : {
                person_id: pid,
                relation: "processor",
                why_not_to_blame: `${p.title}: keyed or approved the entries; the role cannot do the act behind them`,
              },
        ];
      });
      const who = titlesWith(scheme.upstream);
      return {
        ...f,
        personId: "",
        subject,
        neighbours,
        reason: `${f.reason}. Who acted is not in the ledger${who.length ? ` (roles that could: ${who.join(", ")})` : ""}; the first entry's documents (${scheme.names}) name them`,
      };
    });
    return { ...r, findings };
  });
}

function subjectOf(
  kind: LeadSubject["kind"],
  f: DetectorFinding,
  memos: string,
  suppliers: FreeRecords["suppliers"],
  byEmpNo: Map<string, FreeRecords["staff"][number]>,
  staff: Map<string, FreeRecords["staff"][number]>,
): LeadSubject | null {
  if (kind === "supplier") {
    const text = `${f.reason} ${memos}`.toLowerCase();
    const s = suppliers.find((x) => text.includes(x.name.toLowerCase()));
    return s ? { kind, id: s.supplierId, label: s.name } : null;
  }
  // The paid employee: named in the finding ("hire p-NNNNN") or by employee number in the payroll memo.
  const named = f.reason.match(/\b(p-\d{5})\b/g)?.find((p) => p !== f.personId) ?? null;
  const fromMemo = (memos.match(/\d{4,}/g) ?? []).map((t) => byEmpNo.get(t)).find(Boolean) ?? null;
  const p = (named && staff.get(named)) || fromMemo || staff.get(f.personId);
  return p ? { kind, id: p.personId, label: `${p.name} (${p.personId}), employee ${p.employeeNo}` } : null;
}

/** Detectors that emit leads directly (not v1 findings) and run through an object the ledger does not show. */
const LEAD_SCHEMES: Record<string, Scheme> = {
  duplicate_net_payment: {
    subject: "supplier",
    upstream: /supplier bank|supplier master|bank details/i,
    names: "the payment instruction, the supplier's change history and bank notice",
  },
};

/** The same move for leads built outside v1: one lead per supplier, the person who paid becomes a neighbour. */
export function schemeFirstLeads(leads: Lead[], free: FreeRecords): Lead[] {
  const memoOf = new Map<string, string>();
  const actorsOf = new Map<string, Set<string>>();
  for (const l of free.ledger) {
    if (!memoOf.has(l.entryNumber)) memoOf.set(l.entryNumber, l.memo);
    const a = actorsOf.get(l.entryNumber) ?? new Set<string>();
    for (const id of [l.preparerId, l.approverId]) if (id) a.add(id);
    actorsOf.set(l.entryNumber, a);
  }
  const staff = new Map(free.staff.map((p) => [p.personId, p]));
  const suppliers = [...free.suppliers].sort(
    (a, b) => b.name.length - a.name.length || a.supplierId.localeCompare(b.supplierId),
  );
  const titlesWith = (re: RegExp) =>
    [...new Set(free.accessRights.filter((r) => re.test(r.right)).map((r) => r.title))].sort();
  return leads.map((lead) => {
    const scheme = LEAD_SCHEMES[lead.signals[0]?.detector_id ?? ""];
    if (!scheme || !lead.person_id) return lead;
    const txs = [...new Set(lead.signals.flatMap((s) => s.tx_ids))];
    const text = `${lead.signals.map((s) => s.summary).join(" ")} ${txs.map((t) => memoOf.get(t) ?? "").join(" ")}`;
    const s = suppliers.find((x) => text.toLowerCase().includes(x.name.toLowerCase()));
    if (!s) return lead;
    const actors = new Set([lead.person_id, ...txs.flatMap((t) => [...(actorsOf.get(t) ?? [])])]);
    const neighbours: Neighbour[] = [...actors].flatMap((pid) => {
      const p = staff.get(pid);
      if (!p) return [];
      const right = free.accessRights.find((r) => r.title === p.title && scheme.upstream.test(r.right))?.right;
      return [
        right
          ? {
              person_id: pid,
              relation: "could have acted",
              why_not_to_blame: `${p.title} holds the right "${right}", but no record shows them using it here`,
            }
          : {
              person_id: pid,
              relation: "processor",
              why_not_to_blame: `${p.title}: keyed or approved the entries; the role cannot do the act behind them`,
            },
      ];
    });
    const who = titlesWith(scheme.upstream);
    // The payments themselves go first: their bundle carries the payment instruction and the supplier's bank
    // change, the records that name who acted. One of them is usually enough.
    const attributing = lead.signals
      .flatMap((sig) => sig.tx_ids)
      .map((tx_id) => ({
        tx_id,
        reason: `Request the payment: its documents (${scheme.names}) name who acted`,
        expected_value: 0.95,
        names_actor: true,
      }));
    return {
      ...lead,
      candidate_tx: [
        ...attributing,
        ...lead.candidate_tx.filter((c) => !attributing.some((a) => a.tx_id === c.tx_id)),
      ].slice(0, 3),
      lead_id: `${lead.lead_id}-${s.supplierId}`,
      person_id: "",
      subject: { kind: scheme.subject, id: s.supplierId, label: s.name },
      neighbours,
      hypothesis: `${lead.hypothesis} Who acted is not in the ledger${who.length ? ` (roles that could: ${who.join(", ")})` : ""}; the entries' documents (${scheme.names}) name them.`,
    };
  });
}
