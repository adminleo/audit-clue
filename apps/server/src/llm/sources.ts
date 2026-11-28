/**
 * Source checking for "ask the case": a sentence survives only with at least one source that
 * actually appeared in our own tool results (tx_id, document_id + verbatim quote, or zip_path).
 */
import { z } from "zod";
import { TX_PATTERN } from "@audit-clue/contracts";

export const Source = z.union([
  z.object({ tx_id: z.string() }),
  z.object({ document_id: z.string(), quote: z.string() }),
  z.object({ zip_path: z.string() }),
]);
export type Source = z.infer<typeof Source>;

export const Sentence = z.object({ text: z.string(), sources: z.array(Source) });
export type Sentence = z.infer<typeof Sentence>;

/** What Gemini must return in the final step (structured output). */
export const AnswerDraft = z.object({ sentences: z.array(Sentence) });

const TX_GLOBAL = new RegExp(TX_PATTERN.source.slice(1, -1), "g");
const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

/** IDs, paths and document texts seen in tool results during one question. */
export class Seen {
  readonly txIds = new Set<string>();
  readonly zipPaths = new Set<string>();
  /** document_id → normalised text of every object that carries that document_id. */
  readonly docText = new Map<string, string>();

  add(value: unknown): void {
    if (typeof value === "string") {
      for (const m of value.matchAll(TX_GLOBAL)) this.txIds.add(m[0]);
      return;
    }
    if (Array.isArray(value)) {
      for (const v of value) this.add(v);
      return;
    }
    if (!value || typeof value !== "object") return;
    const obj = value as Record<string, unknown>;
    for (const [k, v] of Object.entries(obj)) {
      if ((k === "zip_path" || k === "zip_paths") && v) {
        for (const p of [v].flat()) if (typeof p === "string") this.zipPaths.add(p);
      }
      if (k === "document_ids" && Array.isArray(v)) {
        for (const d of v) if (typeof d === "string" && !this.docText.has(d)) this.docText.set(d, "");
      }
      this.add(v);
    }
    if (typeof obj.document_id === "string") {
      const strings = Object.values(obj).filter((v): v is string => typeof v === "string");
      const prev = this.docText.get(obj.document_id) ?? "";
      this.docText.set(obj.document_id, `${prev} ${norm(strings.join(" "))}`);
    }
  }

  verifies(s: Source): boolean {
    if ("tx_id" in s) return this.txIds.has(s.tx_id);
    if ("zip_path" in s) return this.zipPaths.has(s.zip_path);
    const text = this.docText.get(s.document_id);
    const quote = norm(s.quote);
    return text !== undefined && quote.length >= 8 && text.includes(quote);
  }
}

export type Checked = { sentences: Sentence[]; dropped: number };

/** Keeps only verified sources and drops every sentence left without one. */
export function keepSourced(sentences: Sentence[], seen: Seen): Checked {
  const kept = sentences
    .map((s) => ({ text: s.text.trim(), sources: s.sources.filter((src) => seen.verifies(src)) }))
    .filter((s) => s.text && s.sources.length > 0);
  return { sentences: kept, dropped: sentences.length - kept.length };
}
