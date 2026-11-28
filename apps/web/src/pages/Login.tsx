import { type FormEvent, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { LoginResponse, UserResponse } from "@audit-clue/contracts";
import { api } from "../api.ts";
import { Brand } from "../components/Brand.tsx";
import { CodeInput } from "../components/CodeInput.tsx";

type Step = { kind: "password" } | { kind: "code"; challengeId: string; phoneHint: string };

const field =
  "mt-1.5 w-full rounded-lg border border-line-2 bg-panel px-3.5 py-2.5 text-[15px] outline-none transition placeholder:text-faint focus:border-ink focus:ring-4 focus:ring-ink/5";
const post = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export function Login() {
  const navigate = useNavigate();
  const destination = useLocation().state?.returnTo;
  const [step, setStep] = useState<Step>({ kind: "password" });
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submitPassword(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api("/api/auth/login", LoginResponse, post({ email, password }));
      setPassword("");
      setStep({ kind: "code", challengeId: r.challenge_id, phoneHint: r.phone_hint });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function submitCode(e: FormEvent) {
    e.preventDefault();
    if (step.kind !== "code" || code.length !== 6) return;
    setBusy(true);
    setError(null);
    try {
      await api("/api/auth/verify", UserResponse, post({ challenge_id: step.challengeId, code }));
      void navigate(
        typeof destination === "string" && /^\/(?:app|admin)(?:\/|\?|$)/.test(destination) ? destination : "/app",
        { replace: true },
      );
    } catch (err) {
      const message = (err as Error).message;
      setCode("");
      if (message.includes("log in again")) setStep({ kind: "password" });
      setError(message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid min-h-full lg:grid-cols-[1fr_1.1fr]">
      <div className="flex flex-col px-8 py-7 sm:px-14">
        <Brand />
        <div className="flex flex-1 items-center">
          <div className="w-full max-w-[360px]">
            {step.kind === "password" ? (
              <form onSubmit={submitPassword}>
                <h1 className="text-[28px] font-semibold tracking-[-0.025em]">Log in</h1>
                <p className="mt-2 text-[15px] text-muted">
                  Accounts are created by an admin. You confirm with a code on your phone.
                </p>
                <label className="mt-8 block text-[13px] font-medium text-ink-2">
                  Email
                  <input
                    className={field}
                    type="email"
                    autoComplete="username"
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
              </form>
            ) : (
              <form onSubmit={submitCode}>
                <h1 className="text-[28px] font-semibold tracking-[-0.025em]">Check your phone</h1>
                <p className="mt-2 text-[15px] text-muted">
                  Enter the 6-digit code sent to <span className="num text-ink">{step.phoneHint}</span>. It expires in
                  10 minutes.
                </p>
                <div className="mt-8">
                  <CodeInput value={code} onChange={setCode} disabled={busy} />
                </div>
                {error && (
                  <p role="alert" className="mt-4 text-[14px] text-refutes">
                    {error}
                  </p>
                )}
                <button
                  disabled={busy || code.length !== 6}
                  className="mt-7 w-full rounded-lg bg-ink py-2.5 text-[15px] font-medium text-white transition hover:bg-ink-2 disabled:opacity-40"
                >
                  {busy ? "Verifying…" : "Verify"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStep({ kind: "password" });
                    setCode("");
                    setError(null);
                  }}
                  className="mt-4 text-[14px] text-muted hover:text-ink"
                >
                  ← Use a different account
                </button>
              </form>
            )}
          </div>
        </div>
        <p className="text-[12px] text-faint">Second factor by Vonage Verify</p>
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
