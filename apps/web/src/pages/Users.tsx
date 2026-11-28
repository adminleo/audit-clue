import { type FormEvent, useState } from "react";
import { AuthEventsResponse, type Role, type User, UserResponse, UsersResponse } from "@audit-clue/contracts";
import { api, useApi } from "../api.ts";
import { useSession } from "../session.tsx";

const ROLES: { value: Role; label: string; what: string }[] = [
  { value: "auditor", label: "Auditor", what: "runs requests, prepares accusations" },
  { value: "viewer", label: "Viewer", what: "reads cases and evidence, e.g. a judge" },
  { value: "admin", label: "Admin", what: "everything, plus user management" },
];
const EMPTY = { name: "", email: "", phone: "", role: "auditor" as Role, password: "" };
const field =
  "mt-1.5 w-full rounded-lg border border-line-2 bg-panel px-3 py-2 text-[14px] outline-none transition focus:border-ink focus:ring-4 focus:ring-ink/5";
const send = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export function Users() {
  const { user: me } = useSession();
  const users = useApi("/api/admin/users", UsersResponse);
  const events = useApi("/api/admin/events", AuthEventsResponse);
  const [form, setForm] = useState(EMPTY);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (me.role !== "admin") return <p className="text-[14px] text-muted">Admins only.</p>;
  const reload = () => {
    users.reload();
    events.reload();
  };

  async function create(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const { user } = await api("/api/admin/users", UserResponse, send("POST", form));
      setNotice(
        `${user.name} can log in now. Share the password through another channel; the code goes to ${user.phone_hint}.`,
      );
      setForm(EMPTY);
      reload();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function toggle(u: User) {
    setError(null);
    try {
      await api(`/api/admin/users/${u.user_id}`, UserResponse, send("PATCH", { active: u.active }));
      reload();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <div className="space-y-10">
      <div>
        <h1 className="text-[26px] font-semibold tracking-[-0.025em]">Users</h1>
        <p className="mt-1 text-[14px] text-muted">Everyone logs in with a password and a code sent to their phone.</p>
        {(error || users.error) && (
          <p role="alert" className="mt-4 text-[14px] text-refutes">
            {error ?? users.error}
          </p>
        )}
        <div className="mt-5 overflow-hidden rounded-xl border border-line bg-panel">
          <table className="w-full rounded-none border-0 text-[14px]">
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Role</th>
                <th>2FA phone</th>
                <th>Created</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {users.data?.users.map((u) => (
                <tr key={u.user_id} className={u.active ? "" : "text-muted"}>
                  <td className="font-medium">
                    {u.name}
                    {u.user_id === me.user_id && <span className="ml-2 text-[12px] font-normal text-muted">you</span>}
                  </td>
                  <td className="num text-[12px]">{u.email}</td>
                  <td>{u.role}</td>
                  <td className="num text-[12px]">{u.phone_hint}</td>
                  <td className="num text-[12px] text-muted">{u.created_at.slice(0, 16).replace("T", " ")}</td>
                  <td>
                    <span className="inline-flex items-center gap-1.5">
                      <span className={`h-2 w-2 rounded-full ${u.active ? "bg-supports" : "bg-faint"}`} />
                      {u.active ? "active" : "disabled"}
                    </span>
                  </td>
                  <td className="text-right">
                    {u.user_id !== me.user_id && (
                      <button
                        onClick={() => void toggle(u)}
                        className="bg-transparent p-0 text-[13px] font-normal text-muted hover:text-ink"
                      >
                        {u.active ? "Disable" : "Enable"}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid gap-8 xl:grid-cols-[1fr_1.15fr]">
        <form onSubmit={create} className="rounded-xl border border-line bg-panel p-6">
          <h2 className="mt-0 text-[17px] font-semibold">Create user</h2>
          <label className="mt-5 block text-[13px] font-medium text-ink-2">
            Full name
            <input
              className={field}
              required
              minLength={2}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </label>
          <label className="mt-4 block text-[13px] font-medium text-ink-2">
            Email
            <input
              className={field}
              type="email"
              required
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
            />
          </label>
          <label className="mt-4 block text-[13px] font-medium text-ink-2">
            Mobile for the code
            <input
              className={`${field} num`}
              required
              pattern="\+\d{7,15}"
              placeholder="+4915112345678"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value.replace(/[^\d+]/g, "") })}
            />
          </label>
          <fieldset className="mt-4">
            <legend className="text-[13px] font-medium text-ink-2">Role</legend>
            <div className="mt-1.5 divide-y divide-line overflow-hidden rounded-lg border border-line-2">
              {ROLES.map((r) => (
                <label
                  key={r.value}
                  className={`flex cursor-pointer items-baseline gap-3 px-3 py-2.5 text-[14px] ${form.role === r.value ? "bg-bg" : ""}`}
                >
                  <input
                    type="radio"
                    name="role"
                    className="accent-ink"
                    checked={form.role === r.value}
                    onChange={() => setForm({ ...form, role: r.value })}
                  />
                  <span className="font-medium">{r.label}</span>
                  <span className="text-muted">{r.what}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <label className="mt-4 block text-[13px] font-medium text-ink-2">
            Initial password
            <input
              className={field}
              type="password"
              autoComplete="new-password"
              required
              minLength={12}
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
            />
            <span className="mt-1 block text-[12px] font-normal text-muted">
              At least 12 characters. Share it outside this tool.
            </span>
          </label>
          {notice && <p className="mt-4 text-[14px] text-supports">{notice}</p>}
          <button disabled={busy} className="mt-6">
            {busy ? "Creating…" : "Create user"}
          </button>
        </form>

        <div>
          <h2 className="mt-0 text-[17px] font-semibold">Sign-in log</h2>
          <ul className="m-0 mt-4 list-none max-h-[32rem] divide-y divide-line overflow-y-auto rounded-xl border border-line bg-panel text-[13px]">
            {!events.data?.events.length && <li className="px-4 py-3 text-muted">No events yet.</li>}
            {events.data?.events.map((e, i) => (
              <li key={i} className="flex gap-4 px-4 py-2.5">
                <span className="num w-28 shrink-0 text-[12px] text-muted">{e.ts.slice(5, 16).replace("T", " ")}</span>
                <span
                  className={`w-28 shrink-0 ${e.event.includes("failed") ? "text-refutes" : e.event === "login_ok" ? "text-supports" : ""}`}
                >
                  {e.event.replaceAll("_", " ")}
                </span>
                <span className="num truncate text-[12px] text-muted">
                  {e.email ?? users.data?.users.find((u) => u.user_id === e.user_id)?.email ?? ""} {e.detail ?? ""}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
