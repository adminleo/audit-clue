/** Display formatting for the workbench: money and counts with equal-width digits, totals always given. */
const int = new Intl.NumberFormat("en-US");
const cents = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const n = (v: number) => int.format(v);
export const of = (x: number, total: number) => `${int.format(x)} of ${int.format(total)}`;
export const money = (v: string | number) => cents.format(Number(v));

/** "$157,372" or "$26.1M" */
export function usd(v: string | number): string {
  const x = Number(v);
  const abs = Math.abs(x);
  const sign = x < 0 ? "−" : "";
  return abs >= 1e6 ? `${sign}$${(abs / 1e6).toFixed(1)}M` : `${sign}$${int.format(Math.round(abs))}`;
}

export const when = (iso: string, withSeconds = false) =>
  new Date(iso).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: withSeconds ? "2-digit" : undefined,
  });

export const cap = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);
