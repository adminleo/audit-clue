import { createServer } from "../api/app.ts";
import { createPreview } from "./runtime.ts";

const preview = await createPreview();
const server = createServer(Number(Bun.env.PORT || 8787), { preview, hostname: Bun.env.HOST });
console.log(`Synthetic case preview on ${server.url.href}`);
async function shutdown() {
  await server.stop(true);
  preview.close();
  process.exit(0);
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
