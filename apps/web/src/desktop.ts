/**
 * The desktop app (desktop/README.md): status from the local backend, writes through the native shell. Key values go
 * from the form straight to the macOS Keychain via the shell; the backend only ever reports yes/no.
 */
import { z } from "zod";
import { useApi } from "./api.ts";

export const DesktopStatus = z.object({
  desktop: z.literal(true),
  home: z.string(),
  dataset: z.string(),
  datasets: z.array(z.string()),
  gemini_key: z.boolean(),
  llm: z.object({
    provider: z.enum(["gemini", "openai-compatible"]),
    enabled: z.boolean(),
    model: z.string(),
    base_url: z.string().nullable(),
    key: z.boolean(),
  }),
  challenge_token: z.boolean(),
  clickhouse: z.object({ host: z.string(), database: z.string() }).nullable(),
  dry_run: z.boolean(),
  budget: z.number(),
});
export type DesktopStatus = z.infer<typeof DesktopStatus>;

/** Present only on the desktop backend; the web server answers 404 and this stays undefined. */
export function useDesktop() {
  return useApi("/api/desktop/status", DesktopStatus);
}

type Invoke = (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;

/** Calls a command of the native shell (desktop/src-tauri/src/main.rs). */
export function shell(cmd: string, args?: Record<string, unknown>): Promise<unknown> {
  const invoke = (window as { __TAURI_INTERNALS__?: { invoke: Invoke } }).__TAURI_INTERNALS__?.invoke;
  if (!invoke) return Promise.reject(new Error("Open this page in the Audit Clue desktop app."));
  return invoke(cmd, args);
}

/** Expired desktop session: the shell's launch cookie buys a fresh one without a login screen. */
export async function renewDesktopSession(): Promise<boolean> {
  const res = await fetch("/api/desktop/session", { method: "POST" }).catch(() => null);
  return Boolean(res?.ok);
}
