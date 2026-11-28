/**
 * Brute-force and cost limits for the auth routes. In memory: one server instance (deploy/), and a restart is not
 * something an attacker can trigger. Sliding windows: a key is limited while `limit` hits fall inside `windowMs`.
 */

/** Per client IP on login, code checks, passkey login and signup. */
export const IP_LIMIT = { limit: 20, windowMs: 60 * 1000 };
/** Failed first-factor attempts (password) per email before that email is locked for the window. */
export const ACCOUNT_LIMIT = { limit: 5, windowMs: 15 * 60 * 1000 };
/** Vonage Verify requests (SMS/WhatsApp/voice cost money and can bomb a phone) per user. */
export const VERIFY_START_LIMIT = { limit: 5, windowMs: 60 * 60 * 1000 };

export class SlidingWindow {
  private readonly hits = new Map<string, number[]>();
  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
  ) {}

  private recent(key: string, now: number) {
    const kept = (this.hits.get(key) ?? []).filter((t) => t > now - this.windowMs);
    if (kept.length) this.hits.set(key, kept);
    else this.hits.delete(key);
    return kept;
  }

  /** Whether `key` is at its limit, without counting. */
  blocked(key: string, now = Date.now()) {
    return this.recent(key, now).length >= this.limit;
  }

  /** Counts one hit; false if the key was already at its limit (the hit is then not counted). */
  hit(key: string, now = Date.now()) {
    const kept = this.recent(key, now);
    if (kept.length >= this.limit) return false;
    kept.push(now);
    this.hits.set(key, kept);
    return true;
  }

  reset(key: string) {
    this.hits.delete(key);
  }
}
