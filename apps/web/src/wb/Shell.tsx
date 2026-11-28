/**
 * The app shell: one header with two tabs (Detected, Chat), the dataset badge, requests used and the user
 * menu. The rest (red flags, intake, rules, requests, report, graph) lives in the user menu.
 */
import { useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router";
import { ConfigResponse, WbProgress } from "@audit-clue/contracts";
import { Mark } from "../components/Brand.tsx";
import { PreviewRevision } from "../components/PreviewRevision.tsx";
import { RequireSession, useSession } from "../session.tsx";
import { Toaster, useLoading, useWb, WbDataProvider } from "./data.tsx";
import { DrawerProvider, FloatingDrawer } from "./drawer.tsx";
import { n } from "./format.ts";
import { Jump, JumpButton } from "./Jump.tsx";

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

function UserMenu() {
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
        className="grid h-8 w-8 place-items-center rounded-full bg-ink text-[12px] font-semibold text-white"
        aria-label={`${user.name} menu`}
      >
        {initials}
      </button>
      {open && (
        <div className="absolute right-0 top-10 z-50 w-60 rounded-xl border border-line bg-panel p-1.5 text-[14px] shadow-[0_16px_40px_-16px_rgba(0,0,0,0.25)]">
          <p className="px-2.5 py-1.5 text-[12px] text-muted">
            {user.name} · {user.role}
          </p>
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
  `relative whitespace-nowrap px-1.5 py-4 text-[14px] transition md:px-3 md:text-[15px] ${isActive ? "font-semibold text-ink after:absolute after:inset-x-3 after:-bottom-px after:h-[2px] after:rounded-full after:bg-accent" : "text-muted hover:text-ink"}`;

function Header({ progress, onJump }: { progress: WbProgress | undefined; onJump: () => void }) {
  // Practice vs Final must be unmistakable: a red badge on the Final, on every screen.
  const config = useWb("/api/config", ConfigResponse);
  const final = config.data?.dataset === "final";
  return (
    <header className="flex items-center gap-3 border-b border-line bg-panel px-4 md:gap-6 md:px-8">
      <Link to="/app/cases" className="flex items-center gap-2.5">
        <Mark className="h-5 w-5" />
        <span className="hidden whitespace-nowrap text-[15px] font-semibold tracking-[-0.01em] md:inline">
          {progress?.engagement ?? "…"}
        </span>
      </Link>
      <nav aria-label="Main" className="flex shrink-0">
        <NavLink to="/app/cases" className={tab} title="The people the evidence points at">
          Detected
        </NavLink>
        <NavLink to="/app/chat" className={tab}>
          Chat
        </NavLink>
      </nav>
      <div className="ml-auto flex items-center gap-2 md:gap-4">
        {/* Phones: the header has no room; ⌘K still opens it from a keyboard. */}
        <span className="hidden sm:contents">
          <JumpButton onOpen={onJump} />
        </span>
        {config.data && (
          <span
            className={`whitespace-nowrap rounded px-2 py-0.5 text-[11px] font-bold tracking-[0.08em] ${final ? "bg-fraud text-white" : "hidden bg-bg text-ink-2 sm:inline"}`}
          >
            {final ? "FINAL" : "PRACTICE"}
            {config.data.dry_run && <span className="hidden sm:inline"> · dry run</span>}
          </span>
        )}
        {progress && (
          // Efficiency, as judged: requests used per person proven (last proof check "proven"). Desktop only.
          <span
            className="hidden whitespace-nowrap text-[13px] text-ink-2 lg:inline"
            title="Requests used ÷ people whose accusation the proof check calls proven. Fewer is better."
          >
            {progress.proven_people ? (
              <>
                <span className="num font-semibold">
                  {(progress.requests_used / progress.proven_people).toFixed(1).replace(/\.0$/, "")}
                </span>{" "}
                requests per proven person
              </>
            ) : (
              "No one proven yet"
            )}
          </span>
        )}
        {progress && (
          <Link
            to="/app/requests"
            className="whitespace-nowrap rounded-full border border-accent px-2 py-0.5 text-[13px] font-medium text-accent sm:px-3"
            title={`Each request fetches the paperwork for one ledger entry and counts against our score: fewer is better.${progress.dry_run ? " Dry run: nothing is sent." : ""}`}
          >
            <span className="num">{n(progress.requests_used)}</span>
            <span className="hidden sm:inline"> of </span>
            <span className="sm:hidden">/</span>
            <span className="num">{n(progress.request_budget)}</span>
            <span className="hidden sm:inline"> requests</span>
          </Link>
        )}
        <PreviewRevision />
        <UserMenu />
      </div>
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
    <div className="flex h-dvh flex-col">
      <div className="relative">
        <Header progress={progress.data} onJump={() => setJump(true)} />
        {loading && <div aria-hidden className="wb-loading absolute inset-x-0 -bottom-px h-[2px]" />}
      </div>
      <main className="flex min-h-0 flex-1 flex-col overflow-x-auto overflow-y-auto" aria-busy={loading}>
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
