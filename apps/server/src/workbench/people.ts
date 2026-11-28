/**
 * "How it should work · People": one page per person merging the five records that say what they may do:
 * staff directory, authority matrix, access rights, delegations and disclosures.
 */
import type { WbActAlone, WbPersonPage, WbPersonRow } from "@audit-clue/contracts";
import type { Facts } from "./facts.ts";
import { amount } from "./format.ts";
import { rightsOf } from "./rules.ts";

export function peopleRows(f: Facts, actAlone: WbActAlone[], caseIds: Set<string>): WbPersonRow[] {
  const alone = new Set(actAlone.flatMap((x) => x.people.map((p) => p.person_id)));
  const declared = new Set(f.disclosures.flatMap((d) => (d.person_id ? [d.person_id] : [])));
  const delegate = new Set(f.delegations.map((d) => d.to));
  return [...f.people.values()]
    .map((p) => ({
      person_id: p.person_id,
      employee_no: p.employee_no,
      name: p.name,
      title: p.title,
      department: p.department,
      flags: [
        ...(caseIds.has(`c-${p.person_id}`) ? ["case"] : []),
        ...(alone.has(p.person_id) ? ["acts alone"] : []),
        ...(declared.has(p.person_id) ? ["declared interest"] : []),
        ...(delegate.has(p.person_id) ? ["delegate"] : []),
      ],
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function personPage(
  f: Facts,
  personId: string,
  actAlone: WbActAlone[],
  cases: { case_id: string; state: string }[],
): WbPersonPage | null {
  const p = f.people.get(personId);
  if (!p) return null;
  const manager = f.people.get(p.manager);
  const row = peopleRows(f, actAlone, new Set(cases.map((c) => c.case_id))).find((r) => r.person_id === personId)!;
  const { role, rights, limit } = rightsOf(f, personId);
  const delegations = f.delegations.filter((d) => d.to === personId || d.from === personId);
  const disclosures = f.disclosures.filter((d) => d.person_id === personId);
  return {
    person: { ...row, site: p.site, manager: manager ? { person_id: manager.person_id, name: manager.name } : null },
    sections: [
      {
        title: "Staff directory",
        source: { source_id: `person:${personId}`, label: "staff directory" },
        facts: [
          { label: "Employee no", value: p.employee_no },
          { label: "Title", value: p.title },
          { label: "Department", value: p.department },
          { label: "Site", value: p.site },
          { label: "Manager", value: manager ? `${manager.name} (${manager.title})` : p.manager || "—" },
        ],
        empty: null,
      },
      {
        title: "Authority matrix",
        source: { source_id: `rights:${personId}`, label: "authority matrix" },
        facts:
          limit === null
            ? []
            : [
                { label: "Role", value: role || "—" },
                { label: "Approval limit", value: Number.isFinite(limit) ? amount(limit) : "Unlimited" },
              ],
        empty: limit === null ? "No approval authority for this job title" : null,
      },
      {
        title: "Access rights",
        source: { source_id: `rights:${personId}`, label: "access rights" },
        facts: rights.map((r) => ({ label: "Right", value: r })),
        empty: rights.length ? null : "No system rights for this job title",
      },
      {
        title: "Delegations",
        source: { source_id: "zip:delegations/all.csv", label: "delegations" },
        facts: delegations.map((d) => ({
          label: d.to === personId ? `From ${d.from_name}` : `To ${d.to_name}`,
          value: `${d.scope}, ${d.valid_from} – ${d.valid_to}`,
        })),
        empty: delegations.length ? null : "No delegations to or from them",
      },
      {
        title: "Disclosures",
        source: { source_id: "zip:disclosures/all.csv", label: "disclosures" },
        facts: disclosures.map((d) => ({
          label: d.filed_on,
          value: d.supplier && d.supplier !== "-" ? `${d.nature} (${d.supplier})` : d.nature,
        })),
        empty: disclosures.length ? null : "No interests declared",
      },
    ],
    cases,
  };
}
