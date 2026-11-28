import { expect, test } from "bun:test";
import { buildSchemas } from "./dump-schemas.ts";

test("schema dump is deterministic", () => {
  expect(buildSchemas()).toEqual(buildSchemas());
});

test("no clock value leaks into a default", () => {
  for (const [name, content] of Object.entries(buildSchemas())) {
    expect(content, name).not.toMatch(/"default": "\d{4}-\d\d-\d\dT/);
  }
});

test("committed contracts/*.schema.json are up to date (run `bun run schemas`)", async () => {
  for (const [name, content] of Object.entries(buildSchemas())) {
    const committed: unknown = await Bun.file(
      new URL(`../../../contracts/${name}.schema.json`, import.meta.url),
    ).json();
    expect(committed, name).toEqual(JSON.parse(content));
  }
});
