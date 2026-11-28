/**
 * Figures drawn by Espresso, per dataset under cache/{dataset}/espresso/: `{id}.json` (meta), `{id}.svg`,
 * `{id}.png` (photo, when one came back). Drawing runs in the background: `draw()` returns a pending
 * figure at once and the UI polls it. The same request (words + options) is drawn once and reused
 * unless `fresh` is set; failed drawings are kept for display but never reused.
 */
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Figure, type FigureRequest } from "@audit-clue/contracts";
import type { Config } from "../config.ts";
import { type EspressoClient, EspressoError } from "./client.ts";

type Stored = Figure & { input_key: string };

/** `${base36 time}-${8 hex}`: anything else never reaches the file system. */
const FIGURE_ID = /^[0-9a-z]+-[0-9a-f]{8}$/;

export class FigureStore {
  readonly dir: string;
  private readonly running = new Map<string, Stored>();
  private readonly runs = new Map<string, Promise<void>>();

  constructor(
    private readonly cfg: Config,
    private readonly client: EspressoClient,
  ) {
    this.dir = join(cfg.cacheDir, "espresso");
    mkdirSync(this.dir, { recursive: true });
  }

  /** Newest first, including drawings still running. */
  list(): Figure[] {
    return this.stored().map((s) => Figure.parse(s));
  }

  get(id: string): Figure | null {
    const found = this.stored().find((f) => f.figure_id === id);
    return found ? Figure.parse(found) : null;
  }

  /** Newest figure drawn for a preset, whatever its status. */
  latestForPreset(presetId: string): Figure | null {
    const found = this.stored().find((f) => f.preset_id === presetId);
    return found ? Figure.parse(found) : null;
  }

  svgPath(id: string): string {
    return this.file(id, "svg");
  }

  pngPath(id: string): string {
    return this.file(id, "png");
  }

  private file(id: string, ext: "svg" | "png" | "json"): string {
    if (!FIGURE_ID.test(id)) throw new Error(`not a figure id: ${JSON.stringify(id)}`);
    return join(this.dir, `${id}.${ext}`);
  }

  draw(input: FigureRequest, presetId: string | null = null): Figure {
    const inputKey = new Bun.CryptoHasher("sha256")
      .update(JSON.stringify([input.request, input.labels, input.language, input.photo]))
      .digest("hex");
    const reusable = this.stored().find(
      (f) => f.input_key === inputKey && f.status !== "error" && (!input.fresh || f.status === "pending"),
    );
    if (reusable) return Figure.parse(reusable);

    const figure: Stored = {
      figure_id: `${Date.now().toString(36)}-${inputKey.slice(0, 8)}`,
      dataset: this.cfg.dataset,
      status: "pending",
      request: input.request,
      labels: input.labels,
      language: input.language,
      photo: input.photo,
      preset_id: presetId,
      created_at: new Date().toISOString(),
      finished_at: null,
      latency_ms: null,
      svg_bytes: null,
      has_photo: false,
      error: null,
      input_key: inputKey,
    };
    this.running.set(figure.figure_id, figure);
    const run = this.run(figure).finally(() => this.runs.delete(figure.figure_id));
    this.runs.set(figure.figure_id, run);
    return Figure.parse(figure);
  }

  /** Resolves once the figure has finished drawing (done or error). */
  async settled(id: string): Promise<Figure | null> {
    await this.runs.get(id);
    return this.get(id);
  }

  private async run(figure: Stored): Promise<void> {
    const started = performance.now();
    let done: Stored;
    try {
      const { svg, photoPng } = await this.client.draw(figure);
      await Bun.write(this.svgPath(figure.figure_id), svg);
      if (photoPng) await Bun.write(this.pngPath(figure.figure_id), photoPng);
      done = { ...figure, status: "done", svg_bytes: Buffer.byteLength(svg), has_photo: photoPng !== null };
    } catch (err) {
      const e = err instanceof EspressoError ? err : new EspressoError(null, "internal", (err as Error).message);
      done = { ...figure, status: "error", error: { status: e.status, code: e.code, message: e.message } };
    }
    done = { ...done, finished_at: new Date().toISOString(), latency_ms: Math.round(performance.now() - started) };
    await Bun.write(this.file(figure.figure_id, "json"), JSON.stringify(done, null, 2));
    this.running.delete(figure.figure_id);
  }

  private stored(): Stored[] {
    const saved = readdirSync(this.dir)
      .filter((f) => f.endsWith(".json"))
      .map((f) => JSON.parse(readFileSync(join(this.dir, f), "utf8")) as Stored)
      .filter((f) => !this.running.has(f.figure_id));
    return [...this.running.values(), ...saved].sort((a, b) => b.created_at.localeCompare(a.created_at));
  }
}
