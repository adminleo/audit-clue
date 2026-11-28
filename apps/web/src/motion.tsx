/**
 * The app's motion vocabulary (Motion, `motion/react`). Rules, after Emil Kowalski's "You don't need animations":
 * - animate only to explain: where something came from or went, what moved, that an action registered;
 * - never animate what the keyboard does (J/K, arrows, ⌘K) or what people repeat all day by hovering;
 * - stay fast: about 200 ms in, 150 ms out; layout moves are a critically damped spring (no bounce);
 * - reduced motion: <MotionConfig reducedMotion="user"> in main.tsx turns movement off, fades stay.
 */
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { AnimatePresence, motion, type Transition } from "motion/react";

/** Confident arrival: fast start, long settle. The same curve as the CSS `wb-*` animations. */
export const EASE_OUT = [0.16, 1, 0.3, 1] as const;

/** Things appearing. */
export const ENTER: Transition = { duration: 0.2, ease: EASE_OUT };
/** Things leaving: faster than they came. */
export const EXIT: Transition = { duration: 0.15, ease: EASE_OUT };
/** Something moving to its new place (layout, layoutId): no overshoot. */
export const MOVE: Transition = { type: "spring", duration: 0.25, bounce: 0 };
/**
 * Content that opens below something (an expanded row, an inline form, more rows): its height grows from zero, so
 * whatever sits below slides down instead of jumping, and closing folds it away faster. It keeps following its
 * content: when what is inside changes size (rows that arrive after "Reading…"), the height eases to the new size.
 */
export function Reveal({ show, children, className }: { show: boolean; children: ReactNode; className?: string }) {
  return (
    <AnimatePresence initial={false}>
      {show && (
        <RevealBody key="reveal" className={className}>
          {children}
        </RevealBody>
      )}
    </AnimatePresence>
  );
}

function RevealBody({ children, className }: { children: ReactNode; className?: string }) {
  const inner = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number | "auto">("auto");
  // Clipped only while the height moves, so focus rings and shadows inside are not cut off at rest.
  const [clip, setClip] = useState(true);
  useLayoutEffect(() => {
    const el = inner.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setHeight(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <motion.div
      className={className}
      initial={{ height: 0, opacity: 0 }}
      animate={{ height, opacity: 1 }}
      exit={{ height: 0, opacity: 0, transition: EXIT }}
      transition={ENTER}
      style={{ overflow: clip ? "hidden" : "visible" }}
      onAnimationStart={() => setClip(true)}
      onAnimationComplete={() => setClip(false)}
    >
      {/* flow-root keeps the children's margins inside, so the measured height is the whole content. */}
      <div ref={inner} style={{ display: "flow-root" }}>
        {children}
      </div>
    </motion.div>
  );
}

/**
 * The pill or underline behind the active tab. Render it inside the active tab only, with the same `id` across one
 * tab group: Motion slides it from the old tab to the new one. The tab needs `relative`, and every tab's label needs
 * `relative z-10`: mid-slide the indicator passes behind its neighbours' labels, not over them.
 */
export function TabIndicator({ id, className }: { id: string; className: string }) {
  return <motion.span layoutId={id} aria-hidden className={`absolute ${className}`} transition={MOVE} />;
}

/**
 * A menu or popover leaving its trigger: grows from `origin` (Tailwind origin class, e.g. "origin-top-right").
 * Wrap the conditional in <AnimatePresence> so it shrinks back on close.
 */
export const popIn = {
  initial: { opacity: 0, scale: 0.96 },
  animate: { opacity: 1, scale: 1, transition: ENTER },
  exit: { opacity: 0, scale: 0.98, transition: EXIT },
} as const;

/** A backdrop behind a dialog or sheet. */
export const fade = {
  initial: { opacity: 0 },
  animate: { opacity: 1, transition: ENTER },
  exit: { opacity: 0, transition: EXIT },
} as const;

/** A row leaving a list: it folds its height away, so the rows below close the gap. Pair with `layout` on rows. */
export const rowExit = { opacity: 0, height: 0, overflow: "hidden", transition: EXIT } as const;

/** `behavior` for scrollIntoView/scrollTo: smooth, unless the user asked for reduced motion. */
export function scrollBehavior(): ScrollBehavior {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ? "auto"
    : "smooth";
}
