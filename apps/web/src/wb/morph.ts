/**
 * The Analyst row ⇄ case card transition. The case page loads its data after the route changes, so the two never share
 * a frame; instead an empty white "ghost" card carries the shape across: clicking a row grows it from the row to the
 * case card's frame (the page fades in under it), and leaving the case shrinks it from the card back into its row.
 * Only for clicks: Enter and J/K stay instant. Skipped under reduced motion.
 */
import { animate } from "motion/react";
import { EASE_OUT } from "../motion.tsx";

/** The case card's frame: 12px in from the window on every side, radius 16 (CasesScreen's CaseDetail). */
const CARD_INSET = 12;
const CARD_RADIUS = 16;
const ROW_RADIUS = 8;
// A tween, not a spring: the crossfade waits for it to finish, and a spring's settling tail would hold a blank card.
const GROW = { duration: 0.3, ease: EASE_OUT } as const;
const FADE = { duration: 0.15, ease: EASE_OUT } as const;
/** A ghost waits this long at most for its page; a slow load just shows the page when it comes. */
const STALE_MS = 2000;
/** Going back, the card waits this long for its row (it may sit in the folded "other people"). */
const LEAVE_STALE_MS = 1200;

type Box = { top: number; left: number; width: number; height: number };

const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const cardBox = (): Box => ({
  top: CARD_INSET,
  left: CARD_INSET,
  width: innerWidth - 2 * CARD_INSET,
  height: innerHeight - 2 * CARD_INSET,
});
const boxOf = (r: DOMRect): Box => ({ top: r.top, left: r.left, width: r.width, height: r.height });

function ghost(from: Box, radius: number) {
  const el = document.createElement("div");
  el.setAttribute("aria-hidden", "true");
  // Under the nav pill (z-30), over the page.
  el.className = "pointer-events-none fixed z-20 border border-line bg-panel";
  Object.assign(el.style, {
    top: `${from.top}px`,
    left: `${from.left}px`,
    width: `${from.width}px`,
    height: `${from.height}px`,
    borderRadius: `${radius}px`,
  });
  document.body.append(el);
  return el;
}

const px = (b: Box) => ({
  top: `${b.top}px`,
  left: `${b.left}px`,
  width: `${b.width}px`,
  height: `${b.height}px`,
});

// ---- row → case ----------------------------------------------------------------------------------

let opening: { caseId: string; grown: Promise<unknown>; el: HTMLElement } | null = null;

const fadeOut = (el: HTMLElement) => void Promise.resolve(animate(el, { opacity: 0 }, FADE)).then(() => el.remove());

/** A row was clicked: grow a card from it towards the case page. */
export function openCase(caseId: string, row: Element) {
  if (reduced()) return;
  opening?.el.remove();
  const el = ghost(boxOf(row.getBoundingClientRect()), ROW_RADIUS);
  const grown = Promise.resolve(animate(el, { ...px(cardBox()), borderRadius: `${CARD_RADIUS}px` }, GROW));
  opening = { caseId, grown, el };
  // A page that never comes (an error, a slow load) must not leave the ghost covering the screen.
  setTimeout(() => {
    if (opening?.el !== el) return;
    opening = null;
    fadeOut(el);
  }, STALE_MS);
}

/**
 * The case card is mounting (call before paint): it stays hidden until the ghost has grown into its frame, then the
 * two crossfade.
 */
export function caseShown(caseId: string, card: HTMLElement) {
  const o = opening;
  if (!o || o.caseId !== caseId) return;
  opening = null;
  card.style.opacity = "0";
  void o.grown.then(() => {
    void animate(card, { opacity: 1 }, FADE);
    fadeOut(o.el);
  });
}

// ---- case → row ----------------------------------------------------------------------------------

let leaving: { caseId: string; el: HTMLElement } | null = null;

/**
 * The case page is unmounting. Going to the list, a ghost takes the card's place at once and waits for the person's
 * row; going anywhere else (the next case, a menu screen), nothing happens.
 */
export function leaveCase(caseId: string) {
  leaving?.el.remove();
  leaving = null;
  if (reduced() || location.pathname.replace(/\/$/, "") !== "/app/cases") return;
  const el = ghost(cardBox(), CARD_RADIUS);
  leaving = { caseId, el };
  // The row may never come (the list failed, or the person sits in the folded "other people").
  setTimeout(() => {
    if (leaving?.el !== el) return;
    leaving = null;
    fadeOut(el);
  }, LEAVE_STALE_MS);
}

/** A row mounted on the list: when it is the case just left, the waiting card shrinks into it. */
export function rowShown(caseId: string, row: HTMLElement) {
  const l = leaving;
  if (!l || l.caseId !== caseId) return;
  leaving = null;
  row.scrollIntoView({ block: "center" });
  void Promise.resolve(
    animate(l.el, { ...px(boxOf(row.getBoundingClientRect())), borderRadius: `${ROW_RADIUS}px` }, GROW),
  ).then(() => fadeOut(l.el));
}
