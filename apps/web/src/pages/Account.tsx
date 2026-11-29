/**
 * Your account (/app/account): profile and picture, your team (its code and members), how you sign in (passkeys,
 * password), the phone your second factor goes to, where you are signed in, and your own recent sign-in activity.
 * Admins manage other people in the Admin portal (Users), not here.
 */
import { type FormEvent, type ReactNode, useRef, useState } from "react";
import { browserSupportsWebAuthn, startRegistration } from "@simplewebauthn/browser";
import {
  AccountSecurity,
  type AccountSession,
  AuthEventsResponse,
  type LoginResponse,
  LoginResponse as LoginResponseSchema,
  PasskeysResponse,
  SessionsResponse,
  UserResponse,
  WebauthnOptions,
} from "@audit-clue/contracts";
import { z } from "zod";
import { AnimatePresence, motion } from "motion/react";
import { api, useApi } from "../api.ts";
import { Avatar } from "../components/Avatar.tsx";
import { CHANNEL_LABEL, SecondFactor } from "../components/SecondFactor.tsx";
import { useSession } from "../session.tsx";
import { when } from "../wb/format.ts";
import { Btn } from "../wb/ui.tsx";
import { MOVE, Reveal, rowExit } from "../motion.tsx";
import { PAGE } from "../page.ts";
import { TeamSection } from "./TeamSection.tsx";

const send = (method: string, body?: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: body === undefined ? undefined : JSON.stringify(body),
});
const field =
  "mt-1.5 w-full rounded-lg border border-line-2 bg-panel px-3 py-2 text-[14px] text-ink outline-none transition placeholder:text-faint focus:border-ink focus:ring-4 focus:ring-ink/5";
const label = "block text-[13px] font-medium text-ink-2";
const Ended = z.object({ ended: z.int() });

const ROLE_LABEL = { admin: "Admin", auditor: "Auditor", viewer: "Viewer" } as const;

export function Account() {
  const { user } = useSession();
  return (
    <div className={`${PAGE} pb-20`}>
      <header className="flex items-center gap-4">
        <Avatar user={user} size={56} />
        <div className="min-w-0">
          <h1 className="truncate text-[26px] font-semibold tracking-[-0.02em]">{user.name}</h1>
          <p className="truncate text-[14px] text-muted">
            {user.email} · {ROLE_LABEL[user.role]}
          </p>
        </div>
      </header>
      <Profile />
      <TeamSection
        section={(title, note, body) => (
          <Section title={title} note={note}>
            {body}
          </Section>
        )}
      />
      <SignIn />
      <TwoStep />
      <Sessions />
      <Activity />
    </div>
  );
}

function Section({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  return (
    <section className="mt-10 grid gap-4 border-t border-line pt-8 md:grid-cols-[220px_minmax(0,1fr)] md:gap-10">
      <div>
        <h2 className="text-[16px] font-semibold tracking-[-0.01em]">{title}</h2>
        <p className="mt-1 text-[13px] leading-relaxed text-muted">{note}</p>
      </div>
      <div className="min-w-0 rounded-xl border border-line bg-panel">{children}</div>
    </section>
  );
}

function Status({ error, ok }: { error?: string | null; ok?: string | null }) {
  if (error)
    return (
      <p role="alert" className="text-[13px] text-refutes">
        {error}
      </p>
    );
  if (ok)
    return (
      <p role="status" className="text-[13px] text-supports">
        {ok}
      </p>
    );
  return null;
}

// ---- profile ------------------------------------------------------------------------------------

/** Crops to a centred square and scales to 256 px, so any photo fits the 1 MB limit. */
async function squarePicture(file: File): Promise<Blob> {
  const image = await createImageBitmap(file);
  const side = Math.min(image.width, image.height);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 256;
  canvas
    .getContext("2d")!
    .drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, 256, 256);
  // Browsers that cannot write WebP hand back a PNG; the upload sends whichever type came out.
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("could not read that picture"))), "image/webp", 0.9),
  );
}

