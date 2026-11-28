import { type FormEvent, useCallback, useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import {
  browserSupportsWebAuthn,
  browserSupportsWebAuthnAutofill,
  startAuthentication,
  type AuthenticationResponseJSON,
} from "@simplewebauthn/browser";
import { AnimatePresence, motion } from "motion/react";
import {
  type LoginResponse as Challenge,
  LoginResponse,
  PasskeyLoginResponse,
  UserResponse,
  WebauthnOptions,
} from "@audit-clue/contracts";
import { api } from "../api.ts";
import { Brand } from "../components/Brand.tsx";
import { PreviewRevision } from "../components/PreviewRevision.tsx";
import { SecondFactor } from "../components/SecondFactor.tsx";
import { fade, MOVE } from "../motion.tsx";

type Step = { kind: "password" } | { kind: "factor"; challenge: Challenge };

const field =
  "mt-1.5 w-full rounded-lg border border-line-2 bg-panel px-3.5 py-2.5 text-[15px] outline-none transition placeholder:text-faint focus:border-ink focus:ring-4 focus:ring-ink/5";
const post = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});
/** The server's login challenge lives 5 minutes; the waiting autofill request is renewed before it runs out. */
const AUTOFILL_RENEW_MS = 4 * 60 * 1000;

export function Login() {
  const navigate = useNavigate();
  const destination = useLocation().state?.returnTo;
  const approved = useCallback(() => {
    const path =
      typeof destination === "string" && /^\/(?:app|admin)(?:\/|\?|$)/.test(destination) ? destination : "/app";
    void navigate(path, { replace: true });
  }, [destination, navigate]);
  const [step, setStep] = useState<Step>({ kind: "password" });
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const passkeySupported = browserSupportsWebAuthn();
  // Where the browser offers passkeys in the email field, the "Use passkey" button is not needed; it stays only for
  // browsers that cannot (otherwise a passkey-only account could not log in there). Unknown until checked: hidden.
  const [autofill, setAutofill] = useState<boolean | null>(null);
  // Bumped to (re)start the autofill request: on load, every few minutes, and after the "Use passkey" dialog.
  const [armed, setArmed] = useState(0);

  async function submitPassword(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api("/api/auth/login", LoginResponse, post({ email, password }));
      setPassword("");
      setStep({ kind: "factor", challenge: r });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const finishPasskey = useCallback(
    async (ticket: string, response: AuthenticationResponseJSON) => {
      const r = await api("/api/auth/passkey/login", PasskeyLoginResponse, post({ ticket, response }));
      if (r.challenge) setStep({ kind: "factor", challenge: r.challenge });
      else approved();
    },
    [approved],
  );

  async function loginWithPasskey() {
    setBusy(true);
    setError(null);
    try {
      const { ticket, options } = await api("/api/auth/passkey/login/options", WebauthnOptions, post({}));
      const response = await startAuthentication({ optionsJSON: options as never });
      await finishPasskey(ticket, response);
    } catch (err) {
      const e = err as Error;
      setError(e.name === "NotAllowedError" ? "Passkey cancelled." : e.message);
      // The dialog replaced the waiting autofill request; offer the passkey in the email field again.
      setArmed((n) => n + 1);
    } finally {
      setBusy(false);
    }
  }

  /**
   * Passkey autofill (WebAuthn conditional mediation): if this device holds a passkey for the site, the browser offers
   * it in the email field's suggestions as soon as the field has focus, with no extra click and no dialog for people
   * who have none. A page cannot ask whether a passkey exists, so this is how "ask automatically" works.
   */
  useEffect(() => {
    if (step.kind !== "password") return;
    let live = true;
    let mine = false; // busy was set by this path, not by the "Use passkey" dialog
    void (async () => {
      const can = await browserSupportsWebAuthnAutofill();
      if (live) setAutofill(can);
      if (!can) return;
      try {
        const { ticket, options } = await api("/api/auth/passkey/login/options", WebauthnOptions, post({}));
        if (!live) return;
        const response = await startAuthentication({ optionsJSON: options as never, useBrowserAutofill: true });
        if (!live) return;
        setBusy((mine = true));
        setError(null);
        await finishPasskey(ticket, response);
      } catch (err) {
        // Aborted (renewed, or replaced by the dialog) or dismissed: nothing to say. A refused passkey is.
        const e = err as Error;
        if (live && e.name !== "AbortError" && e.name !== "NotAllowedError") setError(e.message);
      } finally {
        if (live && mine) setBusy(false);
      }
    })();
    const renew = setTimeout(() => setArmed((n) => n + 1), AUTOFILL_RENEW_MS);
    return () => {
      live = false;
      clearTimeout(renew);
    };
  }, [armed, step.kind, finishPasskey]);

  const restart = useCallback((message: string) => {
    setStep({ kind: "password" });
    setError(message);
  }, []);

  return (
    <div className="grid min-h-full lg:grid-cols-[1fr_1.1fr]">
      <div className="flex flex-col px-8 py-7 sm:px-14">
        <Brand />
        <PreviewRevision offerCase />
        <div className="flex flex-1 items-center">
          {/* The card eases to the height of the next step while the two steps crossfade. */}
          <motion.div layout transition={MOVE} className="relative w-full max-w-[360px]">
            <AnimatePresence mode="popLayout" initial={false}>
              {step.kind === "password" ? (
                <motion.form key="password" layout="position" {...fade} onSubmit={submitPassword}>
                  <h1 className="text-[28px] font-semibold tracking-[-0.025em]">Log in</h1>
                  <p className="mt-2 text-[15px] text-muted">
                    Accounts are created by an admin. Use your passkey, or your password and a confirmation on your
                    phone.
                  </p>
                  <label className="mt-8 block text-[13px] font-medium text-ink-2">
                    Email
                    <input
                      className={field}
                      type="email"
                      autoComplete="username webauthn"
                      required
                      autoFocus
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                    />
                  </label>
                  <label className="mt-4 block text-[13px] font-medium text-ink-2">
                    Password
                    <input
                      className={field}
                      type="password"
                      autoComplete="current-password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                  </label>
                  {error && (
                    <p role="alert" className="mt-4 text-[14px] text-refutes">
                      {error}
                    </p>
                  )}
                  <button
                    disabled={busy}
                    className="mt-7 w-full rounded-lg bg-ink py-2.5 text-[15px] font-medium text-white transition hover:bg-ink-2 disabled:opacity-50"
                  >
                    {busy ? "Checking…" : "Continue"}
                  </button>
                  {passkeySupported && autofill === false && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void loginWithPasskey()}
                      className="mt-3 w-full rounded-lg border border-line-2 bg-panel py-2.5 text-[15px] font-medium text-ink transition hover:border-ink disabled:opacity-50"
                    >
                      Use passkey
                    </button>
                  )}
                  <p className="mt-5 text-[14px] text-muted">
                    No account?{" "}
                    <Link to="/signup" className="text-ink hover:underline">
                      Request access
                    </Link>
                  </p>
                </motion.form>
              ) : (
                <motion.div key="factor" layout="position" {...fade}>
                  <h1 className="text-[28px] font-semibold tracking-[-0.025em]">Check your phone</h1>
                  <p className="mt-2 mb-6 text-[15px] text-muted">
                    Confirm it is you. The first answer that arrives counts.
                  </p>
                  <SecondFactor
                    challenge={step.challenge}
                    verifyResponse={UserResponse}
                    onApproved={approved}
                    onRestart={restart}
                  />
                  <button
                    type="button"
                    onClick={() => restart("")}
                    className="mt-4 bg-transparent p-0 text-[14px] font-normal text-muted hover:text-ink"
                  >
                    ← Use a different account
                  </button>
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        </div>
        <p className="text-[12px] text-faint">Passkeys (WebAuthn) · second factor by Vonage Verify</p>
      </div>

      <aside className="relative hidden overflow-hidden border-l border-line bg-ink lg:block">
        <div
          className="absolute inset-0 opacity-[0.07]"
          style={{
            backgroundImage:
              "linear-gradient(white 1px, transparent 1px), linear-gradient(90deg, white 1px, transparent 1px)",
            backgroundSize: "40px 40px",
          }}
          aria-hidden
        />
        <div className="relative flex h-full flex-col justify-end p-14 text-white">
          <p className="max-w-md text-[26px] font-medium leading-snug tracking-[-0.02em]">
            The person on the ledger line is usually just doing their job. The one who did it is in the documents.
          </p>
          <p className="mt-4 text-[14px] text-white/50">Why every claim here carries its source</p>
        </div>
      </aside>
    </div>
  );
}
