import { REQUESTS, type TestId } from "./figures.ts";

export type Scope = "all" | TestId;

/**
 * Audit Clue's suggested requests for a scope, taken in order of new cases settled per unit until every case is
 * settled or the budget runs out. A request that settles nothing new is never bought.
 */
export function settle(scope: Scope, budget = Number.POSITIVE_INFINITY) {
  const reqs = REQUESTS.filter(([id]) => scope === "all" || id === scope).map(([, units, cases]) => ({ units, cases }));
  const cases = new Set(reqs.flatMap((r) => r.cases)).size;
  const settled = new Set<number>();
  const left = [...reqs];
  let spent = 0;
  for (;;) {
    let best = -1;
    let bestRate = 0;
    left.forEach((r, i) => {
      const fresh = r.cases.filter((c) => !settled.has(c)).length;
      const rate = fresh / r.units;
      if (spent + r.units <= budget && fresh > 0 && rate > bestRate) [best, bestRate] = [i, rate];
    });
    if (best < 0) break;
    const [r] = left.splice(best, 1);
    spent += r!.units;
    r!.cases.forEach((c) => settled.add(c));
  }
  return { cases, settled: settled.size, spent };
}
