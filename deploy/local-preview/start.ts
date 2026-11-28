import { startDashboard } from "./dashboard.ts";
import { LocalManager } from "./manager.ts";
import { startProxy } from "./proxy.ts";

const manager = new LocalManager();
const dashboard = startDashboard(manager);
const proxy = startProxy(manager.running, "docker");
console.log("Website previews are available at http://localhost:8790");
void manager.refresh();
const timer = setInterval(() => void manager.refresh(), 60_000);

async function shutdown() {
  clearInterval(timer);
  await Promise.all([dashboard.stop(true), proxy.stop(true)]);
  await manager.stop();
  process.exit(0);
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
