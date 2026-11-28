/**
 * The app shell: one floating pill nav, like fentlig.se's: the logo, two tabs (Analyst, Chat), the dataset badge
 * and, last, the profile menu (Account, Admin portal for admins, Log out). ⌘K opens Jump from any screen.
 */
import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Link, NavLink, Outlet, useLocation } from "react-router";
import { ConfigResponse, WbProgress } from "@audit-clue/contracts";
import { Avatar } from "../components/Avatar.tsx";
import { Mark } from "../components/Brand.tsx";
import { PreviewRevision } from "../components/PreviewRevision.tsx";
import { MOVE, popIn, TabIndicator } from "../motion.tsx";
import { RequireSession, useSession } from "../session.tsx";
import { Toaster, useLoading, useWb, WbDataProvider } from "./data.tsx";
import { DrawerProvider, FloatingDrawer } from "./drawer.tsx";
import { Jump } from "./Jump.tsx";

/** The profile button: who you are, your account, the admin portal for admins, and log out. */
function UserMenu() {
  const { user, logout } = useSession();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);
  const item = "block w-full rounded-lg px-3 py-2 text-left hover:bg-bg focus-visible:bg-bg focus-visible:outline-none";
  return (
    <div ref={box} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        className="block rounded-full transition hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        aria-label={`${user.name} menu`}
        aria-expanded={open}
        aria-haspopup="menu"
      >
        <Avatar user={user} />
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            {...popIn}
            role="menu"
            className="absolute right-0 top-12 z-50 w-60 origin-top-right rounded-2xl border border-line bg-panel p-1.5 text-[14px] shadow-[0_16px_40px_-16px_rgba(0,0,0,0.25)]"
          >
            <div className="flex items-center gap-3 px-3 pb-3 pt-2.5">
              <Avatar user={user} size={32} />
              <span className="min-w-0">
                <span className="block truncate font-medium text-ink">{user.name}</span>
                <span className="block truncate text-[12px] text-muted">{user.email}</span>
              </span>
            </div>
            <div className="mb-1 border-t border-line" />
            <Link role="menuitem" to="/app/account" onClick={() => setOpen(false)} className={item}>
              Account
            </Link>
            {user.role === "admin" && (
              <Link role="menuitem" to="/admin" onClick={() => setOpen(false)} className={item}>
                Admin portal
              </Link>
            )}
            <div className="my-1 border-t border-line" />
            <button role="menuitem" onClick={() => void logout()} className={`${item} text-muted hover:text-ink`}>
              Log out
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

const tab = ({ isActive }: { isActive: boolean }) =>
  `relative whitespace-nowrap rounded-full px-3 py-1.5 text-[14px] transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent md:px-4 md:text-[15px] ${isActive ? "font-medium text-ink" : "text-muted hover:text-ink"}`;

function Header({ progress }: { progress: WbProgress | undefined }) {
  // Practice vs Final must be unmistakable: a red badge on the Final, on every screen.
  const config = useWb("/api/config", ConfigResponse);
  const location = useLocation();
  const synthetic =
    location.pathname.replace(/\/$/, "") === "/app/cases" && !!new URLSearchParams(location.search).get("example");
  const final = config.data?.dataset === "final";
  // A case page is one card 12px in from the window; the pill sits 12px inside its top edge.
  const inCard = /^\/app\/cases\/[^/]+$/.test(location.pathname);
  return (
    // No strip of its own: the pill floats over the page, which scrolls underneath it.
    <header
      className={`pointer-events-none absolute inset-x-0 top-0 z-30 flex justify-center px-3 ${inCard ? "pt-6" : "pt-3"}`}
    >
      {/* The pill glides the 12px between a case card and the other pages, and its shadow fades with it. */}
      <motion.nav
        layout="position"
        transition={MOVE}
        aria-label="Main"
        // Inside the white case card the pill lies flat (border only); over the grey pages it floats with a shadow.
        className={`pointer-events-auto flex max-w-full items-center gap-1 rounded-full border border-line bg-panel p-1.5 transition-shadow duration-200 ${inCard ? "" : "shadow-[0_10px_30px_-12px_rgba(14,15,17,0.22)]"}`}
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
          {({ isActive }) => (
            <>
              {isActive && <TabIndicator id="main-tab" className="inset-0 rounded-full bg-bg" />}
              <span className="relative z-10">Analyst</span>
            </>
          )}
        </NavLink>
        <NavLink to="/app/chat" className={tab}>
          {({ isActive }) => (
            <>
              {isActive && <TabIndicator id="main-tab" className="inset-0 rounded-full bg-bg" />}
              <span className="relative z-10">Chat</span>
            </>
          )}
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
        <UserMenu />
      </motion.nav>
    </header>
  );
}

/** The key that resets a screen's state on navigation: one per screen; moving between cases stays inside the case page. */
const pageKey = (path: string) => path.replace(/^(\/app\/cases\/)[^/]+$/, "$1*");

function Frame() {
  const progress = useWb("/api/wb/progress", WbProgress);
  const loading = useLoading();
  const { pathname } = useLocation();
  const [jump, setJump] = useState(false);
  return (
    <div className="relative flex h-dvh flex-col">
      <Header progress={progress.data} />
      {loading && <div aria-hidden className="wb-loading absolute inset-x-0 top-0 z-40 h-[2px]" />}
      <motion.main
        layoutScroll
        // The pill's band: 12px above it (header pt-3), the 50px pill, 12px below it.
        className="flex min-h-0 flex-1 flex-col overflow-x-auto overflow-y-auto pt-[74px]"
        aria-busy={loading}
      >
        <div key={pageKey(pathname)} className="flex min-h-0 flex-1 flex-col">
          <Outlet />
        </div>
      </motion.main>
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
