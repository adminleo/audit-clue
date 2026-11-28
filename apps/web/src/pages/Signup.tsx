/** Public signup: details + consent → phone confirmed with Vonage → (passkey) → waits for an admin to approve. */
import { type FormEvent, useCallback, useState } from "react";
import { Link } from "react-router";
import { browserSupportsWebAuthn, startRegistration } from "@simplewebauthn/browser";
import { AnimatePresence, motion } from "motion/react";
import { type LoginResponse, SignupResponse, SignupStatus, WebauthnOptions } from "@audit-clue/contracts";
import { api } from "../api.ts";
import { Brand } from "../components/Brand.tsx";
import { SecondFactor } from "../components/SecondFactor.tsx";
import { fade, MOVE } from "../motion.tsx";

type Step =
  | { kind: "form" }
  | { kind: "phone"; signupId: string; challenge: LoginResponse }
  | { kind: "passkey"; signupId: string }
  | { kind: "done" };

const field =
  "mt-1.5 w-full rounded-lg border border-line-2 bg-panel px-3.5 py-2.5 text-[15px] outline-none transition placeholder:text-faint focus:border-ink focus:ring-4 focus:ring-ink/5";
const label = "mt-4 block text-[13px] font-medium text-ink-2";
const primary =
  "mt-7 w-full rounded-lg bg-ink py-2.5 text-[15px] font-medium text-white transition hover:bg-ink-2 disabled:opacity-50";
