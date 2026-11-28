/**
 * The source's flight, drawn like an auditor's pen: a loop is drawn around the chip that was clicked, a line runs
 * from it to the evidence panel, and a second loop closes around the line the claim rests on there (the quote marked
 * in the document, else the highlighted row), while the source lands as a sheet laid on the desk (`wb-paper-land`). The marks hold for a moment, then fade. Nothing here changes what is
 * shown; with reduced motion it is skipped and the source simply appears.
 */

const LOOP_MS = 260;
const LINE_MS = 380;
const HOLD_MS = 420;
const FADE_MS = 420;
/** A click older than this does not fly (e.g. the drawer opened by the keyboard later). */
const FRESH_MS = 900;
const SVG = "http://www.w3.org/2000/svg";

let launched: { rect: DOMRect; at: number } | null = null;

/** Called by the element that opens a source, just before it opens. */
export function launchFlight(from: Element) {
  launched = { rect: from.getBoundingClientRect(), at: performance.now() };
}

const reduced = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
const easeOut = (t: number) => 1 - (1 - t) ** 3;
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const clamp = (t: number) => Math.min(1, Math.max(0, t));

type Box = { left: number; top: number; right: number; bottom: number };

/**
 * A hand-drawn loop around a box: an ellipse that starts at the upper right, goes round once and overshoots a
 * little, with a slight wobble in the radius, as a pen would draw it.
 */
function loop(b: Box, pad: number) {
  const cx = (b.left + b.right) / 2;
  const cy = (b.top + b.bottom) / 2;
  const rx = (b.right - b.left) / 2 + pad + 4;
  const ry = (b.bottom - b.top) / 2 + pad;
  const start = -Math.PI * 0.3;
  const sweep = Math.PI * 2 * 1.09;
  const pts: string[] = [];
  for (let i = 0; i <= 56; i++) {
    const a = start + (sweep * i) / 56;
    const wobble = 1 + 0.035 * Math.sin(a * 3 + 0.7) + 0.02 * (i / 56);
    pts.push(`${(cx + Math.cos(a) * rx * wobble).toFixed(1)} ${(cy + Math.sin(a) * ry * wobble).toFixed(1)}`);
  }
  return { d: `M ${pts.join(" L ")}`, left: { x: cx - rx, y: cy }, right: { x: cx + rx, y: cy } };
}

/** How long the pen waits, after the first loop, for the source to load its line before it settles for the title. */
const WAIT_MS = 1100;

/**
 * The line the claim rests on, in screen coordinates: a quote marked in the document (PDF page, the HTML frame, the
 * CSV sheet), else the highlighted row of a table, else the first row. Null while the source is still loading.
 */
function lineBox(body: HTMLElement): Box | null {
  const frame = body.querySelector("iframe");
  const inFrame = frame?.contentDocument?.querySelector("mark.ac-quote");
  if (frame && inFrame) {
    const f = frame.getBoundingClientRect();
    const zoom = Number(frame.contentDocument!.documentElement.style.zoom) || 1;
    const m = inFrame.getBoundingClientRect();
    return {
      left: f.left + m.left * zoom,
      top: f.top + m.top * zoom,
      right: f.left + m.right * zoom,
      bottom: f.top + m.bottom * zoom,
    };
  }
  // Rows folded under "Details" have no size: only what is on screen counts.
  for (const sel of ["[data-hit]", "mark.wb-quote", "tr[data-key-row]", "tbody tr"])
    for (const e of body.querySelectorAll(sel)) {
      const r = e.getBoundingClientRect();
      if (r.width && r.height) return r;
    }
  return null;
}

/** Keeps the line inside the panel's view before the pen circles it. */
function inView(b: Box, body: HTMLElement): boolean {
  const r = body.getBoundingClientRect();
  return b.top >= r.top && b.bottom <= r.bottom;
}

/** The tight box around an element's text (a heading is wider than its words). */
function textBox(e: Element): Box {
  const range = document.createRange();
  range.selectNodeContents(e);
  const r = range.getBoundingClientRect();
  return r.width ? r : e.getBoundingClientRect();
}

