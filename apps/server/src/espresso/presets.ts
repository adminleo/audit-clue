/**
 * Figures built from this dataset's own data. The server writes each request from chDB, so the
 * figures in the request are the ledger's, never the model's guesses (SCOPE: deterministic first).
 */
import type { Db } from "../db.ts";
import type { Store } from "../store.ts";

export type PresetSpec = {
  preset_id: string;
  title: string;
  description: string;
  /** The request text, or why it can't be drawn yet. */
  build: (db: Db, store: Store) => Promise<{ request: string } | { unavailable: string }>;
};

const PAYMENT_RIGHTS = ["edit payment bank details", "enter supplier invoices", "release payment runs"];
const TOP = 10;

const monthLabel = (ym: string) =>
  new Date(`${ym}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });
const withoutId = (s: string) => s.replace(/\s*\(p-\d+\)/, "");

export const PRESETS: PresetSpec[] = [
  {
    preset_id: "sources",
    title: "Entries by source",
    description: "Which ledgers the entries come from.",
    async build(db) {
      const rows = await db.rows<{ source: string; n: number }>(
        "SELECT toString(source) AS source, toUInt32(uniqExact(tx_id)) AS n FROM ledger GROUP BY source ORDER BY n DESC",
      );
      return {
        request: `donut chart of ledger entries by source: ${rows.map((r) => `${r.source} ${r.n}`).join(", ")}`,
      };
    },
  },
  {
    preset_id: "monthly",
    title: "Entries per month",
    description: "Posting volume over the year; spikes near period end deserve a look.",
    async build(db) {
      const rows = await db.rows<{ month: string; n: number }>(
        `SELECT formatDateTime(toStartOfMonth(posting_date), '%Y-%m') AS month, toUInt32(uniqExact(tx_id)) AS n
         FROM ledger GROUP BY month ORDER BY month`,
      );
      return {
        request: `line chart of ledger entries posted per month: ${rows.map((r) => `${monthLabel(r.month)} ${r.n}`).join(", ")}`,
      };
    },
  },
  {
    preset_id: "top_preparers",
    title: "Top preparers",
    description: `The ${TOP} people who prepared the most entries.`,
    async build(db) {
      const rows = await db.rows<{ name: string; n: number }>(
        `SELECT any(preparer) AS name, toUInt32(uniqExact(tx_id)) AS n FROM ledger
         WHERE preparer_id IS NOT NULL GROUP BY preparer_id ORDER BY n DESC LIMIT {top:UInt32}`,
        { top: TOP },
      );
      return {
        request: `bar chart of ledger entries prepared per person: ${rows.map((r) => `${r.name} ${r.n}`).join(", ")}`,
      };
    },
  },
  {
    preset_id: "self_approval",
    title: "Self-approved lines",
    description: "People who approved ledger lines they prepared themselves.",
    async build(db) {
      const rows = await db.rows<{ name: string; title: string; n: number }>(
        `SELECT any(preparer) AS name, ifNull(any(p.title), '') AS title, toUInt32(count()) AS n
         FROM ledger LEFT JOIN persons AS p ON p.person_id = preparer_id
         WHERE preparer_id IS NOT NULL AND preparer_id = approver_id
         GROUP BY preparer_id ORDER BY n DESC`,
      );
      if (!rows.length) return { unavailable: "No line was approved by the person who prepared it." };
      return {
        request: `bar chart of ledger lines each person both prepared and approved: ${rows
          .map((r) => `${r.name}${r.title ? ` (${r.title})` : ""} ${r.n}`)
          .join(", ")}`,
      };
    },
  },
  {
    preset_id: "finance_org",
    title: "Finance org chart",
    description: "Who reports to whom in Finance, from the staff directory.",
    async build(db) {
      const rows = await db.rows<{ person_id: string; name: string; title: string; manager: string }>(
        `SELECT person_id, name, title, manager FROM persons
         WHERE department = 'Finance'
            OR person_id IN (SELECT manager FROM persons WHERE department = 'Finance')`,
      );
      if (!rows.length) return { unavailable: "No Finance department in the staff directory." };
      const byId = new Map(rows.map((r) => [r.person_id, r]));
      const label = (id: string) => `${byId.get(id)?.name} (${byId.get(id)?.title})`;
      const roots = rows.filter((r) => !byId.has(r.manager)).map((r) => label(r.person_id));
      const teams = rows
        .filter((m) => rows.some((r) => r.manager === m.person_id))
        .map(
          (m) =>
            `under ${m.name}: ${rows
              .filter((r) => r.manager === m.person_id)
              .map((r) => label(r.person_id))
              .join(", ")}`,
        );
      return { request: `org chart of the Finance department: at the top ${roots.join(" and ")}; ${teams.join("; ")}` };
    },
  },
  {
    preset_id: "payment_rights",
    title: "Payment rights overlap",
    description: "Roles holding more than one payment right break segregation of duties.",
    async build(db) {
      const rows = await db.rows<{ right: string; titles: string[] }>(
        `SELECT \`right\`, arraySort(groupUniqArray(title)) AS titles FROM access_rights
         WHERE \`right\` IN {rights:Array(String)} GROUP BY \`right\` ORDER BY \`right\``,
        { rights: PAYMENT_RIGHTS },
      );
      if (rows.length < 2) return { unavailable: "The access-rights listing names fewer than two payment rights." };
      return {
        request: `Venn diagram of which job titles hold each payment right: ${rows
          .map((r) => `${r.right}: ${r.titles.join(", ")}`)
          .join("; ")}`,
      };
    },
  },
  {
    preset_id: "approval_limits",
    title: "Approval limits",
    description: "How much each role may approve, from the authority matrix.",
    async build(db) {
      const rows = await db.rows<{ title: string; approval_limit: string }>(
        "SELECT title, approval_limit FROM authority ORDER BY toFloat64OrZero(approval_limit) DESC, title",
      );
      const limited = rows.filter((r) => Number(r.approval_limit) > 0);
      const unlimited = rows.filter((r) => r.approval_limit.toLowerCase() === "unlimited").map((r) => r.title);
      if (!limited.length) return { unavailable: "The authority matrix has no numeric approval limits." };
      return {
        request: `bar chart of approval limits by role: ${limited
          .map((r) => `${r.title} ${Number(r.approval_limit)}`)
          .join(", ")}${unlimited.length ? `. No limit: ${unlimited.join(", ")}` : ""}`,
      };
    },
  },
  {
    preset_id: "delegations",
    title: "Delegated approval authority",
    description: "Who stood in for whom, and when.",
    async build(db) {
      const rows = await db.rows<{ from: string; to: string; valid_from: string; valid_to: string; scope: string }>(
        "SELECT `from`, `to`, valid_from, valid_to, scope FROM delegations ORDER BY valid_from LIMIT 15",
      );
      if (!rows.length) return { unavailable: "The delegations register is empty." };
      return {
        request: `Gantt chart of delegated approval authority: ${rows
          .map((r) => `${withoutId(r.from)} to ${withoutId(r.to)} (${r.scope}) from ${r.valid_from} to ${r.valid_to}`)
          .join("; ")}`,
      };
    },
  },
  {
    preset_id: "disclosures",
    title: "Declared outside interests",
    description: "The disclosures register: the innocent look-alikes.",
    async build(db) {
      const rows = await db.rows<{ filed_on: string; employee: string; nature: string }>(
        "SELECT filed_on, employee, nature FROM disclosures ORDER BY filed_on",
      );
      if (!rows.length) return { unavailable: "Nobody declared an outside interest." };
      return {
        request: `timeline of declared outside interests: ${rows
          .map((r) => `${r.filed_on} ${withoutId(r.employee)}, ${r.nature}`)
          .join("; ")}`,
      };
    },
  },
  {
    preset_id: "leads_by_status",
    title: "Leads by status",
    description: "How far the detectors' leads have got.",
    async build(_db, store) {
      const leads = store.leads();
      if (!leads.length) return { unavailable: "No leads yet: detectors write them to state/<dataset>/leads.json." };
      const counts = ["open", "suspect", "proven", "cleared"].map(
        (s) => `${s} ${leads.filter((l) => l.status === s).length}`,
      );
      return { request: `bar chart of audit leads by status: ${counts.join(", ")}` };
    },
  },
  {
    preset_id: "lead_lifecycle",
    title: "From lead to accusation",
    description: "Our own process, as CONTRACTS.md defines it.",
    async build() {
      return {
        request:
          "flowchart of how an audit lead becomes an accusation: detectors open a lead from the free ledger data; " +
          "request documents for its top candidate entries; any refuting document clears the lead; " +
          "one supporting document makes it suspect; two independent supporting documents and nothing refuting make it proven; " +
          "a proven lead becomes an accusation draft that cites entries and documents; " +
          "a human approves with password and Vonage code, and on the Final also types Freigeben; then the accusation is sent",
      };
    },
  },
  {
    preset_id: "fraud_patterns",
    title: "Ways the books get cooked",
    description: "The pattern list the detectors hunt for (SCOPE.md §4).",
    async build() {
      return {
        request:
          "mind map of ways the books get cooked: " +
          "purchasing: supplier owned by an employee, invoice paid twice, supplier nobody can find, split purchases under a limit, price drift for one supplier; " +
          "people costs: inflated expense claims, ghost employee; " +
          "revenue: revenue in the wrong period, fake sales funded by the company; " +
          "stock and assets: stock quietly disappearing, stock counted but not there, costs capitalised as assets; " +
          "reporting: window dressing to hit a target; " +
          "not fraud: honest mistakes that were caught and reversed",
      };
    },
  },
];
