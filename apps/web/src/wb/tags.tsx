/**
 * Warning-sign tags (criteria.ts), coloured by what kind of thing they measure. The colours stay clear of the
 * workbench's reserved meanings: red is concluded fraud, green checked, amber an open question.
 */
import { CRITERIA, type PersonFlag } from "@audit-clue/contracts";

type Kind = "controls" | "payments" | "people" | "books" | "proof";

const KIND_OF: Record<string, Kind> = {
  "self-approved": "controls",
  "over-limit": "controls",
  "forged-approval": "controls",
  "match-bypassed": "controls",
  "off-cycle-payment": "controls",
  "split-lines": "controls",
  "off-list-payee": "payments",
  "paid-twice": "payments",
  "split-invoices": "payments",
  "price-drift": "payments",
  "pay-spike": "people",
  "ghost-hire": "people",
  "claims-under-limit": "people",
  "revenue-timing": "books",
  "stock-write-off": "books",
  capitalised: "books",
  "named-in-documents": "proof",
};

const KINDS: Record<Kind, { label: string; short: string; chip: string; dot: string }> = {
  controls: {
    label: "Approval controls",
    short: "Controls",
    chip: "border-blue-300 bg-blue-100 text-blue-900",
    dot: "bg-blue-600",
  },
  payments: {
    label: "Payees and payments",
    short: "Payments",
    chip: "border-violet-300 bg-violet-100 text-violet-900",
    dot: "bg-violet-600",
  },
  people: {
    label: "Pay and claims",
    short: "Pay & claims",
    chip: "border-cyan-300 bg-cyan-100 text-cyan-900",
    dot: "bg-cyan-600",
  },
  books: {
    label: "Revenue and assets",
    short: "Revenue & assets",
    chip: "border-fuchsia-300 bg-fuchsia-100 text-fuchsia-900",
    dot: "bg-fuchsia-600",
  },
  proof: { label: "Proof from documents", short: "Proof", chip: "border-ink bg-ink text-white", dot: "bg-ink" },
};

// Practice submissions and the synthetic generator supply explanation labels without criterion IDs.
const EXPLANATION_KINDS = new Map<string, Kind>([
  ["Self-approved outside delegation", "controls"],
  ["Split just under approval limit", "controls"],
  ["Three-way match bypass", "controls"],
  ["Altered invoice numbers", "payments"],
  ["Bank redirect", "payments"],
  ["Duplicate supplier payments", "payments"],
  ["Fast payment", "payments"],
  ["Manual wire diversion", "payments"],
  ["Shared bank account", "payments"],
  ["Undeclared supplier link", "payments"],
  ["Duplicate payment", "payments"],
  ["Phantom goods and payments", "payments"],
  ["Split purchases", "payments"],
  ["Unauthorized wire", "payments"],
  ["Undisclosed supplier", "payments"],
  ["Expense overclaiming", "people"],
  ["Ghost employee payroll", "people"],
  ["Personal payroll account", "people"],
  ["Receipt mismatch", "people"],
  ["Unauthorized HR record", "people"],
  ["Ghost payroll", "people"],
  ["Inflated expenses", "people"],
  ["Payroll diversion", "people"],
  ["Post-close credit notes", "books"],
  ["Year-end revenue cutoff", "books"],
  ["Capitalized operating costs", "books"],
  ["Premature revenue", "books"],
]);
const CRITERION_BY_TAG = new Map(Object.values(CRITERIA).map((criterion) => [criterion.tag, criterion]));
const CONTEXT = { label: "Context, not counted", chip: "border-dashed border-line-2 bg-transparent text-muted" };
const UNCLASSIFIED = { label: "Uncategorized", chip: "border-line-2 bg-panel text-ink-2" };

function criterionStyle(id: string, counts: boolean) {
  if (!counts) return CONTEXT;
  const kind = KIND_OF[id];
  return (kind && KINDS[kind]) ?? UNCLASSIFIED;
}

function TagChip({ label, chip, title }: { label: string; chip: string; title: string }) {
  return (
    <span
      title={title}
      className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[12px] font-medium leading-none ${chip}`}
    >
      {label}
    </span>
  );
}

/** One warning sign. Context signs (they never count toward "detected") are grey and dashed. */
export function CriterionTag({ flag }: { flag: PersonFlag }) {
  const style = criterionStyle(flag.criterion, flag.counts);
  return <TagChip label={flag.tag} chip={style.chip} title={`${style.label}: ${flag.titles.join(" · ")}`} />;
}

/** Practice, synthetic and Admin results supply display text. Keep the original label visible. */
export function ExplanationTag({ label }: { label: string }) {
  const criterion = CRITERION_BY_TAG.get(label);
  const kind = EXPLANATION_KINDS.get(label);
  const style = criterion ? criterionStyle(criterion.id, criterion.counts) : ((kind && KINDS[kind]) ?? UNCLASSIFIED);
  return <TagChip label={label} chip={style.chip} title={style.label} />;
}

/** The colour key, for a column header. */
export function TagLegend() {
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1 font-normal">
      {(Object.keys(KINDS) as Kind[]).map((k) => (
        <span key={k} className="inline-flex items-center gap-1.5">
          <span className={`h-2 w-2 rounded-full ${KINDS[k].dot}`} />
          {KINDS[k].short}
        </span>
      ))}
      <span className="inline-flex items-center gap-1.5">
        <span className="h-2 w-2 rounded-full border border-dashed border-faint" />
        Context
      </span>
    </span>
  );
}
