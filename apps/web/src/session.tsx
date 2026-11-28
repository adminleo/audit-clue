/** The logged-in user for the workbench. Unauthenticated visitors are sent to /login. */
import { createContext, type ReactNode, useContext, useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { type User, UserResponse } from "@audit-clue/contracts";
import { api } from "./api.ts";

const SessionCtx = createContext<{ user: User; logout: () => Promise<void> } | null>(null);

export function useSession() {
  const s = useContext(SessionCtx);
  if (!s) throw new Error("useSession outside RequireSession");
  return s;
}

export function RequireSession({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const [user, setUser] = useState<User | null>(null);

  useEffect(() => {
    api("/api/me", UserResponse).then(
      (r) => setUser(r.user),
      () => navigate("/login", { replace: true }),
    );
  }, [navigate]);

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    void navigate("/login", { replace: true });
  }

  if (!user) return <div className="p-10 text-[14px] text-muted">Loading…</div>;
  return <SessionCtx.Provider value={{ user, logout }}>{children}</SessionCtx.Provider>;
}
