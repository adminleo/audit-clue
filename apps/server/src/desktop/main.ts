/** Backend entry of the desktop app (desktop/README.md). The launcher sets the environment and owns the port. */
import { createServer } from "../api/app.ts";
import { desktopOptions, ensureSample } from "./runtime.ts";

const desktop = desktopOptions(Bun.env);
ensureSample(desktop.home, Bun.env.AUDIT_CLUE_DATASET);
const server = createServer(Number(Bun.env.PORT || 0), { desktop, hostname: "127.0.0.1" });
console.log(`audit-clue desktop backend on ${server.url.href}`);

// The launcher holds our stdin open; when it quits or crashes, stdin ends and the backend goes with it.
void (async () => {
  for await (const _ of Bun.stdin.stream());
  process.exit(0);
})();
