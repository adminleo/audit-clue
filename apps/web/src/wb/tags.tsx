/**
 * Warning-sign tags (criteria.ts), coloured by what kind of thing they measure. The colours stay clear of the
 * workbench's reserved meanings: red is concluded fraud, green checked, amber an open question.
 */
import type { PersonFlag } from "@audit-clue/contracts";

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
    chip: "border-blue-200 bg-blue-50 text-blue-800",
    dot: "bg-blue-600",
  },
  payments: {
    label: "Payees and payments",
    short: "Payments",
    chip: "border-violet-200 bg-violet-50 text-violet-800",
    dot: "bg-violet-600",
  },
  people: {
    label: "Pay and claims",
    short: "Pay & claims",
    chip: "border-cyan-200 bg-cyan-50 text-cyan-800",
    dot: "bg-cyan-600",
  },
  books: {
    label: "Revenue and assets",
    short: "Revenue & assets",
    chip: "border-fuchsia-200 bg-fuchsia-50 text-fuchsia-800",
    dot: "bg-fuchsia-600",
  },
  proof: { label: "Proof from documents", short: "Proof", chip: "border-ink bg-ink text-white", dot: "bg-ink" },
};

/** One warning sign. Context signs (they never count toward "detected") are grey and dashed. */
export function CriterionTag({ flag }: { flag: PersonFlag }) {
  const kind = KIND_OF[flag.criterion];
  const look = !flag.counts
    ? "border-dashed border-line-2 bg-transparent text-muted"
    : kind
      ? KINDS[kind].chip
      : "border-line-2 bg-panel text-ink-2";
  const what = flag.counts ? (kind ? KINDS[kind].label : "Warning sign") : "Context, not counted";
  return (
    <span
      title={`${what}: ${flag.titles.join(" · ")}`}
      className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[12px] font-medium leading-none ${look}`}
    >
      {flag.tag}
    </span>
  );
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
