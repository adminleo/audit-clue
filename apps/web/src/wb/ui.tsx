/**
 * Shared pieces of the workbench's visual language:
 * - dashed = AI draft, solid = the auditor's decision (hover shows who and when);
 * - green = checked, amber = open question, red = concluded fraud only (the AI never produces red);
 * - accent = something waiting on the auditor;
 * - every number and every source chip opens the evidence drawer.
 */
import { type FormEvent, type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { motion } from "motion/react";
import type { WbDecided, WbSourceRef, WbStrength } from "@audit-clue/contracts";
import { useDrawer } from "./drawer.tsx";
import { when } from "./format.ts";
import { launchFlight } from "./flight.ts";
import { fade, popIn, scrollBehavior } from "../motion.tsx";

export const STRENGTH_LABEL: Record<WbStrength, string> = {
  indication: "Indication",
  supported: "Supported",
  proven: "Proven",
};
const STRENGTH_DOTS: Record<WbStrength, number> = { indication: 1, supported: 2, proven: 3 };

export const STATE_LABEL = {
  lead: "Lead",
  investigating: "Investigating",
  supported: "Supported",
  concluded: "Concluded",
  cleared: "Cleared",
} as const;

/** Hover text for a solid (decided) item. */
export function decidedTitle(d: WbDecided | null): string | undefined {
  if (!d) return "Placed by the AI · not yet decided";
  return `${d.action.replaceAll("_", " ")} by ${d.by}, ${when(d.at)}${d.reason ? ` · “${d.reason}”` : ""}`;
}

/** Border style for draft vs decided. */
export const draftBorder = (d: WbDecided | null) => (d ? "border-solid" : "border-dashed");

/** ●●○ */
export function Dots({ strength, className = "" }: { strength: WbStrength; className?: string }) {
  const k = STRENGTH_DOTS[strength];
  return (
    <span
      className={`inline-flex gap-[3px] ${className}`}
      aria-label={`${STRENGTH_LABEL[strength]} evidence`}
      title={STRENGTH_LABEL[strength]}
    >
      {[1, 2, 3].map((i) => (
        <span key={i} className={`h-[7px] w-[7px] rounded-full ${i <= k ? "bg-ink-2" : "border border-faint"}`} />
      ))}
    </span>
  );
}

/** "●●○ Supported": dashed until the auditor confirms the strength. */
export function StrengthChip({
  strength,
  decided,
  onConfirm,
}: {
  strength: WbStrength;
  decided: WbDecided | null;
  onConfirm?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={decided ? undefined : onConfirm}
      title={decided ? decidedTitle(decided) : "AI estimate · click to confirm"}
      className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-[13px] font-medium text-ink-2 ${draftBorder(decided)} ${decided ? "border-ink-2/40 cursor-default" : "border-faint hover:border-ink-2"}`}
    >
      <Dots strength={strength} />
      {STRENGTH_LABEL[strength]}
    </button>
  );
}

/**
 * A source chip: opens the drawer on the rows or passage behind a claim. The chip whose source is showing stays
 * selected. Beside the docked panel (the case page) the switch is instant, like a tab: the source shows at once and
 * the pen draws over it, so it never gets in the way of clicking from chip to chip.
 */
export function SourceChip({ source, className = "" }: { source: WbSourceRef | null; className?: string }) {
  const { open, stack, docked } = useDrawer();
  if (!source) return null;
  const showing = stack.at(-1) === source.source_id;
  return (
    <button
      type="button"
      aria-pressed={showing}
      onClick={(e) => {
        e.stopPropagation();
        launchFlight(e.currentTarget, { instant: docked });
        open(source.source_id);
      }}
      className={`inline-flex max-w-full shrink-0 select-none items-center gap-1 rounded-md border px-2 py-0.5 text-[12px] transition-colors ${showing ? "border-ink bg-ink text-white" : "border-line-2 bg-panel text-ink-2 hover:border-ink-2"} ${className}`}
      title={showing ? `Showing beside: ${source.label}` : `Open the source: ${source.label}`}
    >
      <svg viewBox="0 0 12 12" className={`h-3 w-3 shrink-0 ${showing ? "text-white/70" : "text-muted"}`} aria-hidden>
        <path d="M2 2.5h8M2 6h8M2 9.5h5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
      </svg>
      {/* A long document name ends in "…" at the screen's edge; the full name is in the tooltip. */}
      <span className="min-w-0 truncate">{source.label}</span>
    </button>
  );
}

/** A number that opens the rows behind it. */
export function Num({
  source,
  children,
  className = "",
}: {
  source: WbSourceRef | string | null;
  children: ReactNode;
  className?: string;
}) {
  const { open, docked } = useDrawer();
  const id = typeof source === "string" ? source : source?.source_id;
  if (!id) return <span className={`num ${className}`}>{children}</span>;
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        launchFlight(e.currentTarget, { instant: docked });
        open(id);
      }}
      className={`num cursor-pointer underline decoration-faint decoration-dotted underline-offset-[3px] hover:decoration-ink ${className}`}
      title="Open the rows behind this number"
    >
      {children}
    </button>
  );
}

const EXPLANATION_STYLE = {
  unlikely: "text-muted",
  open: "text-open",
  explains: "text-checked",
} as const;

export function StatusWord({ status }: { status: keyof typeof EXPLANATION_STYLE }) {
  return (
    <span className={`font-medium ${EXPLANATION_STYLE[status]}`}>
      {status === "explains" ? "Explains it" : status === "open" ? "Open" : "Unlikely"}
    </span>
  );
}

/** Green tick: checked. */
export function Tick({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" className={`h-4 w-4 shrink-0 text-checked ${className}`} aria-label="checked">
      <path
        d="M3.5 8.5l3 3 6-7"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Btn({
  children,
  kind = "secondary",
  size = "md",
  className = "",
  ...rest
}: {
  children: ReactNode;
  kind?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md";
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const k = {
    primary: "bg-accent text-white hover:bg-[#1d3cb3] border border-accent",
    secondary: "bg-panel text-ink border border-line-2 hover:border-ink-2",
    ghost: "text-muted hover:text-ink",
    danger: "bg-fraud text-white border border-fraud hover:bg-[#991b1b]",
  }[kind];
  const s = size === "sm" ? "px-2.5 py-1 text-[13px]" : "px-4 py-2 text-[14px]";
  return (
    <button
      type="button"
      className={`rounded-md font-medium transition-[color,background-color,border-color,scale] duration-100 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-50 disabled:active:scale-100 ${k} ${s} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

/**
 * A small inline form that asks for a reason before an action (no modal: only requests and fraud get a dialog).
 * Callers mount it inside `<Reveal>`, which grows it open and folds it away; it comes into view once grown.
 */
export function ReasonPrompt({
  label,
  placeholder,
  confirm,
  onSubmit,
  onCancel,
  required = true,
}: {
  label: string;
  placeholder: string;
  confirm: string;
  onSubmit: (reason: string) => void;
  onCancel: () => void;
  required?: boolean;
}) {
  const [reason, setReason] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    // Focusing inside the growing (clipped) box must not scroll it; bring the form into view once it has grown.
    ref.current?.focus({ preventScroll: true });
    const t = setTimeout(
      () => ref.current?.form?.scrollIntoView({ block: "nearest", behavior: scrollBehavior() }),
      220,
    );
    return () => clearTimeout(t);
  }, []);
  function submit(e: FormEvent) {
    e.preventDefault();
    if (required && !reason.trim()) return;
    onSubmit(reason.trim());
  }
  return (
    <form
      onSubmit={submit}
      className="mt-2 rounded-lg border border-line-2 bg-panel p-3"
      onKeyDown={(e) => e.key === "Escape" && onCancel()}
    >
      <label className="text-[12px] font-medium text-ink-2">
        {label}
        <textarea
          ref={ref}
          rows={2}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder={placeholder}
          className="mt-1 block w-full resize-none rounded-md border border-line-2 bg-panel px-2.5 py-1.5 text-[13px] font-normal outline-none focus:border-ink-2"
        />
      </label>
      <div className="mt-2 flex justify-end gap-2">
        <Btn size="sm" kind="ghost" onClick={onCancel}>
          Cancel
        </Btn>
        <Btn size="sm" kind="secondary" type="submit" disabled={required && !reason.trim()}>
          {confirm}
        </Btn>
      </div>
    </form>
  );
}

/** One of the two confirmation dialogs in the app: sending a request, and concluding fraud. */
export function ConfirmDialog({
  title,
  children,
  confirm,
  danger = false,
  busy = false,
  confirmDisabled = false,
  onConfirm,
  onCancel,
}: {
  title: string;
  children: ReactNode;
  confirm: string;
  danger?: boolean;
  busy?: boolean;
  confirmDisabled?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>("[data-cancel]")?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onCancel();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);
  return (
    <motion.div {...fade} className="fixed inset-0 z-50 grid place-items-center bg-ink/25 p-6" onClick={onCancel}>
      <motion.div
        {...popIn}
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        className="w-full max-w-md origin-center rounded-xl bg-panel p-6 shadow-[0_24px_48px_-16px_rgba(0,0,0,0.3)]"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="confirm-title" className="text-[17px] font-semibold tracking-[-0.01em]">
          {title}
        </h2>
        <div className="mt-3 text-[14px] text-ink-2">{children}</div>
        <div className="mt-6 flex justify-end gap-2">
          <Btn kind="secondary" data-cancel onClick={onCancel} disabled={busy}>
            Cancel
          </Btn>
          <Btn kind={danger ? "danger" : "primary"} onClick={onConfirm} disabled={busy || confirmDisabled}>
            {confirm}
          </Btn>
        </div>
      </motion.div>
    </motion.div>
  );
}

/** Empty state: says what comes next. */
export function Empty({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-lg border border-dashed border-line-2 px-4 py-6 text-center text-[13px] text-muted">
      {children}
    </p>
  );
}

/** True on wide screens (≥ 1024 px): evidence docks as a column there; on phones and tablets it opens as a sheet. */
export function useWide(): boolean {
  return useSyncExternalStore(
    (l) => {
      const m = window.matchMedia("(min-width: 1024px)");
      m.addEventListener("change", l);
      return () => m.removeEventListener("change", l);
    },
    () => window.matchMedia("(min-width: 1024px)").matches,
  );
}

/** Loading text that says what is happening (never a bare spinner). */
export function Working({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-center gap-2 text-[13px] text-muted" role="status">
      <span className="wb-pulse h-1.5 w-1.5 rounded-full bg-muted" />
      {children}
    </p>
  );
}

/** A whole screen still loading: a small pill centred in the page, never pinned to its corner. */
export function PageWorking({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-1 items-center justify-center px-6 py-16">
      <p
        className="flex items-center gap-2.5 rounded-full border border-line bg-panel px-4 py-2 text-[14px] text-ink-2 shadow-[0_10px_30px_-16px_rgba(14,15,17,0.22)]"
        role="status"
      >
        <span className="wb-pulse h-2 w-2 rounded-full bg-ink-2" />
        {children}
      </p>
    </div>
  );
}

export function ErrorLine({ error }: { error?: string }) {
  return error ? <p className="text-[13px] text-ink-2">⚠ {error}</p> : null;
}
