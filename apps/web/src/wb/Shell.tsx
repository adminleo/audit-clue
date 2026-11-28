/**
 * The app shell: one floating pill nav, like fentlig.se's: the logo, two tabs (Analyst, Chat), the dataset badge
 * and, last, the profile menu. The rest (red flags, intake, rules, requests, report, graph, ⌘K jump) lives in the
 * profile menu.
 */
import { useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router";
import { ConfigResponse, WbProgress } from "@audit-clue/contracts";
import { Mark } from "../components/Brand.tsx";
import { PreviewRevision } from "../components/PreviewRevision.tsx";
import { RequireSession, useSession } from "../session.tsx";
import { Toaster, useLoading, useWb, WbDataProvider } from "./data.tsx";
import { DrawerProvider, FloatingDrawer } from "./drawer.tsx";
import { Jump } from "./Jump.tsx";

const MENU: { to: string; label: string }[] = [
  { to: "/app/tests", label: "How we found them (red flags)" },
  { to: "/app/intake", label: "Intake: what was checked" },
  { to: "/app/rules", label: "How it should work" },
  { to: "/app/requests", label: "Requests" },
  { to: "/app/report", label: "Report and accusations" },
  { to: "/app/leads", label: "Investigation leads" },
  { to: "/app/reviews", label: "Evidence reviews" },
  { to: "/app/graph", label: "Evidence graph" },
];

function UserMenu({ onJump }: { onJump: () => void }) {
  const { user, logout } = useSession();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [open]);
  const initials = user.name
    .split(" ")
    .map((p) => p[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("");
  const item = "block rounded-md px-2.5 py-1.5 hover:bg-bg";
  return (
    <div ref={box} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        className="grid h-9 w-9 place-items-center rounded-full bg-ink text-[12px] font-semibold text-white transition hover:bg-ink-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        aria-label={`${user.name} menu`}
        aria-expanded={open}
      >
        {initials}
      </button>
      {open && (
        <div className="absolute right-0 top-12 z-50 w-64 rounded-2xl border border-line bg-panel p-1.5 text-[14px] shadow-[0_16px_40px_-16px_rgba(0,0,0,0.25)]">
          <p className="px-2.5 py-1.5 text-[12px] text-muted">
            {user.name} · {user.role}
          </p>
          <button
            onClick={() => {
              setOpen(false);
              onJump();
            }}
            className={`${item} flex w-full items-center justify-between text-left`}
          >
            Jump to a person, case or file
            <kbd className="rounded border border-line-2 px-1 text-[11px] text-faint">⌘K</kbd>
          </button>
          <div className="my-1 border-t border-line" />
          {MENU.map((m) => (
            <Link key={m.to} to={m.to} onClick={() => setOpen(false)} className={item}>
              {m.label}
            </Link>
          ))}
          <div className="my-1 border-t border-line" />
          <Link to="/app/account" onClick={() => setOpen(false)} className={item}>
            Your account and passkeys
          </Link>
          {user.role === "admin" && (
            <Link to="/admin" onClick={() => setOpen(false)} className={item}>
              Evaluation (admin)
            </Link>
          )}
          <button onClick={() => void logout()} className={`${item} w-full text-left`}>
            Log out
          </button>
        </div>
      )}
    </div>
  );
}

const tab = ({ isActive }: { isActive: boolean }) =>
  `whitespace-nowrap rounded-full px-3 py-1.5 text-[14px] transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent md:px-4 md:text-[15px] ${isActive ? "bg-bg font-medium text-ink" : "text-muted hover:text-ink"}`;

function Header({ progress, onJump }: { progress: WbProgress | undefined; onJump: () => void }) {
  // Practice vs Final must be unmistakable: a red badge on the Final, on every screen.
  const config = useWb("/api/config", ConfigResponse);
  const location = useLocation();
  const synthetic =
    location.pathname.replace(/\/$/, "") === "/app/cases" && !!new URLSearchParams(location.search).get("example");
  const final = config.data?.dataset === "final";
  return (
    // No strip of its own: the pill floats over the page, which scrolls underneath it.
    <header className="pointer-events-none absolute inset-x-0 top-0 z-30 flex justify-center px-3 pt-3">
      <nav
        aria-label="Main"
        className="pointer-events-auto flex max-w-full items-center gap-1 rounded-full border border-line bg-panel p-1.5 shadow-[0_10px_30px_-12px_rgba(14,15,17,0.22)]"
      >
        <Link
          to="/app/cases"
          title={progress?.engagement}
          aria-label={`${progress?.engagement ?? "Audit Clue"}: Analyst`}
          className="mx-1 grid h-8 w-8 shrink-0 place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-accent"
        >
          <Mark className="h-6 w-6" />
        </Link>
        <NavLink to="/app/cases" className={tab} title="The people the evidence points at">
          Analyst
        </NavLink>
        <NavLink to="/app/chat" className={tab}>
          Chat
        </NavLink>
        <span aria-hidden className="mx-1 h-5 w-px shrink-0 bg-line-2" />
        {config.data && (
          <span
            className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-bold tracking-[0.08em] ${final && !synthetic ? "bg-fraud text-white" : "hidden bg-bg text-ink-2 sm:inline"}`}
            title={
              synthetic
                ? "Simulated ledger and documents"
                : config.data.dry_run
                  ? "Dry run: nothing is sent"
                  : undefined
            }
          >
            {synthetic ? "SYNTHETIC" : final ? "FINAL" : "PRACTICE"}
          </span>
        )}
        <PreviewRevision />
        <UserMenu onJump={onJump} />
      </nav>
    </header>
  );
}

/** The key that replays the page animation: one per screen; moving between cases animates inside the case page. */
const pageKey = (path: string) => path.replace(/^(\/app\/cases\/)[^/]+$/, "$1*");

function Frame() {
  const progress = useWb("/api/wb/progress", WbProgress);
  const loading = useLoading();
  const { pathname } = useLocation();
  const [jump, setJump] = useState(false);
  return (
    <div className="relative flex h-dvh flex-col">
      <Header progress={progress.data} onJump={() => setJump(true)} />
      {loading && <div aria-hidden className="wb-loading absolute inset-x-0 top-0 z-40 h-[2px]" />}
      <main className="flex min-h-0 flex-1 flex-col overflow-x-auto overflow-y-auto pt-[68px]" aria-busy={loading}>
        <div key={pageKey(pathname)} className="wb-page flex min-h-0 flex-1 flex-col">
          <Outlet />
        </div>
      </main>
      <FloatingDrawer />
      <Jump open={jump} setOpen={setJump} />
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
