import { type ReactNode, useCallback, useEffect, useState } from "react";

export const n = (x: number) => x.toLocaleString("en-US");
export const pct = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : 0);

/** True once the element has been on screen (stays true). */
export function useSeen<T extends Element>(rootMargin = "0px 0px -15% 0px"): [(el: T | null) => void, boolean] {
  const [el, setEl] = useState<T | null>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (!el || seen) return;
    const io = new IntersectionObserver(([e]) => e?.isIntersecting && setSeen(true), { rootMargin });
    io.observe(el);
    return () => io.disconnect();
  }, [el, seen, rootMargin]);
  return [useCallback((x: T | null) => setEl(x), []), seen];
}

/** True while the element is on screen. */
export function useOnScreen<T extends Element>(): [(el: T | null) => void, boolean] {
  const [el, setEl] = useState<T | null>(null);
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setOn(Boolean(e?.isIntersecting)), { threshold: 0.15 });
    io.observe(el);
    return () => io.disconnect();
  }, [el]);
  return [useCallback((x: T | null) => setEl(x), []), on];
}

export function useReducedMotion(): boolean {
  const [reduce, setReduce] = useState(
    () => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  useEffect(() => {
    const m = matchMedia("(prefers-reduced-motion: reduce)");
    const on = () => setReduce(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return reduce;
}

export const PILL =
  "inline-flex items-center justify-center gap-2.5 rounded-full px-6 py-3.5 text-[16px] font-medium transition-colors";
export const PILL_COAL = `${PILL} bg-coal text-paper hover:bg-coal-2`;
export const PILL_LINE = `${PILL} border border-sand-2 bg-white text-coal hover:border-coal`;

export function Arrow({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" className={className} fill="none" aria-hidden>
      <path
        d="M3 8h10M9 4l4 4-4 4"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Tick({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" className={className} fill="none" aria-hidden>
      <path d="M3.5 8.5l3 3 6-7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function Chevron({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" className={className} fill="none" aria-hidden>
      <path d="M6 4l4 4-4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export const WRAP = "mx-auto w-full max-w-[1160px] px-6 lg:px-8";

export function Heading({
  children,
  className = "",
  as: Tag = "h2",
}: {
  children: ReactNode;
  className?: string;
  as?: "h1" | "h2";
}) {
  return <Tag className={`font-serif font-medium tracking-[-0.025em] text-balance ${className}`}>{children}</Tag>;
}
