/** Second factor via Vonage Verify v2 (SMS). A mock exists for local development only. */
import { randomInt, timingSafeEqual } from "node:crypto";

const VERIFY_URL = "https://api.nexmo.com/v2/verify";

export interface Verifier {
  start(phone: string): Promise<string>;
  check(requestId: string, code: string): Promise<boolean>;
}

export class VonageVerify implements Verifier {
  private readonly auth: string;
  constructor(
    key: string,
    secret: string,
    private readonly brand = "Audit Clue",
  ) {
    this.auth = "Basic " + Buffer.from(`${key}:${secret}`).toString("base64");
  }

  async start(phone: string) {
    const res = await fetch(VERIFY_URL, {
      method: "POST",
      headers: { Authorization: this.auth, "Content-Type": "application/json" },
      body: JSON.stringify({
        brand: this.brand,
        code_length: 6,
        workflow: [{ channel: "sms", to: phone.replace(/^\+/, "") }],
      }),
    });
    if (!res.ok) throw new Error(`verify start failed: HTTP ${res.status}`);
    return ((await res.json()) as { request_id: string }).request_id;
  }

  async check(requestId: string, code: string) {
    const res = await fetch(`${VERIFY_URL}/${encodeURIComponent(requestId)}`, {
      method: "POST",
      headers: { Authorization: this.auth, "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
    });
    return res.ok && ((await res.json()) as { status?: string }).status === "completed";
  }
}

/** Local development only: the code goes to the server log, never anywhere else. */
export class MockVerify implements Verifier {
  private readonly codes = new Map<string, string>();

  async start(phone: string) {
    const id = "mock-" + crypto.randomUUID();
    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    this.codes.set(id, code);
    console.log(`[mock 2FA] code for •••${phone.slice(-3)}: ${code}`);
    return id;
  }

  async check(requestId: string, code: string) {
    const expected = this.codes.get(requestId);
    const ok =
      !!expected && expected.length === code.length && timingSafeEqual(Buffer.from(expected), Buffer.from(code));
    if (ok) this.codes.delete(requestId);
    return ok;
  }
}

export function verifierFromEnv(env: Record<string, string | undefined> = Bun.env): Verifier {
  if (env.VONAGE_MODE === "mock") {
    if ((env.AUDIT_CLUE_ENV ?? "local") !== "local")
      throw new Error("VONAGE_MODE=mock is only allowed with AUDIT_CLUE_ENV=local");
    return new MockVerify();
  }
  if (!env.VONAGE_API_KEY || !env.VONAGE_API_SECRET) throw new Error("VONAGE_API_KEY / VONAGE_API_SECRET missing");
  return new VonageVerify(env.VONAGE_API_KEY, env.VONAGE_API_SECRET, env.VONAGE_BRAND);
}