function Profile() {
  const { user, setUser } = useSession();
  const [name, setName] = useState(user.name);
  const [organisation, setOrganisation] = useState(user.organisation ?? "");
  const [busy, setBusy] = useState<"save" | "picture" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const dirty = name.trim() !== user.name || (organisation.trim() || null) !== user.organisation;

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy("save");
    setError(null);
    setOk(null);
    try {
      const r = await api("/api/me", UserResponse, send("PATCH", { name, organisation: organisation || null }));
      setUser(r.user);
      setOk("Saved.");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function picture(chosen: File | null) {
    setBusy("picture");
    setError(null);
    setOk(null);
    try {
      const r = chosen
        ? await squarePicture(chosen).then((blob) =>
            api("/api/me/avatar", UserResponse, { method: "PUT", headers: { "Content-Type": blob.type }, body: blob }),
          )
        : await api("/api/me/avatar", UserResponse, { method: "DELETE" });
      setUser(r.user);
      setOk(chosen ? "Picture updated." : "Picture removed.");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
      if (file.current) file.current.value = "";
    }
  }

  return (
    <Section title="Profile" note="How colleagues see you in the workbench and the decision log.">
      <div className="flex items-center gap-4 border-b border-line px-5 py-4">
        <Avatar user={user} size={64} />
        <div className="min-w-0">
          <input
            ref={file}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="sr-only"
            id="avatar-file"
            onChange={(e) => void picture(e.target.files?.[0] ?? null)}
          />
          <div className="flex flex-wrap items-center gap-2">
            <Btn size="sm" disabled={busy !== null} onClick={() => file.current?.click()}>
              {busy === "picture" ? "Uploading…" : user.avatar_url ? "Change picture" : "Upload picture"}
            </Btn>
            {user.avatar_url && (
              <Btn size="sm" kind="ghost" disabled={busy !== null} onClick={() => void picture(null)}>
                Remove
              </Btn>
            )}
          </div>
          <p className="mt-2 text-[12px] text-muted">PNG, JPEG or WebP. It is cropped to a square.</p>
        </div>
      </div>
      <form onSubmit={save} className="grid gap-4 px-5 py-5 sm:grid-cols-2">
        <label className={label}>
          Full name
          <input
            className={field}
            required
            minLength={2}
            maxLength={120}
            value={name}
            autoComplete="name"
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label className={label}>
          Organisation or team
          <input
            className={field}
            maxLength={120}
            value={organisation}
            autoComplete="organization"
            onChange={(e) => setOrganisation(e.target.value)}
          />
        </label>
        <div className={label}>
          Email
          <p className="mt-1.5 py-2 text-[14px] font-normal text-ink">{user.email}</p>
          <p className="text-[12px] font-normal text-muted">Sign-in name. An admin can change it.</p>
        </div>
        <div className={label}>
          Role
          <p className="mt-1.5 py-2 text-[14px] font-normal text-ink">{ROLE_LABEL[user.role]}</p>
          <p className="text-[12px] font-normal text-muted">Set by an admin.</p>
        </div>
        <div className="flex items-center gap-3 sm:col-span-2">
          <Btn type="submit" kind="primary" size="sm" disabled={!dirty || busy !== null}>
            {busy === "save" ? "Saving…" : "Save changes"}
          </Btn>
          <Status error={error} ok={ok} />
        </div>
      </form>
    </Section>
  );
}

// ---- sign-in: passkeys and password -------------------------------------------------------------

function SignIn() {
  const security = useApi("/api/me/security", AccountSecurity);
  return (
    <Section
      title="Sign-in"
      note="A passkey signs you in with Touch ID, Face ID or your device PIN. Once you have one, your password no longer signs you in."
    >
      <Passkeys onChange={security.reload} />
      <div className="border-t border-line px-5 py-5">
        <h3 className="text-[14px] font-semibold">Password</h3>
        {!security.data ? (
          <p className="mt-1 text-[13px] text-muted">{security.error ?? "Reading…"}</p>
        ) : !security.data.has_password ? (
          <p className="mt-1 text-[13px] text-muted">You sign in with a passkey only; this account has no password.</p>
        ) : !security.data.password_signs_in ? (
          <p className="mt-1 text-[13px] text-muted">
            Your passkey has replaced your password for sign-in. Remove every passkey to use the password again.
          </p>
        ) : (
          <PasswordForm />
        )}
      </div>
    </Section>
  );
}

function Passkeys({ onChange }: { onChange: () => void }) {
  const keys = useApi("/api/auth/passkeys", PasskeysResponse);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const supported = browserSupportsWebAuthn();
  const list = keys.data?.passkeys ?? [];

  async function add() {
    setBusy(true);
    setError(null);
    try {
      const { ticket, options } = await api("/api/auth/passkey/register/options", WebauthnOptions, send("POST", {}));
      const response = await startRegistration({ optionsJSON: options as never });
      await api("/api/auth/passkey/register", PasskeysResponse, send("POST", { ticket, response }));
      keys.reload();
      onChange();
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
      onChange();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <div className="px-5 py-5">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-[14px] font-semibold">Passkeys</h3>
        {supported ? (
          <Btn size="sm" disabled={busy} onClick={() => void add()}>
            {busy ? "Waiting for your device…" : "Add a passkey"}
          </Btn>
        ) : (
          <span className="text-[12px] text-muted">This browser does not support passkeys.</span>
        )}
      </div>
      <ul className="mt-3 divide-y divide-line rounded-lg border border-line">
        {!list.length && <li className="px-3.5 py-3 text-[13px] text-muted">No passkey yet.</li>}
        <AnimatePresence initial={false}>
          {list.map((k) => (
            // The padding sits on the inner div: a row cannot fold to zero height with padding of its own.
            <motion.li key={k.credential_id} layout="position" transition={MOVE} exit={rowExit}>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3.5 py-2.5 text-[13px]">
                <span className="font-medium text-ink">Passkey</span>
                <span className="text-muted">added {when(k.created_at)}</span>
                <span className="text-muted">
                  {k.last_used_at ? `last used ${when(k.last_used_at)}` : "not used yet"}
                </span>
                <button
                  onClick={() => void remove(k.credential_id)}
                  className="ml-auto text-[13px] text-muted transition hover:text-refutes"
                >
                  Remove
                </button>
              </div>
            </motion.li>
          ))}
        </AnimatePresence>
      </ul>
      <div className="mt-2">
        <Status error={error ?? keys.error} />
      </div>
    </div>
  );
}

function PasswordForm() {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const mismatch = again.length > 0 && again !== next;

  async function change(e: FormEvent) {
    e.preventDefault();
    if (next !== again) return;
    setBusy(true);
    setError(null);
    setOk(null);
    try {
      const { ended } = await api("/api/me/password", Ended, send("POST", { current, next }));
      setCurrent("");
      setNext("");
      setAgain("");
      setOk(`Password changed.${ended ? ` Signed out ${ended} other ${ended === 1 ? "session" : "sessions"}.` : ""}`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={change} className="mt-3 grid gap-4 sm:grid-cols-3">
      <label className={label}>
        Current password
        <input
          className={field}
          type="password"
          autoComplete="current-password"
          required
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
        />
      </label>
      <label className={label}>
        New password
        <input
          className={field}
          type="password"
          autoComplete="new-password"
          required
          minLength={12}
          value={next}
          onChange={(e) => setNext(e.target.value)}
        />
      </label>
      <label className={label}>
        Repeat new password
        <input
          className={field}
          type="password"
          autoComplete="new-password"
          required
          value={again}
          aria-invalid={mismatch}
          onChange={(e) => setAgain(e.target.value)}
        />
      </label>
      <p className="text-[12px] text-muted sm:col-span-3">
        At least 12 characters. Changing it signs you out everywhere else.
      </p>
      <div className="flex items-center gap-3 sm:col-span-3">
        <Btn type="submit" kind="primary" size="sm" disabled={busy || !current || next.length < 12 || next !== again}>
          {busy ? "Changing…" : "Change password"}
        </Btn>
        <Status error={mismatch ? "The new passwords do not match." : error} ok={ok} />
      </div>
    </form>
  );
}

// ---- two-step verification --------------------------------------------------------------------

function TwoStep() {
  const { setUser } = useSession();
  const security = useApi("/api/me/security", AccountSecurity);
  const [editing, setEditing] = useState(false);
  const [phone, setPhone] = useState("");
  const [challenge, setChallenge] = useState<LoginResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const s = security.data;

  const reset = () => {
    setEditing(false);
    setChallenge(null);
    setPhone("");
  };

  async function start(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setOk(null);
    try {
      setChallenge(await api("/api/me/phone", LoginResponseSchema, send("POST", { phone })));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section
      title="Two-step verification"
      note="Every password sign-in, and every accusation you release, is confirmed on this phone through Vonage."
    >
      <dl className="grid gap-4 px-5 py-5 text-[14px] sm:grid-cols-2">
        <div>
          <dt className="text-[13px] font-medium text-ink-2">Phone</dt>
          <dd className="mt-1 text-ink">{s ? `ending ${s.phone_hint}` : (security.error ?? "Reading…")}</dd>
        </div>
        <div>
          <dt className="text-[13px] font-medium text-ink-2">How we ask</dt>
          <dd className="mt-1 text-ink">
            {s?.channels.length
              ? s.channels.map((c) => CHANNEL_LABEL[c] ?? c).join(", then ")
              : s
                ? "Not configured on this server"
                : "…"}
          </dd>
        </div>
        {s && (
          <p className="text-[13px] text-muted sm:col-span-2">
            {s.passkey_login_2fa
              ? "Passkey sign-ins are confirmed on the phone too."
              : "Passkey sign-ins skip this step; releasing an accusation always asks."}
          </p>
        )}
      </dl>
      <div className="border-t border-line px-5 py-5">
        {/* Each state opens as the previous one folds away, so the card changes height smoothly. */}
        <Reveal show={!editing}>
          <div className="flex items-center gap-3">
            <Btn size="sm" onClick={() => setEditing(true)} disabled={!s}>
              Change phone number
            </Btn>
            <Status ok={ok} />
          </div>
        </Reveal>
        <Reveal show={editing && !challenge}>
          <form onSubmit={start} className="flex flex-wrap items-end gap-3">
            <label className={`${label} w-full max-w-xs`}>
              New mobile number
              <input
                className={`${field} num`}
                required
                pattern="\+\d{7,15}"
                placeholder="+4915112345678"
                inputMode="tel"
                autoComplete="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value.replace(/[^\d+]/g, ""))}
              />
            </label>
            <Btn type="submit" kind="primary" size="sm" disabled={busy || !/^\+\d{7,15}$/.test(phone)}>
              {busy ? "Sending…" : "Send a code to it"}
            </Btn>
            <Btn size="sm" kind="ghost" onClick={reset}>
              Cancel
            </Btn>
            <p className="w-full text-[12px] text-muted">
              International format with country code. The number only changes once you confirm it on that phone.
            </p>
            <div className="w-full">
              <Status error={error} />
            </div>
          </form>
        </Reveal>
        <Reveal show={editing && !!challenge}>
          {challenge && (
            <div className="max-w-sm">
              <SecondFactor
                challenge={challenge}
                verifyResponse={UserResponse}
                submitLabel="Confirm new number"
                onApproved={(_how, body) => {
                  const parsed = UserResponse.safeParse(body);
                  if (parsed.success) setUser(parsed.data.user);
                  security.reload();
                  setOk(`Your codes now go to ${challenge.phone_hint}.`);
                  reset();
                }}
                onRestart={(message) => {
                  setError(message);
                  setChallenge(null);
                }}
              />
              <Btn size="sm" kind="ghost" className="mt-3" onClick={reset}>
                Cancel
              </Btn>
            </div>
          )}
        </Reveal>
      </div>
    </Section>
  );
}

// ---- sessions ---------------------------------------------------------------------------------

/** "Chrome on macOS" from a user agent; good enough to recognise your own devices. */
function deviceOf(ua: string | null): string {
  if (!ua) return "Unknown device";
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /Firefox\//.test(ua)
      ? "Firefox"
      : /Chrome\//.test(ua)
        ? "Chrome"
        : /Safari\//.test(ua)
          ? "Safari"
          : "Browser";
  const os = /iPhone|iPad/.test(ua)
    ? "iOS"
    : /Android/.test(ua)
      ? "Android"
      : /Mac OS X/.test(ua)
        ? "macOS"
        : /Windows/.test(ua)
          ? "Windows"
          : /Linux/.test(ua)
            ? "Linux"
            : null;
  return os ? `${browser} on ${os}` : browser;
}

function Sessions() {
  const sessions = useApi("/api/me/sessions", SessionsResponse);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const list = sessions.data?.sessions ?? [];
  const others = list.filter((s) => !s.current).length;

  async function end(s?: AccountSession) {
    setError(null);
    setOk(null);
    try {
      const path = s ? `/api/me/sessions/${encodeURIComponent(s.session_id)}` : "/api/me/sessions";
      const { ended } = await api(path, Ended, { method: "DELETE" });
      setOk(`Signed out ${ended} ${ended === 1 ? "session" : "sessions"}.`);
      sessions.reload();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <Section
      title="Sessions"
      note="Where you are signed in. A session lasts 12 hours. Sign out of any you don't recognise."
    >
      <ul className="divide-y divide-line">
        {!sessions.data && <li className="px-5 py-4 text-[13px] text-muted">{sessions.error ?? "Reading…"}</li>}
        <AnimatePresence initial={false}>
          {list.map((s) => (
            // The padding sits on the inner div: a row cannot fold to zero height with padding of its own.
            <motion.li key={s.session_id} layout="position" transition={MOVE} exit={rowExit}>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3.5 text-[13px]">
                <span className="min-w-0">
                  <span className="flex items-center gap-2 text-[14px] font-medium text-ink">
                    {deviceOf(s.user_agent)}
                    {s.current && (
                      <span className="rounded-full bg-supports-soft px-2 py-0.5 text-[11px] font-medium text-supports">
                        This device
                      </span>
                    )}
                  </span>
                  <span className="block text-muted">
                    Signed in {when(s.created_at)}
                    {s.ip ? ` · ${s.ip}` : ""}
                  </span>
                </span>
                {!s.current && (
                  <button
                    onClick={() => void end(s)}
                    className="ml-auto text-[13px] text-muted transition hover:text-refutes"
                  >
                    Sign out
                  </button>
                )}
              </div>
            </motion.li>
          ))}
        </AnimatePresence>
      </ul>
      <div className="flex flex-wrap items-center gap-3 border-t border-line px-5 py-4">
        <Btn size="sm" disabled={others === 0} onClick={() => void end()}>
          Sign out everywhere else
        </Btn>
        <Status error={error} ok={ok} />
      </div>
    </Section>
  );
}

// ---- activity ---------------------------------------------------------------------------------

const EVENT_LABEL: Record<string, string> = {
  login_ok: "Signed in",
  login_failed: "Sign-in refused",
  login_locked: "Sign-in locked for 15 minutes",
  "2fa_sent": "Confirmation sent to your phone",
  "2fa_approved": "Sign-in confirmed on your phone",
  "2fa_rejected": "Sign-in declined on your phone",
  "2fa_limited": "Too many confirmations requested",
  stepup_sent: "Accusation release: confirmation sent",
  stepup_approved: "Accusation release confirmed",
  stepup_rejected: "Accusation release declined",
  stepup_failed: "Accusation release: wrong code",
  passkey_added: "Passkey added",
  passkey_removed: "Passkey removed",
  passkey_failed: "Passkey not added",
  password_changed: "Password changed",
  password_change_failed: "Password change refused",
  phone_sent: "Code sent to a new phone",
  phone_approved: "New phone confirmed",
  phone_changed: "2FA phone changed",
  phone_failed: "New phone: wrong code",
  profile_changed: "Profile updated",
  avatar_changed: "Picture changed",
  avatar_removed: "Picture removed",
  sessions_ended: "Signed out elsewhere",
  signup_pending: "Signed up",
  user_created: "Account created",
};
const refused = new Set(["login_failed", "login_locked", "2fa_rejected", "stepup_failed", "password_change_failed"]);

function Activity() {
  const events = useApi("/api/me/events", AuthEventsResponse);
  const list = events.data?.events ?? [];
  return (
    <Section title="Recent activity" note="Your last 20 sign-ins and security changes, newest first.">
      <ul className="divide-y divide-line">
        {!events.data && <li className="px-5 py-4 text-[13px] text-muted">{events.error ?? "Reading…"}</li>}
        {events.data && !list.length && <li className="px-5 py-4 text-[13px] text-muted">Nothing yet.</li>}
        {list.map((e, i) => (
          <li key={`${e.ts}-${i}`} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 px-5 py-2.5 text-[13px]">
            <span className={refused.has(e.event) ? "text-refutes" : "text-ink"}>
              {EVENT_LABEL[e.event] ?? e.event.replaceAll("_", " ")}
              {e.detail && <span className="text-muted"> · {e.detail}</span>}
            </span>
            <span className="whitespace-nowrap text-muted">{when(e.ts)}</span>
          </li>
        ))}
      </ul>
    </Section>
  );
}
