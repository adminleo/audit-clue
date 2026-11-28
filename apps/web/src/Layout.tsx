import type { ReactNode } from "react";
import { Outlet } from "react-router";
import type { Loaded } from "./api.ts";
import { NavPill } from "./components/NavPill.tsx";
import { RequireSession, useSession } from "./session.tsx";

/** Admin pages (Evaluation, Users) under the same floating pill as the workbench, at the top right. */
function Shell() {
  const { user } = useSession();
  return (
    <div className="min-h-full">
      <header className="pointer-events-none sticky top-0 z-30 flex justify-end px-3 pt-3 md:px-5">
        <NavPill />
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6 md:px-8">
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
