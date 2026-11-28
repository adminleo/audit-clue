import type { ReactNode } from "react";
import { Link, NavLink, Outlet } from "react-router";
import { ConfigResponse } from "@audit-clue/contracts";
import { type Loaded, useApi } from "./api.ts";
import { Brand } from "./components/Brand.tsx";
import { PreviewRevision } from "./components/PreviewRevision.tsx";
import { TabIndicator } from "./motion.tsx";
import { RequireSession, useSession } from "./session.tsx";

/** Admin tabs: one pill each. */
const TABS = [
  { to: "/admin", label: "Evaluation" },
  { to: "/admin/users", label: "Users" },
];

const pill = ({ isActive }: { isActive: boolean }) =>
  `relative rounded-full px-3.5 py-1.5 text-[14px] transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${isActive ? "font-medium text-ink" : "text-muted hover:text-ink"}`;

function Shell() {
  const { user, logout } = useSession();
  const config = useApi("/api/config", ConfigResponse);
  const final = config.data?.dataset === "final";
  return (
    <div className="min-h-full">
      <header className="border-b border-line bg-panel">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-3 px-4 py-3 md:px-8">
          <div className="flex items-center gap-3">
            <Brand to="/app" />
            <PreviewRevision />
          </div>
          <nav aria-label="Admin" className="flex rounded-full border border-line bg-bg p-1">
            {TABS.map((t) => (
              <NavLink key={t.to} to={t.to} end className={pill}>
                {({ isActive }) => (
                  <>
                    {isActive && (
                      <TabIndicator
                        id="admin-tab"
                        className="inset-0 rounded-full bg-panel shadow-[0_1px_2px_rgba(14,15,17,0.12)]"
                      />
                    )}
                    <span className="relative z-10">{t.label}</span>
                  </>
                )}
              </NavLink>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-4 text-[13px]">
            {config.data && (
              <span
                className={`rounded px-2 py-0.5 text-[11px] font-bold tracking-[0.08em] ${final ? "bg-fraud text-white" : "bg-bg text-ink-2"}`}
              >
                {final ? "FINAL" : "PRACTICE"}
              </span>
            )}
            <Link to="/app/cases" className="text-muted hover:text-ink">
              Workbench
            </Link>
            <span className="hidden text-ink-2 sm:inline">{user.name}</span>
            <button onClick={() => void logout()} className="text-muted hover:text-ink">
              Log out
            </button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-8 md:px-8">
        {user.role === "admin" ? (
          <Outlet />
        ) : (
          <p className="text-[14px] text-ink-2">
            Evaluation is for admins: it names the culprits, which would bias anyone working the cases.
          </p>
        )}
      </main>
    </div>
  );
}

export function Layout() {
  return (
    <RequireSession>
      <Shell />
    </RequireSession>
  );
}

/** Renders loading and error states, then `children` with the data. */
export function Async<T>({ state, children }: { state: Loaded<T>; children: (data: T) => ReactNode }) {
  if (state.error) return <p className="error">{state.error}</p>;
  if (state.data === undefined) return <p className="muted">Loading…</p>;
  return <>{children(state.data)}</>;
}
