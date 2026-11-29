/** The logged-in user for the workbench. Unauthenticated visitors are sent to /login. */
import { createContext, type ReactNode, useContext, useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { type User, UserResponse } from "@audit-clue/contracts";
import { api } from "./api.ts";
import { renewDesktopSession } from "./desktop.ts";

const SessionCtx = createContext<{
  user: User;
  logout: () => Promise<void>;
  /** After a profile, picture or phone change: the server's new view of the user. */
  setUser: (user: User) => void;
} | null>(null);

export function useSession() {
  const s = useContext(SessionCtx);
  if (!s) throw new Error("useSession outside RequireSession");
  return s;
}

export function RequireSession({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const [user, setUser] = useState<User | null>(null);

  useEffect(() => {
    let live = true;
    // In the desktop app an expired session renews itself; elsewhere the renewal fails and /login follows.
    const me = () => api("/api/me", UserResponse);
    me()
      .catch(async (err: unknown) => {
        if (await renewDesktopSession()) return me();
        throw err;
      })
      .then(
        (r) => {
          if (live) setUser(r.user);
        },
        () => {
          if (live) void navigate("/login", { replace: true, state: { returnTo: pathname + search } });
        },
      );
    return () => {
      live = false;
    };
  }, [navigate, pathname, search]);

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    void navigate("/login", { replace: true });
  }

  if (!user) return <div className="p-10 text-[14px] text-muted">Loading…</div>;
  return <SessionCtx.Provider value={{ user, logout, setUser }}>{children}</SessionCtx.Provider>;
}
