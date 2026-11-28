/**
 * Second factor via Vonage Verify v2. One request runs a fallback workflow (default SMS only), e.g.
 * WhatsApp tap-to-approve → SMS code → voice call; each step waits `channel_timeout` seconds before the next.
 * Calls go through the official Vonage Node SDK (@vonage/verify2), which signs every request with an application
 * JWT: a Vonage application ID and its private key. A mock exists for local development only.
 */
import { randomInt, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { Auth } from "@vonage/auth";
import { Verify2 } from "@vonage/verify2";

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

/** The two SDK calls we use; tests pass a fake. */
export interface VerifyClient {
  newRequest(params: {
    brand: string;
    codeLength: 6;
    channelTimeout: number;
    workflow: { channel: Channel; to: string; from?: string }[];
  }): Promise<{ requestId: string }>;
  checkCode(requestId: string, code: string): Promise<string>;
}

export class VonageVerify implements Verifier {
  readonly mock = false;
  constructor(
    private readonly client: VerifyClient,
    readonly workflow: readonly Channel[] = ["sms"],
    private readonly opts: { brand?: string; channelTimeout?: number; whatsappFrom?: string } = {},
  ) {}

  async start(phone: string) {
    const to = phone.replace(/^\+/, "");
    try {
      const { requestId } = await this.client.newRequest({
        brand: this.opts.brand ?? "Audit Clue",
        codeLength: 6,
        channelTimeout: this.opts.channelTimeout ?? 60,
        workflow: this.workflow.map((channel) =>
          channel === "whatsapp" && this.opts.whatsappFrom
            ? { channel, to, from: this.opts.whatsappFrom }
            : { channel, to },
        ),
      });
      return requestId;
    } catch (e) {
      // SDK errors carry the HTTP response; log the status and Vonage's title only, never request data.
      throw new Error(`verify start failed: ${describe(e)}`);
    }
  }

  async check(requestId: string, code: string) {
    try {
      return (await this.client.checkCode(requestId, code)) === "completed";
    } catch {
      // A wrong code, an expired request or too many attempts come back as an HTTP error.
      return false;
    }
  }
}

function describe(e: unknown): string {
  const r = (e as { response?: { status?: number; statusText?: string } }).response;
  return r?.status ? `HTTP ${r.status} ${r.statusText ?? ""}`.trim() : ((e as Error).name ?? "error");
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
  if (!env.VONAGE_APPLICATION_ID || !env.VONAGE_PRIVATE_KEY_PATH)
    throw new Error("VONAGE_APPLICATION_ID / VONAGE_PRIVATE_KEY_PATH missing (Verify v2 uses an application JWT)");
  const auth = new Auth({
    apiKey: env.VONAGE_API_KEY ?? null,
    apiSecret: env.VONAGE_API_SECRET ?? null,
    applicationId: env.VONAGE_APPLICATION_ID,
    privateKey: readFileSync(env.VONAGE_PRIVATE_KEY_PATH, "utf8"),
  });
  return new VonageVerify(new Verify2(auth) as unknown as VerifyClient, workflow, opts);
}
