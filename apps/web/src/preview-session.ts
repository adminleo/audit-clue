import { z } from "zod";

export const PreviewHealth = z.object({
  ok: z.literal(true),
  preview: z.object({ label: z.string(), sha: z.string().nullable() }).optional(),
});
export type Preview = NonNullable<z.infer<typeof PreviewHealth>["preview"]>;

/** Reload is safe once the same preview target has changed commit and renewed its guest session. */
export async function renewUpdatedPreview(origin: string, previous: Preview, signal: AbortSignal): Promise<boolean> {
  const init = { cache: "no-store", credentials: "same-origin", signal } as const;
  const health = await fetch(new URL("/api/health", origin), init);
  if (!health.ok) return false;
  const { preview } = PreviewHealth.parse(await health.json());
  if (!preview?.sha || preview.label !== previous.label || preview.sha === previous.sha) return false;

  const session = await fetch(new URL("/preview", origin), init);
  return session.ok && session.redirected && session.url === new URL("/app/cases", origin).href;
}
