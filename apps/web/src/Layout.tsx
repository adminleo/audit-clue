import type { ReactNode } from "react";
import { NavLink, Outlet } from "react-router";
import { ConfigResponse } from "@audit-clue/contracts";
import { type Loaded, useApi } from "./api.ts";

const NAV = [
  ["/", "Leads"],
  ["/planner", "Planner"],
  ["/accuse", "Accusations"],
  ["/log", "Log"],
] as const;

export function Layout() {
  const config = useApi("/api/config", ConfigResponse);
  const c = config.data;
  return (
    <>
      <header>
        <strong>Audit Clue</strong>
        <nav>
          {NAV.map(([to, label]) => (
            <NavLink key={to} to={to} end={to === "/"}>
              {label}
            </NavLink>
          ))}
        </nav>
        {c && (
          <div className="meta">
            <span className={`badge ${c.dataset}`}>{c.dataset.toUpperCase()}</span>
            {c.dry_run && <span className="badge dry">DRY RUN</span>}
            <span title="metered units used / budget">
              units {c.budget.used} / {c.budget.limit}
            </span>
          </div>
        )}
      </header>
      <main>
        <Outlet />
      </main>
    </>
  );
}

/** Renders loading and error states, then `children` with the data. */
export function Async<T>({ state, children }: { state: Loaded<T>; children: (data: T) => ReactNode }) {
  if (state.error) return <p className="error">{state.error}</p>;
  if (state.data === undefined) return <p className="muted">Loading…</p>;
  return <>{children(state.data)}</>;
}
