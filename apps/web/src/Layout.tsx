import { type ReactNode, useEffect } from "react";
import { NavLink, Outlet, useLocation } from "react-router";
import { ConfigResponse } from "@audit-clue/contracts";
import { type Loaded, useApi } from "./api.ts";
import { Brand } from "./components/Brand.tsx";
import { RequireSession, useSession } from "./session.tsx";

type NavItem = { to: string; label: string; admin?: boolean; match?: string[]; exact?: boolean };

const NAV: { group: string; items: NavItem[] }[] = [
  {
    group: "Workbench",
    items: [
      { to: "/app", label: "Leads", exact: true, match: ["/app/person", "/app/entry", "/app/doc", "/app/zip"] },
      { to: "/app/reviews", label: "Evidence reviews" },
      { to: "/app/graph", label: "Graph" },
      { to: "/app/planner", label: "Requests" },
      { to: "/app/accuse", label: "Accusations" },
      { to: "/app/log", label: "Audit log" },
    ],
  },
  {
    group: "Data",
    items: [
      { to: "/admin", label: "Overview", exact: true },
      { to: "/admin/figures", label: "Figures" },
      { to: "/admin/records", label: "Records" },
    ],
  },
  { group: "Team", items: [{ to: "/app/users", label: "Users", admin: true }] },
];

const isActive = (path: string, n: NavItem) =>
  (n.exact ? path === n.to : path.startsWith(n.to)) || (n.match ?? []).some((m) => path.startsWith(m));

function Shell() {
  const { user, logout } = useSession();
  const { pathname } = useLocation();
  const config = useApi("/api/config", ConfigResponse);
  useEffect(() => {
    window.addEventListener("audit:budget-changed", config.reload);
    return () => window.removeEventListener("audit:budget-changed", config.reload);
  }, [config.reload]);
  const c = config.data;
  const final = c?.dataset === "final";
  const initials = user.name
    .split(" ")
    .map((p) => p[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("");

  return (
    <div className="flex min-h-full flex-col md:flex-row">
      <aside className="flex shrink-0 flex-col border-b border-line bg-panel px-3 py-3 md:sticky md:top-0 md:h-screen md:w-60 md:overflow-y-auto md:border-r md:border-b-0 md:py-5">
        <div className="px-2">
          <Brand to="/app" />
        </div>
        {c && (
          <div
            className={`mx-2 mt-6 rounded-lg border px-3 py-2.5 ${final ? "border-final/30 bg-final/5" : "border-line bg-bg"}`}
          >
            <p className={`text-[12px] font-semibold uppercase tracking-wide ${final ? "text-final" : "text-ink-2"}`}>
              {c.dataset}
            </p>
            <p className="mt-0.5 text-[12px] text-muted">{c.dry_run ? "Dry run · nothing is sent" : "Live requests"}</p>
            <div className="mt-2.5 h-1 overflow-hidden rounded-full bg-line">
              <div
                className="h-full rounded-full bg-ink"
                style={{ width: `${c.budget.limit ? Math.min(100, (c.budget.used / c.budget.limit) * 100) : 0}%` }}
              />
            </div>
            <p className="mt-1.5 text-[12px] text-muted">
              <span className="num text-ink">{c.budget.used}</span> of <span className="num">{c.budget.limit}</span>{" "}
              units
            </p>
          </div>
        )}
        <nav className="mt-3 flex gap-4 overflow-x-auto md:mt-6 md:flex-col md:gap-5 md:overflow-visible">
          {NAV.map(({ group, items }) => {
            const shown = items.filter((n) => !n.admin || user.role === "admin");
            if (!shown.length) return null;
            return (
              <div key={group} className="flex shrink-0 gap-0.5 md:flex-col">
                <p className="hidden px-2.5 pb-1 text-[11px] font-medium text-faint md:block">{group}</p>
                {shown.map((n) => (
                  <NavLink
                    key={n.to}
                    to={n.to}
                    end={n.exact}
                    className={`rounded-md px-2.5 py-1.5 text-[14px] transition ${isActive(pathname, n) ? "bg-bg font-medium text-ink" : "text-muted hover:bg-bg hover:text-ink"}`}
                  >
                    {n.label}
                  </NavLink>
                ))}
              </div>
            );
          })}
        </nav>
        <div className="mt-3 flex items-center gap-3 border-t border-line px-2 pt-2 md:mt-auto md:pt-4">
          <span className="grid h-8 w-8 place-items-center rounded-full bg-ink text-[12px] font-semibold text-white">
            {initials}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] font-medium">{user.name}</p>
            <p className="text-[12px] text-muted">{user.role}</p>
          </div>
          <button onClick={() => void logout()} className="text-[12px] text-muted hover:text-ink">
            Log out
          </button>
        </div>
      </aside>
      <main
        className={`workbench ${pathname.startsWith("/admin") ? "admin" : ""} min-w-0 flex-1 px-4 py-6 sm:px-8 lg:px-10`}
      >
        <div className="max-w-6xl">
          <Outlet />
        </div>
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
