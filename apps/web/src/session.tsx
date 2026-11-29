/** The logged-in user for the workbench. Unauthenticated visitors are sent to /login. */
import { createContext, type ReactNode, useContext, useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { type User, UserResponse } from "@audit-clue/contracts";
import { api } from "./api.ts";
import { renewDesktopSession } from "./desktop.ts";
import { forgetTeam } from "./team.ts";
import { openDataset } from "./dataset.ts";

const SessionCtx = createContext<{
  user: User;
  logout: () => Promise<void>;
  /** After a profile, picture or phone change: the server's new view of the user. */
  setUser: (user: User) => void;
  /**
   * The role the screens are drawn for. An admin can look at the app as an analyst sees it (no Evaluation, no Users,
   * no admin pages); it changes only what is shown: the server still checks the real role on every request.
   */
  viewRole: User["role"];
  /** True while an admin views the app as an analyst. */
  userView: boolean;
  setUserView: (on: boolean) => void;
} | null>(null);

/** Per browser: an admin who switched to the analyst view stays in it until they switch back. */
const VIEW_KEY = "audit-clue:view";
const storedUserView = () => {
  try {
    return localStorage.getItem(VIEW_KEY) === "user";
  } catch {
    return false;
  }
};

export function useSession() {
  const s = useContext(SessionCtx);
  if (!s) throw new Error("useSession outside RequireSession");
  return s;
}

/** Optional session lookup for shared components that also render in standalone tests. */
export function useSessionOptional() {
  return useContext(SessionCtx);
}

export function RequireSession({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const [user, setUser] = useState<User | null>(null);
  const [userView, setUserViewState] = useState(storedUserView);
  const setUserView = (on: boolean) => {
    setUserViewState(on);
    try {
      if (on) localStorage.setItem(VIEW_KEY, "user");
      else localStorage.removeItem(VIEW_KEY);
    } catch {
      // storage blocked: the switch still holds for this page
    }
  };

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
    forgetTeam();
    // The next person in this tab starts on the server's dataset, not on a team dataset of this one.
    openDataset(null);
    void navigate("/login", { replace: true });
  }

  if (!user) return <div className="p-10 text-[14px] text-muted">Loading…</div>;
  const asUser = user.role === "admin" && userView;
  return (
    <SessionCtx.Provider
      value={{ user, logout, setUser, viewRole: asUser ? "auditor" : user.role, userView: asUser, setUserView }}
    >
      {children}
    </SessionCtx.Provider>
  );
}
