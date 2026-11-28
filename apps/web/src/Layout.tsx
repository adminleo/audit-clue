import type { ReactNode } from "react";
import { Link, NavLink, Outlet } from "react-router";
import { ConfigResponse } from "@audit-clue/contracts";
import { type Loaded, useApi } from "./api.ts";

type NavItem = readonly [to: string, label: string];

export const APP_NAV: readonly NavItem[] = [
  ["/app", "Leads"],
  ["/app/planner", "Planner"],
  ["/app/accuse", "Accusations"],
  ["/app/log", "Log"],
];

export const ADMIN_NAV: readonly NavItem[] = [
  ["/admin", "Overview"],
  ["/admin/figures", "Figures"],
  ["/admin/records", "Records"],
];

/** Dataset badge, dry-run flag and unit meter, shown on every page (PAGES.md). */
export function DatasetMeta() {
  const { data: c } = useApi("/api/config", ConfigResponse);
  if (!c) return null;
  return (
    <div className="meta">
      <span className={`badge ${c.dataset}`}>{c.dataset.toUpperCase()}</span>
      {c.dry_run && <span className="badge dry">DRY RUN</span>}
      <span title="metered units used / budget">
        units {c.budget.used} / {c.budget.limit}
      </span>
    </div>
  );
}

export function Layout({ area, nav, other }: { area: string; nav: readonly NavItem[]; other: NavItem }) {
  return (
    <>
      <header className="app-header">
        <Link to="/" className="brand">
          Audit Clue <span className="muted">{area}</span>
        </Link>
        <nav>
          {nav.map(([to, label]) => (
            <NavLink key={to} to={to} end={to === nav[0]?.[0]}>
              {label}
            </NavLink>
          ))}
        </nav>
        <DatasetMeta />
        <Link to={other[0]} className="switch">
          {other[1]}
        </Link>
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
