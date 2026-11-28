import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../config.ts";
import { assertInside, confinedPath } from "../safe-path.ts";
import { PbcClient } from "./client.ts";

const client = () => {
  const root = mkdtempSync(join(tmpdir(), "pbc-paths-"));
  return new PbcClient(loadConfig("practice", { AUDIT_CLUE_BASE_URL: "https://audit-clue.example" }, root));
};

test("document IDs from the API cannot leave the document cache", () => {
  const c = client();
  expect(c.localPath({ document_id: "DOC-123", filename: "invoice.pdf" })).toStartWith(c.docDir);
  for (const document_id of ["../../etc/passwd", "a/b", "..", ".hidden", "x\0y"]) {
    expect(() => c.localPath({ document_id, filename: "a.pdf" })).toThrow();
  }
  expect(c.localPath({ document_id: "D1", filename: "../../evil.pdf" })).toBe(join(c.docDir, "D1__evil.pdf"));
});

test("only real entry numbers are looked up in the response cache", () => {
  const c = client();
  writeFileSync(join(c.pbcDir, "..", "secret.json"), "{}");
  expect(c.cached("../secret")).toBeNull();
  expect(c.cached("GJ-2025-0000001")).toBeNull();
});

test("download paths stay on the configured host (the team token goes with the request)", () => {
  const c = client();
  expect(c.downloadUrl("/api/practice/documents/D1")).toBe("https://audit-clue.example/api/practice/documents/D1");
  for (const p of ["@attacker.example/x", "//attacker.example/api/x", "https://attacker.example/api/x", "/other/x"]) {
    expect(() => c.downloadUrl(p)).toThrow();
  }
});

test("received files are read only from their own folders", () => {
  const root = mkdtempSync(join(tmpdir(), "roots-"));
  expect(assertInside([root], join(root, "docs", "a.pdf"))).toBe(join(root, "docs", "a.pdf"));
  expect(() => assertInside([root], join(root, "..", "elsewhere.pdf"))).toThrow();
});

test("confinedPath rebuilds the read path inside its allowed folder and refuses escapes", () => {
  const root = mkdtempSync(join(tmpdir(), "confined-"));
  writeFileSync(join(root, "a.csv"), "x");
  expect(confinedPath([root], join(root, "a.csv"))).toBe(join(root, "a.csv"));
  expect(() => confinedPath([root], join(root, "..", "etc", "passwd"))).toThrow("outside");
  expect(() => confinedPath([root], "/etc/passwd")).toThrow("outside");
});
