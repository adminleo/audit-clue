/**
 * The app shell on every workbench screen: top bar (engagement, what was checked, requests used, Ask anything),
 * the six-step stepper, the floating evidence drawer and the undo toast.
 */
import { type FormEvent, useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router";
import { z } from "zod";
import { ConfigResponse, WbProgress, WbSearchHit, type WbStep } from "@audit-clue/contracts";
import { api } from "../api.ts";
import { Mark } from "../components/Brand.tsx";
import { PreviewRevision } from "../components/PreviewRevision.tsx";
import { useLlmEnabled } from "../components/llm.ts";
import { RequireSession, useSession } from "../session.tsx";
import { Toaster, useWb, WbDataProvider } from "./data.tsx";
import { DrawerProvider, FloatingDrawer, useDrawer } from "./drawer.tsx";
import { n } from "./format.ts";
import { Tick } from "./ui.tsx";

export const STEP_PATH: Record<WbStep, string> = {
  intake: "/app/intake",
  rules: "/app/rules",
  tests: "/app/tests",
  cases: "/app/cases",
  requests: "/app/requests",
  report: "/app/report",
};

const Hits = z.array(WbSearchHit);
const AskSource = z.union([
  z.object({ tx_id: z.string() }),
  z.object({ document_id: z.string(), quote: z.string() }),
  z.object({ zip_path: z.string() }),
]);
const Answer = z.object({ sentences: z.array(z.object({ text: z.string(), sources: z.array(AskSource) })) });

const sourceIdOf = (s: z.infer<typeof AskSource>) =>
  "tx_id" in s ? `tx:${s.tx_id}` : "zip_path" in s ? `zip:${s.zip_path}` : `doc:${s.document_id}`;

/** "Ask anything…": jumps to people, cases, entries and files as you type; asks Gemini on Enter when it is on. */
function AskBox() {
  const navigate = useNavigate();
  const { open } = useDrawer();
  const llm = useLlmEnabled();
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<z.infer<typeof Hits>>([]);
  const [focused, setFocused] = useState(false);
  const [answer, setAnswer] = useState<z.infer<typeof Answer> | null>(null);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (q.trim().length < 2) return;
    const timer = setTimeout(() => {
      api(`/api/wb/search?q=${encodeURIComponent(q)}`, Hits).then(setHits, () => setHits([]));
    }, 150);
    return () => clearTimeout(timer);
  }, [q]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setFocused(false);
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, []);

  function go(h: z.infer<typeof WbSearchHit>) {
    setFocused(false);
    setQ("");
    if (h.to) void navigate(h.to);
    else if (h.source_id) open(h.source_id);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!llm) {
      if (hits[0]) go(hits[0]);
      return;
    }
    setAsking(true);
    setError(null);
    try {
      setAnswer(
        await api("/api/llm/ask", Answer, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ question: q }),
        }),
      );
    } catch (err) {
      setError((err as Error).message);
    }
    setAsking(false);
  }

  const shown = q.trim().length >= 2 ? hits : [];
  return (
    <div ref={box} className="relative w-[340px]">
      <form onSubmit={submit}>
        <input
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setAnswer(null);
          }}
          onFocus={() => setFocused(true)}
          placeholder="Ask anything…"
          aria-label="Ask anything"
          className="w-full rounded-lg border border-line-2 bg-bg px-3 py-1.5 text-[14px] outline-none transition placeholder:text-faint focus:border-ink-2 focus:bg-panel"
        />
      </form>
      {focused && (shown.length > 0 || answer || asking || error || (llm && q.trim().length >= 2)) && (
        <div className="absolute right-0 top-[calc(100%+6px)] z-50 w-[440px] rounded-xl border border-line bg-panel p-2 shadow-[0_16px_40px_-16px_rgba(0,0,0,0.25)]">
          {llm && q.trim().length >= 2 && !answer && !asking && (
            <p className="px-2 py-1.5 text-[12px] text-muted">
              Press Enter to ask Gemini; every sentence it answers comes with its source.
            </p>
          )}
          {asking && (
            <p className="px-2 py-1.5 text-[13px] text-muted">Reading the cases and the ledger for an answer…</p>
          )}
          {error && <p className="px-2 py-1.5 text-[13px] text-ink-2">⚠ {error}</p>}
          {answer && (
            <div className="space-y-2 px-2 py-1.5 text-[13px]">
              {answer.sentences.map((s, i) => (
                <p key={i}>
                  {s.text}{" "}
                  {s.sources.map((src, j) => (
                    <button
                      key={j}
                      onClick={() => open(sourceIdOf(src))}
                      className="num text-[11px] text-accent hover:underline"
                    >
                      [{"tx_id" in src ? src.tx_id : "zip_path" in src ? src.zip_path : src.document_id}]
                    </button>
                  ))}
                </p>
              ))}
            </div>
          )}
          {shown.map((h, i) => (
            <button
              key={`${h.kind}-${h.label}-${i}`}
              onClick={() => go(h)}
              className="flex w-full items-baseline gap-3 rounded-md px-2 py-1.5 text-left hover:bg-bg"
            >
              <span className="w-14 shrink-0 text-[11px] uppercase tracking-wide text-faint">{h.kind}</span>
              <span className="truncate text-[13px] font-medium">{h.label}</span>
              <span className="truncate text-[12px] text-muted">{h.detail}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Stepper({ progress }: { progress: WbProgress | undefined }) {
  const { pathname } = useLocation();
  const steps = progress?.steps ?? [];
  const current = steps.findIndex((s) => pathname.startsWith(STEP_PATH[s.step]));
  return (
    <nav aria-label="Steps" className="flex gap-1 border-b border-line bg-panel px-8">
      {steps.map((s, i) => {
        const isCurrent = i === current;
        const later = i > current && !s.done;
        return (
          <NavLink
            key={s.step}
            to={STEP_PATH[s.step]}
            title={s.summary}
            className={`relative flex items-center gap-1.5 px-3 py-3 text-[14px] transition ${
              isCurrent ? "font-semibold text-ink" : later ? "text-faint hover:text-muted" : "text-ink-2 hover:text-ink"
            }`}
          >
            {s.done && <Tick className="h-3.5 w-3.5" />}
            <span className="num mr-0.5 text-[11px] text-faint">{i + 1}</span>
            {s.label}
            {isCurrent && <span className="absolute inset-x-3 -bottom-px h-[2px] rounded-full bg-accent" />}
          </NavLink>
        );
      })}
    </nav>
  );
}

function UserMenu() {
  const { user, logout } = useSession();
  const [open, setOpen] = useState(false);
  const initials = user.name
    .split(" ")
    .map((p) => p[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("");
  return (
    <div className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        className="grid h-8 w-8 place-items-center rounded-full bg-ink text-[12px] font-semibold text-white"
        aria-label={`${user.name} menu`}
      >
        {initials}
      </button>
      {open && (
        <div className="absolute right-0 top-10 z-50 w-56 rounded-xl border border-line bg-panel p-1.5 text-[14px] shadow-[0_16px_40px_-16px_rgba(0,0,0,0.25)]">
          <p className="px-2.5 py-1.5 text-[12px] text-muted">
            {user.name} · {user.role}
          </p>
          <Link to="/app/account" onClick={() => setOpen(false)} className="block rounded-md px-2.5 py-1.5 hover:bg-bg">
            Your account and passkeys
          </Link>
          <Link to="/admin" onClick={() => setOpen(false)} className="block rounded-md px-2.5 py-1.5 hover:bg-bg">
            Admin dashboard
          </Link>
          <button onClick={() => void logout()} className="block w-full rounded-md px-2.5 py-1.5 text-left hover:bg-bg">
            Log out
          </button>
        </div>
      )}
    </div>
  );
}

function TopBar({ progress }: { progress: WbProgress | undefined }) {
  // Practice vs Final must be unmistakable: a red badge on the Final, on every screen.
  const config = useWb("/api/config", ConfigResponse);
  const final = config.data?.dataset === "final";
  return (
    <header className="flex items-center gap-6 border-b border-line bg-panel px-8 py-3">
      <div>
        <Link to="/app/cases" className="flex items-center gap-2.5">
          <Mark className="h-5 w-5" />
          <span className="whitespace-nowrap text-[15px] font-semibold tracking-[-0.01em]">
            {progress?.engagement ?? "…"}
          </span>
        </Link>
        <PreviewRevision />
      </div>
      {config.data && (
        <span
          className={`whitespace-nowrap rounded px-2 py-0.5 text-[11px] font-bold tracking-[0.08em] ${final ? "bg-fraud text-white" : "bg-bg text-ink-2"}`}
        >
          {final ? "FINAL" : "PRACTICE"}
          {config.data.dry_run && " · dry run"}
        </span>
      )}
      {progress && (
        <>
          <span className="hidden whitespace-nowrap text-[13px] text-muted xl:inline">
            Checked for you:{" "}
            <Link
              to="/app/intake/ledger"
              className="num underline decoration-faint decoration-dotted underline-offset-[3px] hover:decoration-ink"
            >
              {n(progress.ledger_lines)}
            </Link>{" "}
            ledger lines ·{" "}
            <Link
              to="/app/intake"
              className="num underline decoration-faint decoration-dotted underline-offset-[3px] hover:decoration-ink"
            >
              {n(progress.record_files)}
            </Link>{" "}
            record files
          </span>
          <Link
            to="/app/requests"
            className="whitespace-nowrap rounded-full border border-accent px-3 py-0.5 text-[13px] font-medium text-accent"
            title={`Each request fetches the paperwork for one ledger entry and counts against our score: fewer is better.${progress.dry_run ? " Dry run: nothing is sent." : ""}`}
          >
            <span className="num">{n(progress.requests_used)}</span> of{" "}
            <span className="num">{n(progress.request_budget)}</span> requests
          </Link>
        </>
      )}
      <div className="ml-auto flex items-center gap-4">
        <AskBox />
        <UserMenu />
      </div>
    </header>
  );
}

function Frame() {
  const progress = useWb("/api/wb/progress", WbProgress);
  return (
    <div className="flex h-screen flex-col">
      <TopBar progress={progress.data} />
      <Stepper progress={progress.data} />
      <main className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <Outlet />
      </main>
      <FloatingDrawer />
      <Toaster />
    </div>
  );
}

export function WorkbenchShell() {
  return (
    <RequireSession>
      <WbDataProvider>
        <DrawerProvider>
          <Frame />
        </DrawerProvider>
      </WbDataProvider>
    </RequireSession>
  );
}
