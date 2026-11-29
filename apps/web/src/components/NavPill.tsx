/**
 * The one nav, on every screen (workbench and admin): a floating pill at the top right with the logo, the tabs
 * (Analyst first; Evaluation, Datasets and Users for admins), the dataset badge and, last, the profile button. It reads only
 * the session and /api/config, so it works outside the workbench's data provider too.
 */
import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Link, NavLink, useLocation, useNavigate } from "react-router";
import { ConfigResponse } from "@audit-clue/contracts";
import { useApi } from "../api.ts";
import { useOpenDataset } from "../dataset.ts";
import { useDesktop } from "../desktop.ts";
import { MOVE, popIn, TabIndicator } from "../motion.tsx";
import { useSession } from "../session.tsx";
import { Avatar } from "./Avatar.tsx";
import { Mark } from "./Brand.tsx";
import { PreviewRevision } from "./PreviewRevision.tsx";

/** The profile button: who you are, your account, for admins the view switch, and log out. */
function UserMenu() {
  const { user, logout, userView, setUserView } = useSession();
  const navigate = useNavigate();
  const location = useLocation();
  // The desktop app has one local user: Settings (keys, data) instead of logging out.
  const desktop = Boolean(useDesktop().data);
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
              <div className="px-3 pb-1.5 pt-2">
                <p id="view-as" className="text-[12px] text-muted">
                  View as
                </p>
                <div
                  role="radiogroup"
                  aria-labelledby="view-as"
                  className="relative mt-1.5 grid grid-cols-2 rounded-full border border-line bg-bg p-0.5"
                >
                  {[
                    { label: "Admin", on: !userView, pick: false },
                    { label: "Analyst", on: userView, pick: true },
                  ].map((o) => (
                    <button
                      key={o.label}
                      type="button"
                      role="radio"
                      aria-checked={o.on}
                      onClick={() => {
                        setUserView(o.pick);
                        // The analyst view has no admin pages: leave one when switching to it.
                        if (o.pick && location.pathname.startsWith("/admin")) void navigate("/app/cases");
                      }}
                      className={`relative rounded-full px-3 py-1 text-[13px] transition-colors focus-visible:outline-2 focus-visible:outline-accent ${o.on ? "font-medium text-ink" : "text-muted hover:text-ink"}`}
                    >
                      {o.on && <TabIndicator id="view-as" className="inset-0 rounded-full bg-panel shadow-sm" />}
                      <span className="relative z-10">{o.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            {desktop ? (
              <Link role="menuitem" to="/app/settings" onClick={() => setOpen(false)} className={item}>
                Settings
              </Link>
            ) : (
              <>
                <div className="my-1 border-t border-line" />
                <button role="menuitem" onClick={() => void logout()} className={`${item} text-muted hover:text-ink`}>
                  Log out
                </button>
              </>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

const tab = ({ isActive }: { isActive: boolean }) =>
  // Phones: an admin's four tabs, the logo and the profile button fit 390 px only with the tighter padding.
  `relative whitespace-nowrap rounded-full px-1.5 py-1.5 text-[14px] transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:px-3 ${isActive ? "font-medium text-ink" : "text-muted hover:text-ink"}`;

/**
 * The pill itself. `flat` lies it inside a white card (border only); otherwise it floats with a shadow. `engagement`
 * titles the logo.
 */
export function NavPill({ flat = false, engagement }: { flat?: boolean; engagement?: string }) {
  const { user, viewRole, userView, setUserView } = useSession();
  const location = useLocation();
  // The server's own dataset matters only on the admin pages (Evaluation scores it); the Analyst works on the shared
  // dataset that is open, never on a fallback, so the workbench does not ask.
  const open = useOpenDataset();
  const config = useApi(location.pathname.startsWith("/admin") ? "/api/config" : null, ConfigResponse);
  // A synthetic company: its overview (?example=…) and its people's case cards (/app/cases/x-<company>~<person>).
  const synthetic =
    (location.pathname.replace(/\/$/, "") === "/app/cases" && !!new URLSearchParams(location.search).get("example")) ||
    location.pathname.startsWith("/app/cases/x-");
  const final = config.data?.configured_dataset === "final" || open === "final";
  // Everyone gets Analyst and Datasets (process a company's files, share them with the team); admins also get
  // Evaluation and Users, unless they view the app as an analyst.
  const tabs = [
    { to: "/app/cases", label: "Analyst", end: false },
    { to: "/app/accuse", label: "Accuse", end: true },
    { to: "/app/datasets", label: "Datasets", end: true },
    ...(viewRole === "admin"
      ? [
          { to: "/admin", label: "Evaluation", end: true },
          { to: "/admin/users", label: "Users", end: true },
        ]
      : []),
  ];
  return (
    <motion.nav
      layout="position"
      transition={MOVE}
      aria-label="Main"
      className={`pointer-events-auto flex max-w-full items-center gap-1 rounded-full border border-line bg-panel p-1.5 transition-shadow duration-200 ${flat ? "" : "shadow-[0_10px_30px_-12px_rgba(14,15,17,0.22)]"}`}
    >
      <Link
        to="/app/cases"
        title={engagement}
        aria-label={`${engagement ?? "Audit Clue"}: Analyst`}
        className="ml-0.5 mr-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-accent sm:ml-1 sm:mr-1"
      >
        <Mark className="h-6 w-6" />
      </Link>
      {tabs.map((t) => (
        <NavLink key={t.to} to={t.to} end={t.end} className={tab}>
          {({ isActive }) => (
            <>
              {isActive && <TabIndicator id="main-tab" className="inset-0 rounded-full bg-bg" />}
              <span className="relative z-10">{t.label}</span>
            </>
          )}
        </NavLink>
      ))}
      {/* The admin pages label the Final the server scores (red); a synthetic example opened from Evaluation is labelled too. */}
      {(final || synthetic) && (
        <span
          className={`ml-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-bold tracking-[0.08em] ${final && !synthetic ? "bg-fraud text-white" : "bg-bg text-ink-2"}`}
          title={
            synthetic ? "Simulated ledger and documents" : config.data?.dry_run ? "Dry run: nothing is sent" : undefined
          }
        >
          {synthetic ? "SYNTHETIC" : "FINAL"}
        </span>
      )}
      {userView && (
        <button
          type="button"
          onClick={() => setUserView(false)}
          title={`You are seeing the app as an analyst does. Back to the admin view (${user.name}).`}
          className="ml-1 whitespace-nowrap rounded-full border border-line-2 px-2 py-0.5 text-[11px] font-semibold tracking-[0.04em] text-ink-2 hover:border-ink-2 hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
        >
          Analyst view
        </button>
      )}
      <PreviewRevision />
      <span className="ml-1">
        <UserMenu />
      </span>
    </motion.nav>
  );
}