const post = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export function Signup() {
  const passkeySupported = browserSupportsWebAuthn();
  const [step, setStep] = useState<Step>({ kind: "form" });
  const [form, setForm] = useState({ name: "", email: "", organisation: "", phone: "", password: "" });
  const [method, setMethod] = useState<"passkey" | "password">(passkeySupported ? "passkey" : "password");
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api(
        "/api/auth/signup",
        SignupResponse,
        post({ ...form, password: method === "password" ? form.password : undefined, method, consent }),
      );
      setForm((f) => ({ ...f, password: "" }));
      setStep({
        kind: "phone",
        signupId: r.signup_id,
        challenge: { challenge_id: r.signup_id, phone_hint: r.phone_hint, channels: r.channels, mock: r.mock },
      });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const signupId = step.kind === "phone" ? step.signupId : null;
  const phoneConfirmed = useCallback(
    (_how: "tap" | "code", body: { status: string }) => {
      if (!signupId) return;
      setStep(body.status === "phone_verified" ? { kind: "passkey", signupId } : { kind: "done" });
    },
    [signupId],
  );
  const restart = useCallback((message: string) => {
    setStep({ kind: "form" });
    setError(message);
  }, []);

  async function createPasskey(id: string) {
    setBusy(true);
    setError(null);
    try {
      const base = `/api/auth/signup/${encodeURIComponent(id)}/passkey`;
      const { ticket, options } = await api(`${base}/options`, WebauthnOptions, post({}));
      const response = await startRegistration({ optionsJSON: options as never });
      await api(base, SignupStatus, post({ ticket, response }));
      setStep({ kind: "done" });
    } catch (err) {
      const e = err as Error;
      setError(e.name === "NotAllowedError" ? "Passkey cancelled. Try again." : e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid min-h-full lg:grid-cols-[1fr_1.1fr]">
      <div className="flex flex-col px-8 py-7 sm:px-14">
        <Brand />
        <div className="flex flex-1 items-center py-10">
          {/* The card eases to the height of the next step while the steps crossfade. */}
          <motion.div layout transition={MOVE} className="relative w-full max-w-[380px]">
            <AnimatePresence mode="popLayout" initial={false}>
              {step.kind === "form" && (
                <motion.form key="form" layout="position" {...fade} onSubmit={submit}>
                  <h1 className="text-[28px] font-semibold tracking-[-0.025em]">Request access</h1>
                  <p className="mt-2 text-[15px] text-muted">
                    We confirm your phone now. An admin approves your account and gives it a role.
                  </p>
                  <label className={`${label} mt-8`}>
                    Full name
                    <input
                      className={field}
                      required
                      minLength={2}
                      autoComplete="name"
                      autoFocus
                      value={form.name}
                      onChange={(e) => setForm({ ...form, name: e.target.value })}
                    />
                  </label>
                  <label className={label}>
                    Work email
                    <input
                      className={field}
                      type="email"
                      required
                      autoComplete="email"
                      value={form.email}
                      onChange={(e) => setForm({ ...form, email: e.target.value })}
                    />
                  </label>
                  <label className={label}>
                    Organisation / team
                    <input
                      className={field}
                      required
                      minLength={2}
                      autoComplete="organization"
                      value={form.organisation}
                      onChange={(e) => setForm({ ...form, organisation: e.target.value })}
                    />
                  </label>
                  <label className={label}>
                    Mobile for confirmations
                    <input
                      className={`${field} num`}
                      required
                      pattern="\+\d{7,15}"
                      placeholder="+4915112345678"
                      autoComplete="tel"
                      value={form.phone}
                      onChange={(e) => setForm({ ...form, phone: e.target.value.replace(/[^\d+]/g, "") })}
                    />
                  </label>
                  <fieldset className="mt-4">
                    <legend className="text-[13px] font-medium text-ink-2">Sign in with</legend>
                    <div className="mt-1.5 grid grid-cols-2 overflow-hidden rounded-lg border border-line-2 text-[14px]">
                      {(["passkey", "password"] as const).map((m) => (
                        <label
                          key={m}
                          className={`flex cursor-pointer items-center justify-center gap-2 py-2 ${method === m ? "bg-ink text-white" : "bg-panel"} ${
                            m === "passkey" && !passkeySupported ? "pointer-events-none opacity-40" : ""
                          }`}
                        >
                          <input
                            type="radio"
                            name="method"
                            className="sr-only"
                            checked={method === m}
                            onChange={() => setMethod(m)}
                          />
                          {m === "passkey" ? "Passkey" : "Password"}
                        </label>
                      ))}
                    </div>
                  </fieldset>
                  {method === "password" && (
                    <label className={label}>
                      Password
                      <input
                        className={field}
                        type="password"
                        required
                        minLength={12}
                        autoComplete="new-password"
                        value={form.password}
                        onChange={(e) => setForm({ ...form, password: e.target.value })}
                      />
                      <span className="mt-1 block text-[12px] font-normal text-muted">At least 12 characters.</span>
                    </label>
                  )}
                  <label className="mt-5 flex items-start gap-2.5 text-[13px] text-ink-2">
                    <input
                      type="checkbox"
                      required
                      className="mt-0.5 accent-ink"
                      checked={consent}
                      onChange={(e) => setConsent(e.target.checked)}
                    />
                    <span>
                      I accept the{" "}
                      <Link to="/legal#terms" target="_blank" className="underline">
                        terms
                      </Link>{" "}
                      and the{" "}
                      <Link to="/legal#privacy" target="_blank" className="underline">
                        privacy notice
                      </Link>
                      .
                    </span>
                  </label>
                  {error && (
                    <p role="alert" className="mt-4 text-[14px] text-refutes">
                      {error}
                    </p>
                  )}
                  <button disabled={busy || !consent} className={primary}>
                    {busy ? "Sending…" : "Confirm my phone"}
                  </button>
                  <p className="mt-5 text-[14px] text-muted">
                    Have an account?{" "}
                    <Link to="/login" className="text-ink hover:underline">
                      Log in
                    </Link>
                  </p>
                </motion.form>
              )}

              {step.kind === "phone" && (
                <motion.div key="phone" layout="position" {...fade}>
                  <h1 className="text-[28px] font-semibold tracking-[-0.025em]">Confirm your phone</h1>
                  <p className="mt-2 mb-6 text-[15px] text-muted">The first answer that arrives counts.</p>
                  <SecondFactor
                    challenge={step.challenge}
                    verifyResponse={SignupStatus}
                    onApproved={phoneConfirmed}
                    onRestart={restart}
                    submitLabel="Confirm"
                    paths={{
                      poll: `/api/auth/signup/${encodeURIComponent(step.signupId)}`,
                      verify: `/api/auth/signup/${encodeURIComponent(step.signupId)}/verify`,
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => restart("")}
                    className="mt-4 bg-transparent p-0 text-[14px] font-normal text-muted hover:text-ink"
                  >
                    ← Change my details
                  </button>
                </motion.div>
              )}

              {step.kind === "passkey" && (
                <motion.div key="passkey" layout="position" {...fade}>
                  <h1 className="text-[28px] font-semibold tracking-[-0.025em]">Create your passkey</h1>
                  <p className="mt-2 text-[15px] text-muted">
                    Phone confirmed. Now save a passkey on this device (Touch ID, Face ID or your device PIN). You log
                    in with it, no password.
                  </p>
                  {error && (
                    <p role="alert" className="mt-4 text-[14px] text-refutes">
                      {error}
                    </p>
                  )}
                  <button disabled={busy} onClick={() => void createPasskey(step.signupId)} className={primary}>
                    {busy ? "Waiting for your device…" : "Create passkey"}
                  </button>
                </motion.div>
              )}

              {step.kind === "done" && (
                <motion.div key="done" layout="position" {...fade}>
                  <h1 className="text-[28px] font-semibold tracking-[-0.025em]">Request sent</h1>
                  <p className="mt-2 text-[15px] text-muted">
                    An admin reviews your request and gives your account a role. Once approved, you can log in.
                  </p>
                  <Link
                    to="/login"
                    className="mt-7 inline-block rounded-lg bg-ink px-4 py-2.5 text-[15px] font-medium text-white hover:bg-ink-2"
                  >
                    Go to login
                  </Link>
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        </div>
        <p className="text-[12px] text-faint">Phone confirmation by Vonage Verify · passkeys (WebAuthn)</p>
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
            Every account is approved by a person, and every accusation is confirmed on a phone.
          </p>
          <p className="mt-4 text-[14px] text-white/50">Why access here is earned, not clicked</p>
        </div>
      </aside>
    </div>
  );
}
