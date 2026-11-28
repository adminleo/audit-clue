/** Write contracts/*.schema.json from packages/contracts/src/index.ts. Output is deterministic: run it twice, get no diff. */
import { join } from "node:path";
import { z } from "zod";
import { SCHEMAS } from "../src/index.ts";

/**
 * A `.default(fn)` (e.g. `created_at: timestamp().default(now)`) is re-evaluated on every read, so its value would end
 * up in the JSON as whatever the clock said at dump time. Read it twice a moment apart and drop it if it moved.
 */
function isDynamicDefault(schema: z.core.$ZodType): boolean {
  if (!(schema instanceof z.core.$ZodDefault || schema instanceof z.core.$ZodPrefault)) return false;
  const read = () => JSON.stringify(schema._zod.def.defaultValue);
  const first = read();
  Bun.sleepSync(2);
  return read() !== first;
}

/** Contract name → schema file content. */
export function buildSchemas(): Record<string, string> {
  const files: Record<string, string> = {};
  for (const [name, schema] of Object.entries(SCHEMAS)) {
    const json = z.toJSONSchema(schema, {
      target: "draft-2020-12",
      io: "input",
      override: ({ zodSchema, jsonSchema }) => {
        if (isDynamicDefault(zodSchema)) delete jsonSchema.default;
      },
    });
    files[name] = JSON.stringify(json, null, 2) + "\n";
  }
  return files;
}

if (import.meta.main) {
  const root = join(import.meta.dir, "../../..");
  for (const [name, content] of Object.entries(buildSchemas())) {
    await Bun.write(join(root, "contracts", `${name}.schema.json`), content);
    console.log("wrote", name);
  }
  // Same layout as `vp check` expects, so a fresh dump never shows up as a formatting finding.
  const fmt = Bun.spawnSync(["bunx", "vp", "fmt", "contracts"], { cwd: root, stdio: ["ignore", "inherit", "inherit"] });
  if (fmt.exitCode !== 0) process.exit(fmt.exitCode ?? 1);
}
