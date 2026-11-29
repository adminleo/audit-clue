/**
 * The free data every workbench piece reads: people with their role rights, limits, delegations and disclosures,
 * the supplier list, lessors, and the policies' label/value rules. Loaded once per dataset.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse as parseHtml } from "node-html-parser";
import type { Dataset } from "@audit-clue/contracts";
import type { Config } from "../config.ts";
import type { Db } from "../db.ts";
import { delegationCovers } from "../evidence/proof.ts";
import { splitCsvLine } from "../ingest/index.ts";

export type Person = {
  person_id: string;
  employee_no: string;
  name: string;
  title: string;
  department: string;
  site: string;
  manager: string;
};

export type Delegation = {
  from: string;
  to: string;
  from_name: string;
  to_name: string;
  valid_from: string;
  valid_to: string;
  scope: string;
};

/** One rule line of a policy page: `<h3>label</h3><p>value</p>`. */
export type PolicyRule = {
  doc: string;
  title: string;
  label: string;
  value: string;
  zip_path: string;
  pdf_path: string | null;
};

export type Facts = {
  dataset: Dataset;
  db: Db;
  recordsDir: string;
  people: Map<string, Person>;
  byEmployeeNo: Map<string, string>;
  rights: Map<string, { role: string; rights: string[] }>;
  /** Approval limit by job title; Infinity for "Unlimited". */
  limits: Map<string, number>;
  delegations: Delegation[];
  disclosures: { filed_on: string; employee: string; person_id: string | null; supplier: string; nature: string }[];
  suppliers: string[];
  /** Lessors named in the lease and rent records, lower case. */
  lessors: Set<string>;
  policies: PolicyRule[];
  ledgerLines: number;
  recordFiles: string[];
};

const PERSON_ID = /\((p-\d+)\)/;
export const personIdOf = (label: string) => label.match(PERSON_ID)?.[1] ?? null;
export const nameOf = (label: string) => label.replace(/\s*\(p-\d+\)/, "").trim();

