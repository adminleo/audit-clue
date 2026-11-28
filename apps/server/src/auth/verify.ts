/**
 * Second factor via Vonage Verify v2. One request runs a fallback workflow (default SMS only), e.g.
 * WhatsApp tap-to-approve → SMS code → voice call; each step waits `channel_timeout` seconds before the next.
 * A mock exists for local development only.
 */
import { createSign, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";

const VERIFY_URL = "https://api.nexmo.com/v2/verify";

/** Workflow channels we send to a phone number (Vonage Verify v2 channel names). */
export const CHANNELS = ["whatsapp_interactive", "whatsapp", "sms", "voice"] as const;
export type Channel = (typeof CHANNELS)[number];

export interface Verifier {
  /** The configured fallback chain, first channel first. */
  readonly workflow: readonly Channel[];
  readonly mock: boolean;
  start(phone: string): Promise<string>;
  check(requestId: string, code: string): Promise<boolean>;
}

/** `VONAGE_WORKFLOW=whatsapp_interactive,sms,voice` → validated chain (max. 3 steps, Vonage's limit). */
export function parseWorkflow(value: string | undefined): Channel[] {
  const steps = (value ?? "sms")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (!steps.length) return ["sms"];
  for (const s of steps)
    if (!CHANNELS.includes(s as Channel))
      throw new Error(`VONAGE_WORKFLOW: unknown channel ${s} (${CHANNELS.join(", ")})`);
  if (steps.length > 3) throw new Error("VONAGE_WORKFLOW: at most 3 channels");
  if (new Set(steps).size !== steps.length) throw new Error("VONAGE_WORKFLOW: a channel appears twice");
  return steps as Channel[];
}

const b64url = (s: string | Buffer) => Buffer.from(s).toString("base64url");

/** RS256 application JWT for Vonage APIs (application ID + private key). */
export function applicationJwt(applicationId: string, privateKey: string, nowS = Math.floor(Date.now() / 1000)) {
  const head = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const body = b64url(JSON.stringify({ application_id: applicationId, iat: nowS, exp: nowS + 300, jti: randomUUID() }));
  const sig = createSign("RSA-SHA256").update(`${head}.${body}`).sign(privateKey);
  return `${head}.${body}.${b64url(sig)}`;
}

type VonageAuth = { basic: { key: string; secret: string } } | { jwt: { applicationId: string; privateKey: string } };

export class VonageVerify implements Verifier {
  readonly mock = false;
  constructor(
    private readonly auth: VonageAuth,
    readonly workflow: readonly Channel[] = ["sms"],
    private readonly opts: { brand?: string; channelTimeout?: number; whatsappFrom?: string } = {},
  ) {}

  private header() {
    if ("jwt" in this.auth) return "Bearer " + applicationJwt(this.auth.jwt.applicationId, this.auth.jwt.privateKey);
    return "Basic " + Buffer.from(`${this.auth.basic.key}:${this.auth.basic.secret}`).toString("base64");
  }

  async start(phone: string) {
    const to = phone.replace(/^\+/, "");
    const res = await fetch(VERIFY_URL, {
      method: "POST",
      headers: { Authorization: this.header(), "Content-Type": "application/json" },
      body: JSON.stringify({
        brand: this.opts.brand ?? "Audit Clue",
        code_length: 6,
        channel_timeout: this.opts.channelTimeout ?? 60,
        workflow: this.workflow.map((channel) =>
          channel === "whatsapp" && this.opts.whatsappFrom
            ? { channel, to, from: this.opts.whatsappFrom }
            : { channel, to },
        ),
      }),
    });
    if (!res.ok) throw new Error(`verify start failed: HTTP ${res.status}`);
    return ((await res.json()) as { request_id: string }).request_id;
  }

  async check(requestId: string, code: string) {
    const res = await fetch(`${VERIFY_URL}/${encodeURIComponent(requestId)}`, {
      method: "POST",
      headers: { Authorization: this.header(), "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
    });
    return res.ok && ((await res.json()) as { status?: string }).status === "completed";
  }
}

/** Local development only: the code goes to the server log, never anywhere else; a tap is simulated by a route. */
export class MockVerify implements Verifier {
  readonly mock = true;
  private readonly codes = new Map<string, string>();
  constructor(readonly workflow: readonly Channel[] = ["sms"]) {}

  async start(phone: string) {
    const id = "mock-" + crypto.randomUUID();
    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    this.codes.set(id, code);
    console.log(`[mock 2FA] code for •••${phone.slice(-3)}: ${code} (workflow ${this.workflow.join(" → ")})`);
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
  const workflow = parseWorkflow(env.VONAGE_WORKFLOW);
  if (env.VONAGE_MODE === "mock") {
    if ((env.AUDIT_CLUE_ENV ?? "local") !== "local")
      throw new Error("VONAGE_MODE=mock is only allowed with AUDIT_CLUE_ENV=local");
    return new MockVerify(workflow);
  }
  const opts = {
    brand: env.VONAGE_BRAND,
    channelTimeout: env.VONAGE_CHANNEL_TIMEOUT ? Number(env.VONAGE_CHANNEL_TIMEOUT) : undefined,
    whatsappFrom: env.VONAGE_WHATSAPP_FROM,
  };
  // Vonage: Basic auth for synchronous calls; asynchronous flows with callbacks (tap-to-approve) use an application JWT.
  if (env.VONAGE_APPLICATION_ID && env.VONAGE_PRIVATE_KEY_PATH) {
    const privateKey = readFileSync(env.VONAGE_PRIVATE_KEY_PATH, "utf8");
    return new VonageVerify({ jwt: { applicationId: env.VONAGE_APPLICATION_ID, privateKey } }, workflow, opts);
  }
  if (workflow.includes("whatsapp_interactive"))
    throw new Error("whatsapp_interactive needs VONAGE_APPLICATION_ID and VONAGE_PRIVATE_KEY_PATH (callbacks)");
  if (!env.VONAGE_API_KEY || !env.VONAGE_API_SECRET) throw new Error("VONAGE_API_KEY / VONAGE_API_SECRET missing");
  return new VonageVerify({ basic: { key: env.VONAGE_API_KEY, secret: env.VONAGE_API_SECRET } }, workflow, opts);
}
