/** Display formatting shared by the workbench answers (the UI shows these strings as they are). */

const int = new Intl.NumberFormat("en-US");
const cents = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** 107930 → "107,930" */
export const n = (v: number) => int.format(v);

/** 2524.28 → "2,524.28" */
export const amount = (v: number) => cents.format(v);

/** 157372.16 → "$157,372"; 26086860 → "$26.1M" (compact from a million). */
export function usd(v: number): string {
  const abs = Math.abs(v);
  const sign = v < 0 ? "−" : "";
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(1)}M`;
  return `${sign}$${int.format(Math.round(abs))}`;
}

/** Money as the contracts carry it: a decimal string. */
export const money = (v: number) => v.toFixed(2);

/** "2026-01-26" → "Jan 2026" */
export const month = (day: string) =>
  new Date(`${day.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString("en-GB", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });

/** "2026-01-26" → "Jan" */
export const monthShort = (day: string) =>
  new Date(`${day.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" });

/** "x of y" with both numbers formatted: the workbench never gives a count without its total. */
export const of = (x: number, y: number) => `${n(x)} of ${n(y)}`;

/** Plural noun for a count: plural(3, "entry", "entries") → "entries". */
export const plural = (k: number, one: string, many = `${one}s`) => (k === 1 ? one : many);

/** Short job titles for card lines. */
const SHORT: Record<string, string> = {
  "account executive": "Account exec",
  "accounts payable specialist": "AP specialist",
  "accounts payable supervisor": "AP supervisor",
  "accounts receivable specialist": "AR specialist",
  "general ledger accountant": "GL accountant",
  "chief financial officer": "CFO",
  "chief executive officer": "CEO",
  "regional sales manager": "Sales manager",
  "payroll administrator": "Payroll admin",
};
export const shortTitle = (title: string) => SHORT[title.toLowerCase()] ?? title;
