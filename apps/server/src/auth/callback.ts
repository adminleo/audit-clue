/**
 * Vonage Verify v2 callbacks (Application settings → Verify → status URL). Vonage signs every webhook with a JWT in
 * `Authorization: Bearer …`: HS256 with the account's signature secret, claims `iat`, `jti`, `iss`, `api_key`,
 * `payload_hash` (SHA-256 of the body). We check signature, issuer, age and payload hash, then read the event.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

/** Accept callbacks signed at most this long ago (Vonage retries are re-signed). */
export const CALLBACK_MAX_AGE_S = 5 * 60;

/** Events callback (`type: "event"`, one per channel attempt) or request status summary (`type: "summary"`). */
export const VerifyCallback = z.object({
  request_id: z.string().min(1),
  type: z.enum(["event", "summary"]).optional(),
  channel: z.string().optional(),
  status: z.string(),
});
export type VerifyCallback = z.infer<typeof VerifyCallback>;

export type CallbackOutcome = "approved" | "rejected" | "failed" | "expired" | null;

function decode<T>(part: string): T {
  return JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as T;
}

/** Throws unless `authorization` is a valid Vonage webhook JWT for exactly this body. */
export function verifySignedCallback(
  authorization: string | null,
  body: string,
  secret: string,
  nowS = Math.floor(Date.now() / 1000),
) {
  const token = authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) throw new Error("missing bearer token");
  const [head, payload, sig] = token.split(".");
  if (!head || !payload || !sig) throw new Error("malformed token");
  if (decode<{ alg?: string }>(head).alg !== "HS256") throw new Error("unexpected alg");
  const expected = createHmac("sha256", secret).update(`${head}.${payload}`).digest();
  const given = Buffer.from(sig, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new Error("bad signature");
  const claims = decode<{ iat?: number; iss?: string; payload_hash?: string }>(payload);
  if (claims.iss !== undefined && claims.iss !== "Vonage") throw new Error("unexpected issuer");
  if (typeof claims.iat !== "number" || Math.abs(nowS - claims.iat) > CALLBACK_MAX_AGE_S)
    throw new Error("stale token");
  const hash = createHash("sha256").update(body).digest("hex");
  // Required: the signature covers only the claims, so without the hash a signed token could carry another body.
  if (claims.payload_hash?.toLowerCase() !== hash) throw new Error("payload hash mismatch");
}

/**
 * What a callback means for our challenge. A completed event (the user tapped "yes" in WhatsApp, or a code was
 * checked) or a completed summary approves; `user_rejected` (tapped "no") rejects; a failed channel attempt just
 * hands over to the next channel, so only the summary's failed/expired ends the request.
 */
export function outcome(cb: VerifyCallback): CallbackOutcome {
  if (cb.status === "completed") return "approved";
  if (cb.status === "user_rejected") return "rejected";
  if (cb.type === "summary" && (cb.status === "failed" || cb.status === "expired")) return cb.status;
  return null;
}
