import { expect, test } from "bun:test";
import { previewHealth } from "./preview-health.ts";

const commit = "bd8795c58fc6a8455507d9c1fd811d58e365c3fc";

test("regular servers expose only liveness, even when revision metadata is set", () => {
  expect(previewHealth(false, { AUDIT_PREVIEW_LABEL: "PR #7", AUDIT_PREVIEW_SHA: commit })).toEqual({ ok: true });
});

test("sample-data servers report the deployed revision and only public metadata", () => {
  const env = { AUDIT_PREVIEW_LABEL: "PR #7", AUDIT_PREVIEW_SHA: commit, UNRELATED: "private" };
  expect(previewHealth(true, env)).toEqual({
    ok: true,
    preview: { label: "PR #7", sha: commit },
  });
});

test("local previews can open the sample without a known revision", () => {
  expect(previewHealth(true, { AUDIT_PREVIEW_SHA: "unexpanded-variable" })).toEqual({
    ok: true,
    preview: { label: "Local preview", sha: null },
  });
});
