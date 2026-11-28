/**
 * F13 Espresso: words in, one SVG out (OpenAI Chat Completions shape).
 * Server-side only: the key never reaches the browser. At most 2 requests start per second and
 * at most 2 run at once (the API allows 2/s per email); a 429 waits Retry-After and tries again.
 */
import type { EspressoLanguage } from "@audit-clue/contracts";

const MIN_START_GAP_MS = 500;
const MAX_IN_FLIGHT = 2;
const REQUEST_TIMEOUT_MS = 300_000;
const MAX_RATE_LIMIT_RETRIES = 3;

export type DrawInput = { request: string; labels: boolean; language: EspressoLanguage; photo: boolean };
export type Drawing = { svg: string; photoPng: Uint8Array | null };

export class EspressoError extends Error {
  constructor(
    readonly status: number | null,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

type Completion = {
  choices?: { message?: { content?: string | null } }[];
  generated_image?: { image?: { b64_json?: string } };
  error?: { code?: string; message?: string };
};

export class EspressoClient {
  private nextStartAt = 0;
  private inFlight = 0;
  private waiting: (() => void)[] = [];

  constructor(
    private readonly apiKey: string | null,
    private readonly baseUrl: string,
    private readonly http: typeof fetch = fetch,
  ) {}

  get configured(): boolean {
    return this.apiKey !== null;
  }

  /** GET /models: the cheapest way to check that the key works. */
  async check(): Promise<void> {
    const res = await this.http(`${this.baseUrl}/models`, {
      headers: this.headers(),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw await this.toError(res);
  }

  async draw(input: DrawInput): Promise<Drawing> {
    await this.acquire();
    try {
      for (let attempt = 0; ; attempt++) {
        const res = await this.http(`${this.baseUrl}/chat/completions`, {
          method: "POST",
          headers: { ...this.headers(), "Content-Type": "application/json" },
          body: JSON.stringify({
            model: "espresso",
            messages: [{ role: "user", content: input.request }],
            labels: input.labels,
            language: input.language,
            photo: input.photo,
          }),
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        if (res.status === 429 && attempt < MAX_RATE_LIMIT_RETRIES) {
          await Bun.sleep(Number(res.headers.get("Retry-After") ?? 1) * 1000);
          continue;
        }
        if (!res.ok) throw await this.toError(res);
        const body = (await res.json()) as Completion;
        const svg = body.choices?.[0]?.message?.content;
        if (!svg?.trimStart().startsWith("<svg"))
          throw new EspressoError(res.status, "no_svg", "The answer held no SVG.");
        const b64 = body.generated_image?.image?.b64_json;
        return { svg, photoPng: b64 ? Uint8Array.from(Buffer.from(b64, "base64")) : null };
      }
    } catch (err) {
      if (err instanceof EspressoError) throw err;
      if (err instanceof DOMException && err.name === "TimeoutError") {
        throw new EspressoError(null, "timeout", "No picture after 300 seconds. Send it again.");
      }
      throw new EspressoError(null, "network", (err as Error).message);
    } finally {
      this.release();
    }
  }

  private headers(): Record<string, string> {
    if (!this.apiKey) throw new EspressoError(null, "not_configured", "ESPRESSO_API_KEY is not set in .env.");
    return { Authorization: `Bearer ${this.apiKey}` };
  }

  /** Error bodies have OpenAI's shape; the message names the problem and never echoes the key. */
  private async toError(res: Response): Promise<EspressoError> {
    const body = (await res.json().catch(() => ({}))) as Completion;
    return new EspressoError(
      res.status,
      body.error?.code ?? `http_${res.status}`,
      body.error?.message ?? res.statusText,
    );
  }

  /** Waits for a free slot (≤2 in flight) and for the 500 ms gap since the previous start. */
  private async acquire(): Promise<void> {
    if (this.inFlight < MAX_IN_FLIGHT) this.inFlight++;
    else {
      // release() hands its slot straight to us, so inFlight never overshoots.
      const { promise, resolve } = Promise.withResolvers<void>();
      this.waiting.push(resolve);
      await promise;
    }
    const startAt = Math.max(Date.now(), this.nextStartAt);
    this.nextStartAt = startAt + MIN_START_GAP_MS;
    await Bun.sleep(startAt - Date.now());
  }

  private release(): void {
    const next = this.waiting.shift();
    if (next) next();
    else this.inFlight--;
  }
}
