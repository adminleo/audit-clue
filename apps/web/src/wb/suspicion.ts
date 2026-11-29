/**
 * The Analyst list's order and its Suspicion column: Gemini rates every suspect 1–100 from the audit's facts
 * (`GET /api/wb/suspicion`, server-local: apps/server/src/llm/suspicion.ts). The ratings stream in, most suspicious
 * first; the list shows each person as their rating lands, sorted by it, as five dots plus the number. Without
 * Gemini, or if it fails, the rule-based order stays.
 * Also here: which cases this browser has opened, so the list can tint rows already viewed.
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import { z } from "zod";
import { api } from "../api.ts";

export const SuspicionScore = z.object({ person_id: z.string(), score: z.number(), reason: z.string() });
export type SuspicionScore = z.infer<typeof SuspicionScore>;
export const SuspicionResponse = z.object({
  status: z.enum(["ready", "working", "off", "failed"]),
  model: z.string().nullable(),
  generated_at: z.string().nullable(),
  error: z.string().optional(),
  /** How many suspects are being rated (the rows still to come = total − scores). */
  total: z.number().default(0),
  scores: z.array(SuspicionScore),
});
export type SuspicionResponse = z.infer<typeof SuspicionResponse>;

/** Polls while the rating is being worked out; stops once it is ready, off or failed. */
export function useSuspicion(enabled: boolean): SuspicionResponse | null {
  const [data, setData] = useState<SuspicionResponse | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () =>
      api("/api/wb/suspicion", SuspicionResponse).then(
        (r) => {
          if (!live) return;
          setData(r);
          // Ratings stream in: poll briskly so each row lands soon after Gemini gives it.
          if (r.status === "working") timer = setTimeout(load, 1000);
        },
        (e: Error) =>
          live &&
          setData({ status: "failed", model: null, generated_at: null, error: e.message, total: 0, scores: [] }),
      );
    void load();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [enabled]);
  return data;
}

/** Most suspicious first. People without a rating keep their rule-based order, after the rated ones. */
export function bySuspicion<T extends { personId: string }>(people: readonly T[], scores: ReadonlyMap<string, number>) {
  return people
    .map((p, i) => ({ p, i, s: scores.get(p.personId) }))
    .sort((a, b) => (b.s ?? -1) - (a.s ?? -1) || a.i - b.i)
    .map((x) => x.p);
}

/** 1–100 as five dots: 1–20 one dot … 81–100 five. */
export const dotsOf = (score: number) => Math.min(5, Math.max(1, Math.ceil(score / 20)));

// ---- viewed cases ---------------------------------------------------------------------------------------

const VIEWED_KEY = "audit-clue:viewed-cases";
let viewed: ReadonlySet<string> = readViewed();
const listeners = new Set<() => void>();

function readViewed(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(VIEWED_KEY) ?? "[]") as string[]);
  } catch {
    return new Set();
  }
}

/** Called when a case page opens. */
export function markViewed(caseId: string) {
  if (viewed.has(caseId)) return;
  viewed = new Set([...viewed, caseId]);
  try {
    localStorage.setItem(VIEWED_KEY, JSON.stringify([...viewed]));
  } catch {
    // storage blocked: the tint still holds for this page
  }
  listeners.forEach((l) => l());
}

export function useViewedCases(): ReadonlySet<string> {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => viewed,
  );
}
