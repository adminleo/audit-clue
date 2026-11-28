/** This public endpoint may report only the deploy label and Git revision of a sample-data server. */
export function previewHealth(enabled: boolean, env: Record<string, string | undefined>) {
  if (!enabled) return { ok: true };

  const commit = env.AUDIT_PREVIEW_SHA ?? "";
  const sha = /^[0-9a-f]{7,64}$/i.test(commit) ? commit.toLowerCase() : null;
  const label = env.AUDIT_PREVIEW_LABEL?.trim() || "Local preview";
  return { ok: true, preview: { label, sha } };
}
