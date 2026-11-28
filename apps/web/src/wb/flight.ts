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

/** How long the pen waits, after the first loop, for the source to show its line before it takes the first content. */
const WAIT_MS = 1800;

/** `el` is what the pen circles; `row`, when set, is the table row that keeps the highlight around it. */
type Line = { el: Element; frame: HTMLIFrameElement | null; row?: Element };

/** A row is circled at its first cell (the entry number or name), the row itself highlighted. */
const ofRow = (tr: Element): Line => ({ el: tr.querySelector("td") ?? tr, frame: null, row: tr });

/**
 * Words that name what was opened, to find it inside an original without quotes: the entry and document numbers in
 * the drawer's scope line, and the person whose case is open.
 */
function hints(body: HTMLElement): string[] {
  const scope = body.querySelector("p")?.textContent ?? "";
  const ids = scope.match(/\b[A-Z]{2,}-[A-Z0-9-]*\d+\b|\b\d{6,}\b/g) ?? [];
  const person = document.querySelector("main h1")?.textContent?.trim();
  return [...new Set([...ids, ...(person ? [person] : [])])].filter((t) => t.length >= 4);
}

/** Wraps the first text in `doc` that contains one of `terms` in a highlighter mark, and returns the mark. */
function markIn(doc: Document, terms: string[]): Element | null {
  for (const term of terms) {
    const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const at = n.nodeValue?.indexOf(term) ?? -1;
      if (at < 0) continue;
      const mid = (n as Text).splitText(at);
      mid.splitText(term.length);
      const mark = doc.createElement("mark");
      mark.className = "ac-quote";
      mid.replaceWith(mark);
      mark.append(mid);
      return mark;
    }
  }
  return null;
}

const visible = (e: Element) => {
  const r = e.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
};

/**
 * The exact content the claim rests on, never the panel's title: a quote marked in the document (PDF page, the HTML
 * frame, the CSV sheet), else the highlighted row, else the place in the original that names the entry or the
 * person, else the first row or block of content. Null while the source is still loading (or, with `settle`, the
 * first content there is).
 */
function findLine(body: HTMLElement, settle: boolean): Line | null {
  const frame = body.querySelector("iframe");
  const doc = frame?.contentDocument;
  if (frame && doc?.body?.childElementCount) {
    const m = doc.querySelector("mark.ac-quote") ?? markIn(doc, hints(body));
    if (m) return { el: m, frame };
    if (settle) {
      const first = doc.querySelector("tr:nth-child(2), td, p, li, h1, h2, h3, div");
      if (first) return { el: first, frame };
    }
  }
  // Rows folded under "Details" have no size: only what is on screen counts.
  for (const sel of ["[data-hit]", "mark.wb-quote"])
    for (const e of body.querySelectorAll(sel)) if (visible(e)) return { el: e, frame: null };
  for (const tr of body.querySelectorAll("tr[data-key-row]")) if (visible(tr)) return ofRow(tr);
  const terms = hints(body);
  for (const td of body.querySelectorAll("td"))
    if (visible(td) && terms.some((t) => td.textContent?.includes(t)))
      return { el: td, frame: null, row: td.closest("tr") ?? undefined };
  if (!settle) return null;
  for (const tr of body.querySelectorAll("tbody tr")) if (visible(tr)) return ofRow(tr);
  for (const sel of ["figure", "img", "section", "pre"])
    for (const e of body.querySelectorAll(sel)) if (visible(e)) return { el: e, frame: null };
  return null;
}

/** A line's box on screen. Inside the HTML frame, rects already include the page's zoom (standardized CSS zoom). */
function boxOf(line: Line): Box {
  const r = line.el.getBoundingClientRect();
  if (!line.frame) return r;
  const f = line.frame.getBoundingClientRect();
  return { left: f.left + r.left, top: f.top + r.top, right: f.left + r.right, bottom: f.top + r.bottom };
}

/** Keeps the line inside the panel's view before the pen circles it. */
function inView(b: Box, body: HTMLElement): boolean {
  const r = body.getBoundingClientRect();
  return b.top >= r.top && b.bottom <= r.bottom;
}

/**
 * Leaves the pen's mark on the line: the loop stays, drawn into the panel so it scrolls with the source, and the line
 * keeps a highlight. The loop goes when the panel changes size (the highlight stays).
 */
function keepMark(body: HTMLElement, line: Line, d: string, stroke: string) {
  if (line.frame) line.el.classList.add("ac-cited");
  else (line.row ?? line.el).classList.add("wb-cited");
  const r = body.getBoundingClientRect();
  const dx = body.scrollLeft - r.left;
  const dy = body.scrollTop - r.top;
  const svg = el("svg", {
    class: "wb-cite-loop",
    "aria-hidden": "true",
    width: body.scrollWidth,
    height: body.scrollHeight,
  });
  const path = el("path", {
    d,
    fill: "none",
    stroke,
    "stroke-width": 1.8,
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    transform: `translate(${dx} ${dy})`,
  });
  svg.append(path);
  body.querySelector(":scope > svg.wb-cite-loop")?.remove();
  body.append(svg);
  let first = true;
  const ro = new ResizeObserver(() => {
    if (first) return void (first = false);
    svg.remove();
    ro.disconnect();
  });
  ro.observe(body);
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
 * Flies the last launch to `target` (the drawer's body) and lands it on the exact line the source shows, where the
 * mark then stays. Returns a cancel function. Without a fresh launch, or with reduced motion, the target just shows.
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
  let raf = 0;
  let done = false;
  let landed = false;
  const start = performance.now();
  // The line starts once the source has its line (or the wait runs out); until then the left loop holds.
  let lineAt: number | null = null;
  let scrolled = false;
  let targetLine: Line | null = null;

  const frame = (now: number) => {
    const t = now - start;
    // The panel may still be sliding in and the source still loading: the line is looked for every frame, and the
    // pen waits at the chip until it is there.
    const found = findLine(target, t >= LOOP_MS + WAIT_MS);
    if (found) targetLine = found;
    if (targetLine && !scrolled && !inView(boxOf(targetLine), target)) {
      scrolled = true;
      (targetLine.frame ?? targetLine.el).scrollIntoView({ block: "center" });
      if (targetLine.frame) targetLine.el.scrollIntoView({ block: "center" });
    }
    if (lineAt === null && t >= LOOP_MS && targetLine) lineAt = t;
    draw(left, easeOut(clamp(t / LOOP_MS)));
    if (!targetLine) {
      raf = requestAnimationFrame(frame);
      return;
    }
    const box = boxOf(targetLine);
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
    // The loop on the line stays; the chip's loop and the line fade.
    keepMark(target, targetLine, rightLoop.d, accent);
    right.remove();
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
