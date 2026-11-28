/**
 * Every auditor action, append-only at state/{dataset}/decisions.jsonl: a decision line, and an undo line that
 * points back at it. Nothing is ever rewritten, so the log replays exactly what happened and who did it.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";
import { WbActor, WbDecision, type WbDecided, type WbDecisionBody, type WbTarget } from "@audit-clue/contracts";

const UndoLine = z.object({ undo: z.string(), by: WbActor, at: z.string(), reason: z.string().nullable() });

/** Actions that cannot be taken back (sending a request spends units). */
const FINAL_ACTIONS = new Set(["send"]);

export class Decisions {
  constructor(private readonly path: string) {
    mkdirSync(dirname(path), { recursive: true });
  }

  /** Every decision in order, undone ones included (with `undone` set). */
  all(): WbDecision[] {
    if (!existsSync(this.path)) return [];
    const decisions = new Map<string, WbDecision>();
    for (const line of readFileSync(this.path, "utf8").split("\n")) {
      if (!line.trim()) continue;
      const raw = JSON.parse(line);
      if ("undo" in raw) {
        const u = UndoLine.parse(raw);
        const d = decisions.get(u.undo);
        if (d) decisions.set(u.undo, { ...d, undone: { by: u.by, at: u.at, reason: u.reason } });
      } else {
        const d = WbDecision.parse(raw);
        decisions.set(d.decision_id, d);
      }
    }
    return [...decisions.values()];
  }

  /** Decisions still in force. */
  live(): WbDecision[] {
    return this.all().filter((d) => !d.undone);
  }

  /** The latest live decision on a target, optionally only among `actions`. */
  latest(target: WbTarget, actions?: readonly string[], live = this.live()): WbDecision | null {
    for (let i = live.length - 1; i >= 0; i--) {
      const d = live[i]!;
      if (d.target.kind === target.kind && d.target.id === target.id && (!actions || actions.includes(d.action)))
        return d;
    }
    return null;
  }

  add(body: WbDecisionBody, by: z.infer<typeof WbActor>): WbDecision {
    const decision: WbDecision = {
      decision_id: `d-${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 6)}`,
      target: body.target,
      action: body.action,
      reason: body.reason,
      value: body.value,
      by,
      at: new Date().toISOString(),
      undone: null,
    };
    appendFileSync(this.path, JSON.stringify(WbDecision.parse(decision)) + "\n");
    return decision;
  }

  undo(decisionId: string, by: z.infer<typeof WbActor>, reason: string | null): WbDecision {
    const d = this.all().find((x) => x.decision_id === decisionId);
    if (!d) throw new Error(`no decision ${decisionId}`);
    if (d.undone) throw new Error(`decision ${decisionId} was already undone`);
    if (FINAL_ACTIONS.has(d.action)) throw new Error(`"${d.action}" cannot be undone`);
    const at = new Date().toISOString();
    appendFileSync(this.path, JSON.stringify({ undo: decisionId, by, at, reason }) + "\n");
    return { ...d, undone: { by, at, reason } };
  }
}

/** The solid-state marker for a decided item (who and when), or null for an AI draft. */
export function decided(d: WbDecision | null): WbDecided | null {
  return d && { decision_id: d.decision_id, action: d.action, by: d.by.name, at: d.at, reason: d.reason };
}
