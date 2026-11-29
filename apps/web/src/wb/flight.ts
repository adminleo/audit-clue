/**
 * The source's flight, drawn like an auditor's pen: a loop is drawn around the chip that was clicked, a line runs
 * from it to the evidence panel, and a second loop closes around the line the claim rests on there (the quote marked
 * in the document, else the highlighted row), while the source lands as a sheet laid on the desk (`wb-paper-land`).
 * The three marks then stay tied to what they mark: they move when either side scrolls and hide while their end is
 * scrolled out of view, until the source is closed or another one opens. With reduced motion none of it is drawn.
 * Beside the docked panel (the case page) the flight is `instant`: the source shows at once and the pen draws over it,
 * every time, so clicking from chip to chip is never held up; a new flight always clears the last one's marks.
 */

// Fast enough for something opened all day (Emil Kowalski's rule of thumb: UI motion under 300 ms per step): the
// source shows ~440 ms after the click. `wb-paper-land` and the quote sweep in style.css are timed to match.
const LOOP_MS = 180;
const LINE_MS = 260;
/** The source shows after this long even if the pen has not arrived (frames paused or slow). */
const SAFETY_MS = 2400;
/** A click older than this does not fly (e.g. the drawer opened by the keyboard later). */
const FRESH_MS = 900;
const SVG = "http://www.w3.org/2000/svg";

let launched: { el: Element; rect: DOMRect; at: number; instant: boolean } | null = null;
/** The flight on screen now: only one at a time, so rapid clicks never stack loops. */
let current: (() => void) | null = null;
/** Sources whose flight has landed in this page session. */
const flown = new Set<string>();

/** Called by the element that opens a source, just before it opens. */
export function launchFlight(from: Element, { instant = false }: { instant?: boolean } = {}) {
  launched = { el: from, rect: from.getBoundingClientRect(), at: performance.now(), instant };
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
  if (!line.frame) {
    // A cell is as tall as its row: the loop goes round its text.
    if (line.el.tagName !== "TD") return r;
    const range = document.createRange();
    range.selectNodeContents(line.el);
    const t = range.getBoundingClientRect();
    return t.width && t.height ? t : r;
  }
  const f = line.frame.getBoundingClientRect();
  return { left: f.left + r.left, top: f.top + r.top, right: f.left + r.right, bottom: f.top + r.bottom };
}

/** Keeps the line inside the panel's view before the pen circles it. */
function inView(b: Box, body: HTMLElement): boolean {
  const r = body.getBoundingClientRect();
  return b.top >= r.top && b.bottom <= r.bottom;
}

/** The element that scrolls `e` (its nearest scrolling ancestor), so a mark can hide when `e` leaves its view. */
function scrollerOf(e: Element): Element | null {
  for (let p = e.parentElement; p; p = p.parentElement) {
    const o = getComputedStyle(p).overflowY;
    if (o === "auto" || o === "scroll") return p;
  }
  return null;
}

const within = (b: Box, scroller: Element | null) => {
  if (!scroller) return true;
  const r = scroller.getBoundingClientRect();
  return b.bottom > r.top && b.top < r.bottom && b.right > r.left && b.left < r.right;
};

