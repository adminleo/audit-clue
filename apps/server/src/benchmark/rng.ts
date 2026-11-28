/** Deterministic seeded PRNG (Mulberry32) and date utilities for reproducible synthetic companies. */

export class SeededRng {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0;
  }

  /** Uniform float in [0, 1). */
  next(): number {
    this.state = (this.state + 0x6d2b79f5) | 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  int(min: number, maxInclusive: number): number {
    return min + Math.floor(this.next() * (maxInclusive - min + 1));
  }

  float(min: number, max: number, decimals = 2): number {
    const val = min + this.next() * (max - min);
    const factor = 10 ** decimals;
    return Math.round(val * factor) / factor;
  }

  pick<T>(items: readonly T[]): T {
    if (!items.length) throw new Error("cannot pick from empty array");
    return items[this.int(0, items.length - 1)]!;
  }

  digits(len: number): string {
    let out = "";
    for (let i = 0; i < len; i++) out += String(this.int(0, 9));
    return out;
  }
}

/** Adds `days` calendar days to an ISO YYYY-MM-DD date string (UTC). */
export function addDays(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d! + days));
  return dt.toISOString().slice(0, 10);
}

/** First day of a 12-month fiscal year ending on `fiscalYearEnd` (YYYY-MM-DD). */
export function fiscalYearStart(fiscalYearEnd: string): string {
  const [y, m, d] = fiscalYearEnd.split("-").map(Number);
  const end = new Date(Date.UTC(y!, m! - 1, d!));
  const start = new Date(Date.UTC(end.getUTCFullYear() - 1, end.getUTCMonth(), end.getUTCDate() + 1));
  return start.toISOString().slice(0, 10);
}

/** Formats `2025-03-14` → `2025-03`. */
export const yearMonth = (isoDate: string) => isoDate.slice(0, 7);
