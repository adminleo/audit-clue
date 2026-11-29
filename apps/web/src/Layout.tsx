import type { ReactNode } from "react";
import { Navigate, Outlet } from "react-router";
import type { Loaded } from "./api.ts";
import { NavPill } from "./components/NavPill.tsx";
import { RequireSession, useSession } from "./session.tsx";
import { PAGE, PAGE_MAX } from "./page.ts";

/** Admin pages (Evaluation, Users) under the same floating pill as the workbench, at the top right. */
function Shell() {
  const { viewRole } = useSession();
  return (
    <div className="min-h-full">
      <header className="pointer-events-none sticky top-0 z-30 pt-3">
        <div className={`mx-auto flex w-full ${PAGE_MAX} justify-end px-3 md:px-5`}>
          <NavPill />
        </div>
      </header>
      <main className={PAGE}>
        {/* Evaluation names the culprits, which would bias anyone working the cases: admins only (and not while an
            admin views the app as an analyst). */}
        {viewRole === "admin" ? <Outlet /> : <Navigate to="/app/cases" replace />}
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
