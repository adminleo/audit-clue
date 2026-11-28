/**
 * Verbatim quote gate (from #6, Julius Stoerk). A quote counts only if it appears in the document text, compared with
 * whitespace and case normalised (PDF line breaks). Unverified quotes keep at most 0.3 confidence, so they can never
 * prove a lead on their own. Rules and Gemini extraction both pass through it.
 */

/** Lower case, runs of whitespace as one space, trimmed. */
export const normalizeQuote = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

/** Highest confidence an unverified quote may keep. */
export const UNVERIFIED_MAX = 0.3;

export function verifyQuote(
  quote: string,
  documentText: string,
  proposedConfidence: number,
): { verified: boolean; confidence: number } {
  const needle = normalizeQuote(quote);
  const verified = needle.length > 0 && normalizeQuote(documentText).includes(needle);
  const clamped = Math.max(0, Math.min(1, proposedConfidence));
  return { verified, confidence: verified ? clamped : Math.min(clamped, UNVERIFIED_MAX) };
}