function el<K extends keyof SVGElementTagNameMap>(name: K, attrs: Record<string, string | number>) {
  const e = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

/** Draws `path` up to `p` (0..1) of its length. */
function draw(path: SVGPathElement, p: number) {
  const len = path.getTotalLength();
  path.setAttribute("stroke-dasharray", String(len));
  path.setAttribute("stroke-dashoffset", String(len * (1 - p)));
}

/**
 * Flies the last launch to `target` (the drawer's body; its panel's title is circled) and lands it. Returns a cancel
 * function. Without a fresh launch, or with reduced motion, the target just shows.
 */
export function land(target: HTMLElement): () => void {
  // The launch is used up only by a flight that lands: an effect run twice (React's dev check) or cancelled early
  // flies again instead of losing it.
  const from = launched;
  if (!from || performance.now() - from.at > FRESH_MS || reduced()) return () => {};

  target.classList.add("wb-paper-wait");
  const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#2547d0";
  const pen = {
    fill: "none",
    stroke: accent,
    "stroke-width": 1.8,
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
  };
  const svg = el("svg", { class: "wb-flight", "aria-hidden": "true" });
  const left = el("path", pen);
  const line = el("path", { ...pen, "stroke-width": 1.5 });
  const right = el("path", pen);
  svg.append(left, line, right);
  document.body.append(svg);

  const leftLoop = loop(from.rect, 5);
  left.setAttribute("d", leftLoop.d);
  const panel = target.closest("aside") ?? target.parentElement;
  let raf = 0;
  let done = false;
  let landed = false;
  const start = performance.now();
  // The line starts once the source has its line (or the wait runs out); until then the left loop holds.
  let lineAt: number | null = null;
  let scrolled = false;

  const frame = (now: number) => {
    const t = now - start;
    // The panel may still be sliding in and the source still loading: the target is measured every frame.
    let box = lineBox(target);
    if (box && !scrolled && !inView(box, target)) {
      scrolled = true;
      const row = target.querySelector("tr[data-key-row], mark.wb-quote, [data-hit]");
      row?.scrollIntoView({ block: "center" });
      box = lineBox(target);
    }
    if (lineAt === null && t >= LOOP_MS && (box || t >= LOOP_MS + WAIT_MS)) lineAt = t;
    if (!box) {
      const title = panel?.querySelector("h2");
      box = title ? textBox(title) : target.getBoundingClientRect();
    }
    const rightLoop = loop(box, 7);
    const a = leftLoop.right;
    const b = rightLoop.left;
    const lift = Math.min(90, 24 + Math.abs(b.x - a.x) * 0.12);
    line.setAttribute(
      "d",
      `M ${a.x} ${a.y} C ${a.x + (b.x - a.x) * 0.35} ${Math.min(a.y, b.y) - lift}, ${b.x - (b.x - a.x) * 0.3} ${b.y - lift * 0.4}, ${b.x} ${b.y}`,
    );
    right.setAttribute("d", rightLoop.d);

    const lt = lineAt === null ? -1 : t - lineAt;
    draw(left, easeOut(clamp(t / LOOP_MS)));
    draw(line, easeInOut(clamp(lt / LINE_MS)));
    draw(right, easeOut(clamp((lt - LINE_MS) / LOOP_MS)));

    // The source lands as the pen reaches it.
    if (!landed && lt >= LINE_MS) {
      landed = true;
      if (launched === from) launched = null;
      const tr = target.getBoundingClientRect();
      target.style.setProperty("--land-x", `${b.x - tr.left}px`);
      target.style.setProperty("--land-y", `${Math.max(0, b.y - tr.top)}px`);
      target.classList.remove("wb-paper-wait");
      target.classList.add("wb-paper-land");
    }
    if (lineAt === null || lt < LINE_MS + LOOP_MS + HOLD_MS) {
      raf = requestAnimationFrame(frame);
      return;
    }
    svg.classList.add("wb-flight-fade");
    window.setTimeout(finish, FADE_MS);
  };

  const finish = () => {
    if (done) return;
    done = true;
    cancelAnimationFrame(raf);
    svg.remove();
    target.classList.remove("wb-paper-wait");
  };

  raf = requestAnimationFrame(frame);
  return finish;
}
