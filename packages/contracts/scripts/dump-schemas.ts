/** Write contracts/*.schema.json from packages/contracts/src/index.ts. */
import { z } from "zod";
import { SCHEMAS } from "../src/index.ts";

const out = new URL("../../../contracts/", import.meta.url);
for (const [name, schema] of Object.entries(SCHEMAS)) {
  const json = z.toJSONSchema(schema, { target: "draft-2020-12", io: "input" });
  await Bun.write(new URL(`${name}.schema.json`, out), JSON.stringify(json, null, 2) + "\n");
  console.log("wrote", name);
}
