/**
 * The Vonage second factor while it runs: the fallback chain (WhatsApp tap → SMS code → voice call), polling of our
 * own challenge endpoint for the tap, and a code field for the SMS/voice fallback. Used by login and step-up.
 */
import { type FormEvent, useEffect, useRef, useState } from "react";
import { z } from "zod";
import type { LoginResponse } from "@audit-clue/contracts";
import { api } from "../api.ts";
import { CodeInput } from "./CodeInput.tsx";

const POLL_MS = 1500;
/** Login/step-up challenges answer `approved`; a signup answers `phone_verified` or `submitted`. */
const Polled = z.object({ status: z.string() }).loose();
const DONE = new Set(["approved", "phone_verified", "submitted"]);

export const CHANNEL_LABEL: Record<string, string> = {
  whatsapp_interactive: "Tap “Yes” in WhatsApp",
  whatsapp: "Code in WhatsApp",
  sms: "Code by SMS",
  voice: "Code by voice call",
};

const post = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export function SecondFactor<T extends z.ZodType>({
  challenge,
  verifyResponse,
  onApproved,
  onRestart,
  submitLabel = "Verify",
  paths = {
    poll: `/api/auth/challenge/${challenge.challenge_id}`,
    verify: "/api/auth/verify",
  },
}: {
  challenge: LoginResponse;
  /** Schema of what the verify path returns (UserResponse for login, StepUpStatus for step-up, SignupStatus). */
  verifyResponse: T;
  onApproved: (how: "tap" | "code", body: z.infer<T> | z.infer<typeof Polled>) => void;
  onRestart: (message: string) => void;
  submitLabel?: string;
  /** Our endpoints for this challenge: poll status (for the tap) and typed code. */
  paths?: { poll: string; verify: string };
}) {
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const done = useRef(false);
  const tap = challenge.channels[0] === "whatsapp_interactive";
  const typed = challenge.channels.some((c) => c !== "whatsapp_interactive");

  // Wait for the tap: Vonage tells our server by callback, the page asks our server.
  useEffect(() => {
    if (!tap) return;
    let live = true;
    const timer = setInterval(() => {
      if (busy || done.current) return;
      api(paths.poll, Polled).then(
        (s) => {
          if (!live || done.current) return;
          if (DONE.has(s.status)) {
            done.current = true;
            onApproved("tap", s);
          } else if (s.status !== "pending") {
            done.current = true;
            onRestart(s.status === "rejected" ? "Declined on the phone." : `The request ${s.status}. Start again.`);
          }
        },
        () => undefined,
      );
    }, POLL_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [tap, busy, paths.poll, onApproved, onRestart]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (code.length !== 6 || done.current) return;
    setBusy(true);
    setError(null);
    try {
      const body = await api(paths.verify, verifyResponse, post({ challenge_id: challenge.challenge_id, code }));
      done.current = true;
      onApproved("code", body);
    } catch (err) {
      const message = (err as Error).message;
      setCode("");
      if (message.includes("start again")) onRestart(message);
      else setError(message);
    } finally {
      setBusy(false);
    }
  }

  async function mockTap(decision: "approve" | "reject") {
    await fetch("/api/auth/mock/tap", post({ challenge_id: challenge.challenge_id, decision }));
  }

  return (
    <form onSubmit={submit}>
      <ol className="m-0 list-none space-y-2 p-0 text-[14px]">
        {challenge.channels.map((c, i) => (
          <li key={c} className="flex items-center gap-3">
            <span
              className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-[12px] font-medium ${
                i === 0 ? "bg-ink text-white" : "border border-line-2 text-muted"
              }`}
            >
              {i + 1}
            </span>
            <span className={i === 0 ? "font-medium text-ink" : "text-muted"}>
              {CHANNEL_LABEL[c] ?? c}
              {i > 0 && <span className="text-faint"> if step {i} gets no answer</span>}
            </span>
            {i === 0 && tap && (
              <span className="h-2 w-2 animate-pulse rounded-full bg-supports motion-reduce:animate-none" aria-hidden />
            )}
          </li>
        ))}
      </ol>
      <p className="mt-3 text-[13px] text-muted">
        Sent to <span className="num text-ink">{challenge.phone_hint}</span>. Valid for 10 minutes.
      </p>

      {typed && (
        <>
          <div className="mt-6">
            <CodeInput value={code} onChange={setCode} disabled={busy} />
          </div>
          <button
            disabled={busy || code.length !== 6}
            className="mt-6 w-full rounded-lg bg-ink py-2.5 text-[15px] font-medium text-white transition hover:bg-ink-2 disabled:opacity-40"
          >
            {busy ? "Verifying…" : submitLabel}
          </button>
        </>
      )}
      {error && (
        <p role="alert" className="mt-4 text-[14px] text-refutes">
          {error}
        </p>
      )}

      {challenge.mock && (
        <div className="mt-5 rounded-lg border border-dashed border-line-2 p-3 text-[12px] text-muted">
          Local mock: the code is in the server log.
          {tap && (
            <span className="mt-2 flex gap-2">
              <button
                type="button"
                onClick={() => void mockTap("approve")}
                className="rounded-md border border-line-2 bg-panel px-2.5 py-1 text-[12px] font-normal text-ink"
              >
                Simulate tap “Yes”
              </button>
              <button
                type="button"
                onClick={() => void mockTap("reject")}
                className="rounded-md border border-line-2 bg-panel px-2.5 py-1 text-[12px] font-normal text-ink"
              >
                Simulate “No”
              </button>
            </span>
          )}
        </div>
      )}
    </form>
  );
}
