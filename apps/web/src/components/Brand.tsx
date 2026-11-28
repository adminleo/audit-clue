import { Link } from "react-router";

/** `inverse` draws the paper tile with coal strokes, for dark grounds. */
export function Mark({ className = "h-5 w-5", inverse = false }: { className?: string; inverse?: boolean }) {
  // A ledger traced to a point: the trail from entry to evidence.
  const stroke = inverse ? "stroke-coal" : "stroke-white";
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden>
      <rect x="1" y="1" width="22" height="22" rx="6" className={inverse ? "fill-paper" : "fill-ink"} />
      <path d="M6 8h8M6 12h5M6 16h7" className={stroke} strokeWidth="1.6" strokeLinecap="round" />
      <circle cx="17" cy="15" r="2.6" fill="none" className={stroke} strokeWidth="1.6" />
      <path d="M18.9 16.9l1.6 1.6" className={stroke} strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

export function Brand({ to = "/" }: { to?: string }) {
  return (
    <Link to={to} className="flex items-center gap-2 text-[15px] font-semibold tracking-[-0.01em] text-ink">
      <Mark />
      Audit Clue
    </Link>
  );
}