/** The highlight that stays on the line the pen landed on. */
function highlight(line: Line) {
  if (line.frame) line.el.classList.add("ac-cited");
  else (line.row ?? line.el).classList.add("wb-cited");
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
 * Flies the last launch to `target` (the drawer's body) and lands it on the exact line the source shows; the marks
 * then stay tied to the chip and the line. Returns the cleanup (the source closes or another opens). Without a fresh
 * launch or with reduced motion the target just shows. A `source` that already flew this session is not drawn in
 * again (opening a source is done all day): its marks appear at once and stay, like a first opening's.
 */
export function land(target: HTMLElement, source?: string): () => void {
  // The launch is used up only by a flight that lands: an effect run twice (React's dev check) or cancelled early
  // flies again instead of losing it.
  const from = launched;
  if (!from || performance.now() - from.at > FRESH_MS || reduced()) return () => {};
  // A source opened again keeps its marks but is not drawn in again: the loops and the line appear at once.
  const still = !!source && flown.has(source);
  const loopMs = still ? 0 : LOOP_MS;
  const lineMs = still ? 0 : LINE_MS;
  const part = (t: number, ms: number) => (ms ? clamp(t / ms) : t >= 0 ? 1 : 0);
  current?.();

  if (!from.instant && !still) target.classList.add("wb-paper-wait");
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

  const chipScroller = scrollerOf(from.el);
  let raf = 0;
  let done = false;
  let landed = false;
  let tied = false;
  const start = performance.now();
  // The line starts once the source has its line; until then the left loop holds.
  let lineAt: number | null = null;
  let scrolled = false;
  let targetLine: Line | null = null;

  /** Measures both ends and redraws the three marks where they are now; returns the line's entry point. */
  const place = () => {
    // The chip may have been re-rendered: the click's position stands in until the next frame finds it again.
    const chip = from.el.isConnected ? from.el.getBoundingClientRect() : null;
    const leftLoop = loop(chip ?? from.rect, 5);
    left.setAttribute("d", leftLoop.d);
    const leftShown = !!chip && within(chip, chipScroller);
    left.style.visibility = leftShown || !tied ? "" : "hidden";
    if (!targetLine) return null;
    const box = boxOf(targetLine);
    const rightLoop = loop(box, 7);
    right.setAttribute("d", rightLoop.d);
    const rightShown = within(box, target);
    right.style.visibility = rightShown || !tied ? "" : "hidden";
    const a = leftLoop.right;
    const b = rightLoop.left;
    const lift = Math.min(90, 24 + Math.abs(b.x - a.x) * 0.12);
    line.setAttribute(
      "d",
      `M ${a.x} ${a.y} C ${a.x + (b.x - a.x) * 0.35} ${Math.min(a.y, b.y) - lift}, ${b.x - (b.x - a.x) * 0.3} ${b.y - lift * 0.4}, ${b.x} ${b.y}`,
    );
    line.style.visibility = (leftShown && rightShown) || !tied ? "" : "hidden";
    return b;
  };

  const frame = (now: number) => {
    const t = now - start;
    // The panel may still be sliding in and the source still loading: the line is looked for every frame, and the
    // pen waits at the chip until it is there.
    const found = findLine(target, t >= loopMs + WAIT_MS);
    if (found) targetLine = found;
    if (targetLine && !scrolled && !inView(boxOf(targetLine), target)) {
      scrolled = true;
      (targetLine.frame ?? targetLine.el).scrollIntoView({ block: "center" });
      if (targetLine.frame) targetLine.el.scrollIntoView({ block: "center" });
    }
    if (lineAt === null && t >= loopMs && targetLine) lineAt = t;
    const b = place();
    draw(left, easeOut(part(t, loopMs)));
    if (!targetLine || !b) {
      raf = requestAnimationFrame(frame);
      return;
    }
    const lt = lineAt === null ? -1 : t - lineAt;
    draw(line, easeInOut(part(lt, lineMs)));
    draw(right, easeOut(part(lt - lineMs, loopMs)));

    // The source lands as the pen reaches it.
    if (!landed && lt >= lineMs) {
      landed = true;
      if (source) flown.add(source);
      if (launched === from) launched = null;
      const tr = target.getBoundingClientRect();
      target.style.setProperty("--land-x", `${b.x - tr.left}px`);
      target.style.setProperty("--land-y", `${Math.max(0, b.y - tr.top)}px`);
      target.classList.remove("wb-paper-wait");
      if (!from.instant && !still) target.classList.add("wb-paper-land");
    }
    if (lineAt === null || lt < lineMs + loopMs) {
      raf = requestAnimationFrame(frame);
      return;
    }
    // Drawn: from here the marks stay and follow both sides.
    tied = true;
    highlight(targetLine);
    for (const p of [left, line, right]) p.removeAttribute("stroke-dasharray");
    for (const p of [left, line, right]) p.removeAttribute("stroke-dashoffset");
    window.addEventListener("scroll", follow, { capture: true, passive: true });
    window.addEventListener("resize", follow, { passive: true });
    place();
  };

  let pending = 0;
  const follow = () => {
    if (pending) return;
    pending = requestAnimationFrame(() => {
      pending = 0;
      place();
    });
  };

  const finish = () => {
    if (done) return;
    done = true;
    cancelAnimationFrame(raf);
    cancelAnimationFrame(pending);
    window.removeEventListener("scroll", follow, { capture: true });
    window.removeEventListener("resize", follow);
    svg.remove();
    target.classList.remove("wb-paper-wait");
    if (current === finish) current = null;
  };
  current = finish;

  raf = requestAnimationFrame(frame);
  // Frames can be paused (a hidden tab): the source never stays hidden waiting for the pen.
  const safety = window.setTimeout(() => {
    if (!landed) target.classList.remove("wb-paper-wait");
  }, SAFETY_MS);
  const stop = finish;
  return () => {
    window.clearTimeout(safety);
    stop();
  };
}
