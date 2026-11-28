/**
 * The app shell: one header with three tabs (Cases, Red flags, Chat), the dataset badge, requests used and the user
 * menu. The rest of the workflow (intake, rules, requests, report, graph) lives in the user menu.
 */
import { useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet } from "react-router";
import { ConfigResponse, WbProgress } from "@audit-clue/contracts";
import { Mark } from "../components/Brand.tsx";
import { PreviewRevision } from "../components/PreviewRevision.tsx";
import { RequireSession, useSession } from "../session.tsx";
import { Toaster, useWb, WbDataProvider } from "./data.tsx";
import { DrawerProvider, FloatingDrawer } from "./drawer.tsx";
import { n } from "./format.ts";

const MENU: { to: string; label: string }[] = [
  { to: "/app/intake", label: "Intake: what was checked" },
  { to: "/app/rules", label: "How it should work" },
  { to: "/app/requests", label: "Requests" },
  { to: "/app/report", label: "Report and accusations" },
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
          <Link to="/admin" onClick={() => setOpen(false)} className={item}>
            Admin dashboard
          </Link>
          <button onClick={() => void logout()} className={`${item} w-full text-left`}>
            Log out
          </button>
        </div>
      )}
    </div>
  );
}

const tab = ({ isActive }: { isActive: boolean }) =>
  `relative px-3 py-4 text-[15px] transition ${isActive ? "font-semibold text-ink after:absolute after:inset-x-3 after:-bottom-px after:h-[2px] after:rounded-full after:bg-accent" : "text-muted hover:text-ink"}`;

function Header({ progress }: { progress: WbProgress | undefined }) {
  // Practice vs Final must be unmistakable: a red badge on the Final, on every screen.
  const config = useWb("/api/config", ConfigResponse);
  const final = config.data?.dataset === "final";
  return (
    <header className="flex items-center gap-6 border-b border-line bg-panel px-8">
      <Link to="/app/cases" className="flex items-center gap-2.5">
        <Mark className="h-5 w-5" />
        <span className="whitespace-nowrap text-[15px] font-semibold tracking-[-0.01em]">
          {progress?.engagement ?? "…"}
        </span>
      </Link>
      <nav aria-label="Main" className="flex">
        <NavLink to="/app/cases" className={tab}>
          Cases
        </NavLink>
        <NavLink to="/app/tests" className={tab} title="The rules we ran over the whole ledger, and who they point at">
          Red flags
        </NavLink>
        <NavLink to="/app/chat" className={tab}>
          Chat
        </NavLink>
      </nav>
      <div className="ml-auto flex items-center gap-4">
        {config.data && (
          <span
            className={`whitespace-nowrap rounded px-2 py-0.5 text-[11px] font-bold tracking-[0.08em] ${final ? "bg-fraud text-white" : "bg-bg text-ink-2"}`}
          >
            {final ? "FINAL" : "PRACTICE"}
            {config.data.dry_run && " · dry run"}
          </span>
        )}
        {progress && (
          <Link
            to="/app/requests"
            className="whitespace-nowrap rounded-full border border-accent px-3 py-0.5 text-[13px] font-medium text-accent"
            title={`Each request fetches the paperwork for one ledger entry and counts against our score: fewer is better.${progress.dry_run ? " Dry run: nothing is sent." : ""}`}
          >
            <span className="num">{n(progress.requests_used)}</span> of{" "}
            <span className="num">{n(progress.request_budget)}</span> requests
          </Link>
        )}
        <PreviewRevision />
        <UserMenu />
      </div>
    </header>
  );
}

function Frame() {
  const progress = useWb("/api/wb/progress", WbProgress);
  return (
    <div className="flex h-screen flex-col">
      <Header progress={progress.data} />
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
