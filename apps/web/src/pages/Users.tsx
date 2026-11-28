import { type FormEvent, useState } from "react";
import { browserSupportsWebAuthn, startRegistration } from "@simplewebauthn/browser";
import {
  AuthEventsResponse,
  PasskeysResponse,
  type Role,
  type User,
  UserResponse,
  UsersResponse,
  WebauthnOptions,
} from "@audit-clue/contracts";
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
  return (
    <div className="space-y-10">
      <MyPasskeys />
      {me.role === "admin" && <UserAdmin me={me} />}
    </div>
  );
}

/** The logged-in user's passkeys: add one on this device, remove old ones. */
function MyPasskeys() {
  const keys = useApi("/api/auth/passkeys", PasskeysResponse);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const supported = browserSupportsWebAuthn();

  async function add() {
    setBusy(true);
    setError(null);
    try {
      const { ticket, options } = await api("/api/auth/passkey/register/options", WebauthnOptions, send("POST", {}));
      const response = await startRegistration({ optionsJSON: options as never });
      await api("/api/auth/passkey/register", PasskeysResponse, send("POST", { ticket, response }));
      keys.reload();
    } catch (err) {
      const e = err as Error;
      setError(e.name === "NotAllowedError" ? "Passkey cancelled." : e.message);
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    setError(null);
    try {
      await api(`/api/auth/passkeys/${encodeURIComponent(id)}`, PasskeysResponse, { method: "DELETE" });
      keys.reload();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  const list = keys.data?.passkeys ?? [];
  return (
    <div>
      <h1 className="text-[26px] font-semibold tracking-[-0.025em]">Your passkeys</h1>
      <p className="mt-1 max-w-2xl text-[14px] text-muted">
        A passkey logs you in with Touch ID, Face ID or your device PIN, no password. Once you add one, your password no
        longer works for login. Releasing an accusation always needs the confirmation on your phone as well.
      </p>
      {(error || keys.error) && (
        <p role="alert" className="mt-3 text-[14px] text-refutes">
          {error ?? keys.error}
        </p>
      )}
      <ul className="m-0 mt-4 max-w-2xl list-none divide-y divide-line rounded-xl border border-line bg-panel p-0 text-[14px]">
        {!list.length && <li className="px-4 py-3 text-muted">No passkey yet.</li>}
        {list.map((k) => (
          <li key={k.credential_id} className="flex items-center gap-4 px-4 py-2.5">
            <span className="font-medium">Passkey</span>
            <span className="num text-[12px] text-muted">added {k.created_at.slice(0, 16).replace("T", " ")}</span>
            <span className="num text-[12px] text-muted">
              {k.last_used_at ? `last used ${k.last_used_at.slice(0, 16).replace("T", " ")}` : "not used yet"}
            </span>
            <button
              onClick={() => void remove(k.credential_id)}
              className="ml-auto bg-transparent p-0 text-[13px] font-normal text-muted hover:text-ink"
            >
              Remove
            </button>
          </li>
        ))}
      </ul>
      {supported ? (
        <button disabled={busy} onClick={() => void add()} className="mt-4">
          {busy ? "Waiting for your device…" : "Add passkey"}
        </button>
      ) : (
        <p className="mt-4 text-[13px] text-muted">This browser does not support passkeys.</p>
      )}
    </div>
  );
}

function UserAdmin({ me }: { me: User }) {
  const users = useApi("/api/admin/users", UsersResponse);
  const events = useApi("/api/admin/events", AuthEventsResponse);
  const [form, setForm] = useState(EMPTY);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [decided, setDecided] = useState<string | null>(null);
  const [pendingRole, setPendingRole] = useState<Record<string, Role>>({});
  const pending = users.data?.users.filter((u) => u.status === "pending") ?? [];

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

  async function decide(u: User, action: "approve" | "reject") {
    setError(null);
    try {
      const body = action === "approve" ? { role: pendingRole[u.user_id] ?? "viewer" } : {};
      const { user } = await api(`/api/admin/users/${u.user_id}/${action}`, UserResponse, send("POST", body));
      setDecided(action === "approve" ? `${user.name} can log in now as ${user.role}.` : `${user.name} was rejected.`);
      reload();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function toggle(u: User) {
    setError(null);
    try {
      await api(`/api/admin/users/${u.user_id}`, UserResponse, send("PATCH", { active: !u.active }));
      reload();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <div className="space-y-10">
      <div>
        <h2 className="mt-0 text-[22px] font-semibold tracking-[-0.025em]">Users</h2>
        <p className="mt-1 text-[14px] text-muted">
          Everyone logs in with a passkey, or a password and a confirmation on their phone.
        </p>
        {(error || users.error) && (
          <p role="alert" className="mt-4 text-[14px] text-refutes">
            {error ?? users.error}
          </p>
        )}
        {decided && <p className="mt-4 text-[14px] text-supports">{decided}</p>}
        {pending.length > 0 && (
          <div className="mt-5 rounded-xl border border-line bg-panel">
            <h3 className="m-0 border-b border-line px-4 py-3 text-[15px] font-semibold">
              Pending <span className="num ml-1 text-[13px] font-normal text-muted">{pending.length}</span>
            </h3>
            <ul className="m-0 list-none divide-y divide-line p-0 text-[14px]">
              {pending.map((u) => (
                <li key={u.user_id} className="flex flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3">
                  <span className="min-w-40">
                    <span className="block font-medium">{u.name}</span>
                    <span className="num block text-[12px] text-muted">{u.email}</span>
                  </span>
                  <span className="min-w-36">{u.organisation ?? "—"}</span>
                  <span className="num text-[12px] text-muted">
                    signed up {u.created_at.slice(0, 16).replace("T", " ")} · phone {u.phone_hint}
                  </span>
                  <span className="ml-auto flex items-center gap-2">
                    <select
                      aria-label={`Role for ${u.name}`}
                      value={pendingRole[u.user_id] ?? "viewer"}
                      onChange={(e) => setPendingRole({ ...pendingRole, [u.user_id]: e.target.value as Role })}
                      className="rounded-md border border-line-2 bg-panel px-2 py-1 text-[13px]"
                    >
                      {ROLES.map((r) => (
                        <option key={r.value} value={r.value}>
                          {r.label}
                        </option>
                      ))}
                    </select>
                    <button onClick={() => void decide(u, "approve")} className="px-3 py-1 text-[13px]">
                      Approve
                    </button>
                    <button
                      onClick={() => void decide(u, "reject")}
                      className="bg-transparent px-2 py-1 text-[13px] font-normal text-muted hover:text-refutes"
                    >
                      Reject
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="mt-5 overflow-hidden rounded-xl border border-line bg-panel">
          <table className="w-full rounded-none border-0 text-[14px]">
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Organisation</th>
                <th>Role</th>
                <th>2FA phone</th>
                <th>Created</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {users.data?.users
                .filter((u) => u.status !== "pending")
                .map((u) => (
                  <tr key={u.user_id} className={u.active ? "" : "text-muted"}>
                    <td className="font-medium">
                      {u.name}
                      {u.user_id === me.user_id && <span className="ml-2 text-[12px] font-normal text-muted">you</span>}
                    </td>
                    <td className="num text-[12px]">{u.email}</td>
                    <td className="text-[13px]">{u.organisation ?? "—"}</td>
                    <td>{u.role}</td>
                    <td className="num text-[12px]">{u.phone_hint}</td>
                    <td className="num text-[12px] text-muted">{u.created_at.slice(0, 16).replace("T", " ")}</td>
                    <td>
                      <span className="inline-flex items-center gap-1.5">
                        <span className={`h-2 w-2 rounded-full ${u.active ? "bg-supports" : "bg-faint"}`} />
                        {u.status}
                      </span>
                    </td>
                    <td className="text-right">
                      {u.user_id !== me.user_id && u.status !== "rejected" && (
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
