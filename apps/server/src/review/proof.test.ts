/** The last proof check per draft is read back from the audit trail; it decides whether Freigeben may start. */
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appendTrail, trailPath } from "../audit/trail.ts";
import type { Config } from "../config.ts";
import { latestVerdicts } from "./proof.ts";

const dir = mkdtempSync(join(tmpdir(), "proof-"));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

test("the latest proof check per draft wins; other trail records are ignored", () => {
  const cfg = { logDir: dir } as Config;
  const log = (kind: string, payload: Record<string, unknown>) => appendTrail(trailPath(dir), kind, payload);
  log("proof_check", { draft_id: "d-1", person_id: "p-1", verdict: "proven" });
  log("proof_check", { draft_id: "d-2", person_id: "p-2", verdict: "proven" });
  log("proof_override", { draft_id: "d-2", user: "x", verdict: "strong", reason: "r".repeat(20) });
  log("proof_check", { draft_id: "d-2", person_id: "p-2", verdict: "strong" });
  const v = latestVerdicts(cfg);
  expect(v.get("d-1")?.verdict).toBe("proven");
  expect(v.get("d-2")?.verdict).toBe("strong");
  expect(v.size).toBe(2);
});
