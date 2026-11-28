import type { ReactNode } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router";
import type { Loaded } from "./api.ts";
import { RequireSession } from "./session.tsx";
import { TopBar } from "./workspace/TopBar.tsx";

const DATA_TABS = [
  { to: "/admin", label: "Overview", end: true },
  { to: "/admin/records", label: "Records" },
  { to: "/admin/figures", label: "Figures" },
];

/** No sidebar: the top bar is the only global UI. The workspace fills the screen; other pages sit in a column. */
function Shell() {
  const { pathname } = useLocation();
  const workspace = pathname === "/app" || pathname.startsWith("/app/person/") || pathname.startsWith("/app/guide");
  const admin = pathname.startsWith("/admin");

  return (
    <div className="flex h-screen flex-col">
      <TopBar />
      {workspace ? (
        <Outlet />
      ) : (
        <main className={`workbench ${admin ? "admin" : ""} min-w-0 flex-1 overflow-y-auto px-10 py-8 max-md:px-5`}>
          <div className="mx-auto max-w-6xl">
            {admin ? (
              <nav className="mb-6 flex gap-1 border-b border-line" aria-label="Data">
                {DATA_TABS.map((t) => (
                  <NavLink
                    key={t.to}
                    to={t.to}
                    end={t.end}
                    className={({ isActive }) =>
                      `-mb-px border-b-2 px-3 py-2 text-[14px] no-underline ${isActive ? "border-ink font-medium text-ink" : "border-transparent text-muted hover:text-ink"}`
                    }
                  >
                    {t.label}
                  </NavLink>
                ))}
              </nav>
            ) : (
              <Link to="/app" className="mb-4 inline-block text-[13px] text-muted">
                ← Workspace
              </Link>
            )}
            <Outlet />
          </div>
        </main>
      )}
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