/** Every file in the records zip (index.csv lists them; the folder is the fallback). */
function recordFiles(dir: string): string[] {
  const index = join(dir, "index.csv");
  if (existsSync(index)) {
    return readFileSync(index, "utf8")
      .split("\n")
      .slice(1)
      .filter((l) => l.trim())
      .map((l) => splitCsvLine(l)[0]!)
      .filter((p) => existsSync(join(dir, p)));
  }
  const walk = (d: string, prefix = ""): string[] =>
    readdirSync(join(dir, d), { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? walk(join(d, e.name), `${prefix}${e.name}/`) : [`${prefix}${e.name}`],
    );
  return walk("");
}

/** Policies are HTML pages of `<h3>label</h3><p>value</p>` sections (or Markdown twins on team-shared datasets). */
function readPolicies(dir: string, files: string[]): PolicyRule[] {
  const htmlRules = files
    .filter((p) => /^policy\/.+\.html$/i.test(p))
    .flatMap((zip_path) => {
      const root = parseHtml(readFileSync(join(dir, zip_path), "utf8"));
      const doc = zip_path.replace(/^policy\//, "").replace(/\.html$/i, "");
      const title = root.querySelector("title")?.text.replace(doc, "").trim() ?? doc;
      const pdf = `company/policy-${doc.replace(/^POL-/i, "").toLowerCase()}.pdf`;
      return root.querySelectorAll("h3").flatMap((h) => {
        const value = h.nextElementSibling;
        if (!value || value.tagName !== "P") return [];
        return [
          {
            doc,
            title,
            label: h.text.trim(),
            value: value.text.trim(),
            zip_path,
            pdf_path: files.includes(pdf) ? pdf : null,
          },
        ];
      });
    });
  if (htmlRules.length) return htmlRules;
  // Team-shared datasets materialize documents as `<path>.md` (e.g. `policy/POL-EXP.html.md`, `company/policy-exp.pdf.md`).
  const mdFiles = files.filter((p) => /^policy\/.+\.md$/i.test(p) || /^company\/policy-[^/]+\.md$/i.test(p));
  return mdFiles.flatMap((zip_path) => {
    const raw = readFileSync(join(dir, zip_path), "utf8").replace(/\r\n/g, "\n");
    const base = zip_path
      .replace(/^(?:policy|company)\//, "")
      .replace(/\.(?:html|pdf)?\.md$/i, "")
      .replace(/^policy-/i, "POL-")
      .toUpperCase();
    const lines = raw.split("\n");
    const titleLine = lines.find((l) => /^#{1,2}\s+/.test(l));
    const title = titleLine
      ? titleLine
          .replace(/^#{1,2}\s+/, "")
          .replace(base, "")
          .trim() || base
      : base;
    const pdf = `company/policy-${base.replace(/^POL-/i, "").toLowerCase()}.pdf`;
    const pdfPath = files.includes(pdf) ? pdf : files.includes(`${pdf}.md`) ? `${pdf}.md` : null;
    const out: PolicyRule[] = [];
    for (let i = 0; i < lines.length; i++) {
      const h = lines[i]!.match(/^###\s+(.+)$/);
      if (!h) continue;
      let j = i + 1;
      while (j < lines.length && !lines[j]!.trim()) j++;
      const para: string[] = [];
      while (j < lines.length && lines[j]!.trim() && !/^#{1,6}\s+/.test(lines[j]!)) {
        para.push(lines[j]!.trim());
        j++;
      }
      if (para.length) {
        out.push({ doc: base, title, label: h[1]!.trim(), value: para.join(" "), zip_path, pdf_path: pdfPath });
      }
      i = j - 1;
    }
    return out;
  });
}

/** Lessors from rent schedules ("Lessor,Name") and lease agreements (named in the text). */
function readLessors(dir: string, files: string[]): Set<string> {
  const names = new Set<string>();
  for (const p of files.filter((f) => f.startsWith("rent_schedule/") && f.endsWith(".csv"))) {
    const m = readFileSync(join(dir, p), "utf8").match(/^Lessor,"?([^"\n]+)"?$/m);
    if (m) names.add(m[1]!.trim().toLowerCase());
  }
  return names;
}

export async function loadFacts(cfg: Config, db: Db): Promise<Facts> {
  const recordsDir = join(cfg.dataDir, "records");
  const files = existsSync(recordsDir) ? recordFiles(recordsDir) : [];
  const people = new Map(
    (await db.rows<Person>("SELECT person_id, employee_no, name, title, department, site, manager FROM persons")).map(
      (p) => [p.person_id, p],
    ),
  );
  const rights = new Map<string, { role: string; rights: string[] }>();
  if (await db.hasTable("access_rights")) {
    for (const r of await db.rows<{ role: string; title: string; right: string }>(
      "SELECT role, title, `right` FROM access_rights ORDER BY role, `right`",
    )) {
      const entry = rights.get(r.title) ?? { role: r.role, rights: [] };
      entry.rights.push(r.right);
      rights.set(r.title, entry);
    }
  }
  const limits = new Map<string, number>();
  if (await db.hasTable("authority")) {
    for (const a of await db.rows<{ title: string; approval_limit: string }>(
      "SELECT title, approval_limit FROM authority",
    ))
      limits.set(
        a.title,
        /unlimited/i.test(a.approval_limit) ? Infinity : Number(a.approval_limit.replaceAll(",", "")),
      );
  }
  const delegations: Delegation[] = (await db.hasTable("delegations"))
    ? (
        await db.rows<{ from: string; to: string; valid_from: string; valid_to: string; scope: string }>(
          "SELECT `from`, `to`, valid_from, valid_to, scope FROM delegations",
        )
      ).map((d) => ({
        from: personIdOf(d.from) ?? "",
        to: personIdOf(d.to) ?? "",
        from_name: nameOf(d.from),
        to_name: nameOf(d.to),
        valid_from: d.valid_from,
        valid_to: d.valid_to,
        scope: d.scope,
      }))
    : [];
  const disclosures = (await db.hasTable("disclosures"))
    ? (
        await db.rows<{ filed_on: string; employee: string; supplier: string; nature: string }>(
          "SELECT filed_on, employee, supplier, nature FROM disclosures ORDER BY filed_on",
        )
      ).map((d) => ({ ...d, person_id: personIdOf(d.employee), employee: nameOf(d.employee) }))
    : [];
  const suppliers = (await db.hasTable("suppliers"))
    ? (await db.rows<{ name: string }>("SELECT name FROM suppliers")).map((s) => s.name)
    : [];
  const [count] = await db.rows<{ n: number }>("SELECT toUInt32(count()) AS n FROM ledger");
  return {
    dataset: cfg.dataset,
    db,
    recordsDir,
    people,
    byEmployeeNo: new Map([...people.values()].map((p) => [p.employee_no, p.person_id])),
    rights,
    limits,
    delegations,
    disclosures,
    suppliers,
    lessors: readLessors(recordsDir, files),
    policies: readPolicies(recordsDir, files),
    ledgerLines: count?.n ?? 0,
    recordFiles: files,
  };
}

/** A delegation to `personId` covering `day` (YYYY-MM-DD), `source`, and `amount` (respecting scope & ceiling), if any. */
export function delegationOn(
  f: Facts,
  personId: string,
  day: string,
  source?: string,
  amount?: number,
): Delegation | null {
  return (
    f.delegations.find(
      (d) =>
        d.to === personId &&
        delegationCovers({ validFrom: d.valid_from, validTo: d.valid_to, scope: d.scope }, day, source, amount),
    ) ?? null
  );
}

export function policy(f: Facts, doc: string, label: RegExp): PolicyRule | null {
  return f.policies.find((p) => p.doc === doc && label.test(p.label)) ?? null;
}
