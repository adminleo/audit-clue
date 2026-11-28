import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appendTrail, readTrail, verifyTrail } from "./trail.ts";

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "trail-"));
  const file = join(dir, "doc.html");
  writeFileSync(file, "<p>Payee name as keyed Quiet Counsel</p>");
  const path = join(dir, "audit-trail.jsonl");
  const sha = new Bun.CryptoHasher("sha256").update(readFileSync(file)).digest("hex");
  appendTrail(path, "pbc_live", { tx_ids: ["GJ-2025-0000001"], units_charged: 1 });
  appendTrail(path, "document", { document_id: "doc-1", path: file, sha256: sha });
  appendTrail(path, "proof_check", { person_id: "p-00010", verdict: "proven" });
  return { path, file, dir };
}

test("an untouched trail and its files verify", () => {
  const { path, dir } = setup();
  expect(verifyTrail(path, [dir])).toEqual({ records: 3, problems: [] });
  expect(readTrail(path).map((r) => r.seq)).toEqual([1, 2, 3]);
});

test("editing, removing a record, or changing a downloaded file is detected", () => {
  const edited = setup();
  const lines = readFileSync(edited.path, "utf8").trim().split("\n");
  writeFileSync(edited.path, [lines[0], lines[1]!.replace('"doc-1"', '"doc-2"'), lines[2]].join("\n") + "\n");
  expect(verifyTrail(edited.path, [edited.dir]).problems.map((p) => p.problem)).toContain(
    "record was edited after it was written",
  );

  const removed = setup();
  const l2 = readFileSync(removed.path, "utf8").trim().split("\n");
  writeFileSync(removed.path, [l2[0], l2[2]].join("\n") + "\n");
  expect(verifyTrail(removed.path, [removed.dir]).problems.length).toBeGreaterThan(0);

  const changed = setup();
  writeFileSync(changed.file, "<p>Payee name as keyed Someone Else</p>");
  expect(verifyTrail(changed.path, [changed.dir]).problems[0]!.problem).toContain("file changed since download");
});

test("a recorded path outside the document folders is reported, never read", () => {
  const { path, dir } = setup();
  expect(verifyTrail(path, [join(dir, "elsewhere")]).problems[0]!.problem).toContain("outside the document folders");
});
