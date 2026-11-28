/**
 * ⌘K / Ctrl+K from any workbench screen: jump to a person, case, entry or file by typing part of a name or ID.
 * Reads /api/wb/search; a hit with a page navigates there, a hit with a source opens it in the evidence drawer.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { z } from "zod";
import { WbSearchHit } from "@audit-clue/contracts";
import { api } from "../api.ts";
import { useDrawer } from "./drawer.tsx";

const Hits = z.array(WbSearchHit);
type Hit = z.infer<typeof WbSearchHit>;

export function JumpButton({ onOpen }: { onOpen: () => void }) {
  return (
    <button
      onClick={onOpen}
      aria-label="Jump to a person, case, entry or file"
      className="flex items-center gap-2 whitespace-nowrap rounded-lg border border-line-2 px-2 py-1 text-[13px] text-muted transition hover:border-ink-2 hover:text-ink sm:px-2.5"
    >
      Jump<span className="hidden sm:inline"> to…</span>
      <kbd className="hidden rounded border border-line-2 px-1 text-[11px] text-faint sm:inline">⌘K</kbd>
    </button>
  );
}

/** The palette; `open` is owned by the shell so the header button and the shortcut share it. */
export function Jump({ open, setOpen }: { open: boolean; setOpen: (o: boolean) => void }) {
  const navigate = useNavigate();
  const drawer = useDrawer();
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  // The query the current hits answer; while it differs from what is typed, a search is still running.
  const [answered, setAnswered] = useState("");
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const close = useCallback(() => {
    setOpen(false);
    setQ("");
    setHits([]);
  }, [setOpen]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (open) close();
        else setOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, setOpen, close]);

  useEffect(() => {
    if (open) input.current?.focus();
  }, [open]);

  useEffect(() => {
    if (q.trim().length < 2) return;
    const timer = setTimeout(() => {
      api(`/api/wb/search?q=${encodeURIComponent(q)}`, Hits).then(
        (h) => {
          setHits(h);
          setAnswered(q);
          setActive(0);
        },
        () => {
          setHits([]);
          setAnswered(q);
        },
      );
    }, 150);
    return () => clearTimeout(timer);
  }, [q]);

  if (!open) return null;

  function go(h: Hit) {
    close();
    if (h.to) void navigate(h.to);
    else if (h.source_id) drawer.open(h.source_id);
  }

  const searching = q.trim().length >= 2;
  const shown = searching ? hits : [];
  const pending = searching && answered !== q;
  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-ink/20 px-4 pt-[10vh] md:pt-[14vh]"
      onMouseDown={(e) => e.target === e.currentTarget && close()}
    >
      <div
        role="dialog"
        aria-label="Jump to"
        className="wb-page w-full max-w-[560px] overflow-hidden rounded-xl border border-line bg-panel shadow-[0_24px_60px_-20px_rgba(0,0,0,0.35)]"
      >
        <input
          ref={input}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") close();
            else if (e.key === "ArrowDown") {
              e.preventDefault();
              setActive((a) => Math.min(a + 1, shown.length - 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((a) => Math.max(a - 1, 0));
            } else if (e.key === "Enter" && shown[active]) go(shown[active]);
          }}
          placeholder="Person, case, entry or file…"
          aria-label="Jump to"
          className="w-full border-b border-line bg-panel px-4 py-3 text-[15px] outline-none placeholder:text-faint"
        />
        <div className="max-h-[50vh] overflow-y-auto p-1.5">
          {!searching && (
            <p className="px-2.5 py-2 text-[13px] text-muted">
              Type two letters of a name, a person ID like p-00209, an entry ID or a file name.
            </p>
          )}
          {pending && shown.length === 0 && <p className="px-2.5 py-2 text-[13px] text-muted">Searching…</p>}
          {searching && !pending && shown.length === 0 && (
            <p className="px-2.5 py-2 text-[13px] text-muted">Nothing matches &ldquo;{q.trim()}&rdquo;.</p>
          )}
          {shown.map((h, i) => (
            <button
              key={`${h.kind}-${h.label}-${i}`}
              onMouseEnter={() => setActive(i)}
              onClick={() => go(h)}
              className={`flex w-full items-baseline gap-3 rounded-md px-2.5 py-2 text-left ${i === active ? "bg-bg" : ""}`}
            >
              <span className="w-14 shrink-0 text-[12px] text-faint">{h.kind}</span>
              <span className="truncate text-[14px] font-medium">{h.label}</span>
              <span className="truncate text-[12px] text-muted">{h.detail}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
