const integer = new Intl.NumberFormat("en-US");
const currency = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** 107930 → "107,930". */
export const count = (n: number) => integer.format(n);

/** Decimal string from the API ("2524.28") → "2,524.28". Display only; never compute with the result. */
export const money = (decimal: string | number) => currency.format(Number(decimal));

/** A round axis step that gives about `ticks` gridlines up to `max`. */
export function niceStep(max: number, ticks = 4): number {
  const raw = Math.max(max, 1) / ticks;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].find((m) => m * magnitude >= raw) ?? 10;
  return step * magnitude;
}
