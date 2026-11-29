/**
 * bun run desktop:build — builds the macOS app and DMG for this machine's architecture (desktop/README.md).
 *
 *   1. builds the web app (apps/web/dist)
 *   2. stages desktop/build/payload/: the Bun runtime, the bundled desktop backend, chDB's native package, the web app
 *   3. runs the Tauri bundler: desktop/src-tauri/target/release/bundle/{macos,dmg}/
 *
 * `--stage-only` stops after step 2 (for `cargo tauri dev`). Nothing here reads or writes keys or .env.
 */
import { $ } from "bun";
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "../..");
const DESKTOP = join(ROOT, "desktop");
const PAYLOAD = join(DESKTOP, "build", "payload");
const TAURI_CLI = "@tauri-apps/cli@2.11.2";
const stageOnly = process.argv.includes("--stage-only");

if (process.platform !== "darwin") throw new Error("the desktop app builds on macOS only");
const arch = process.arch === "arm64" ? "arm64" : process.arch === "x64" ? "x64" : null;
if (!arch) throw new Error(`unsupported architecture ${process.arch}`);

type Manifest = { name: string; dependencies?: Record<string, string> };
const manifest = (dir: string) => JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as Manifest;

/** Node-style lookup of `name` from a package's real directory (works for Bun's isolated and hoisted layouts). */
function findPackage(name: string, from: string): string {
  for (let dir = from; dir !== dirname(dir); dir = dirname(dir)) {
    const candidate = basename(dir) === "node_modules" ? join(dir, name) : join(dir, "node_modules", name);
    if (existsSync(join(candidate, "package.json"))) return realpathSync(candidate);
  }
  throw new Error(`package ${name} not found from ${from} (run bun install)`);
}

/** Copies a package and its runtime dependencies (not peers) flat into `target/node_modules`. */
function copyPackage(name: string, from: string, target: string, done = new Set<string>()) {
  if (done.has(name)) return;
  done.add(name);
  const dir = findPackage(name, from);
  cpSync(dir, join(target, "node_modules", name), { recursive: true, dereference: true });
  for (const dep of Object.keys(manifest(dir).dependencies ?? {})) copyPackage(dep, dir, target, done);
}

console.log("1/3 web app");
await $`bun run build`.cwd(ROOT);

console.log(`2/3 payload (darwin-${arch})`);
rmSync(PAYLOAD, { recursive: true, force: true });
mkdirSync(join(PAYLOAD, "runtime"), { recursive: true });

// The same Bun that runs this script (pin it in CI): the backend runs on it unchanged, like the server image.
const bun = realpathSync(process.execPath);
cpSync(bun, join(PAYLOAD, "runtime", "bun"));
chmodSync(join(PAYLOAD, "runtime", "bun"), 0o755);

const server = join(PAYLOAD, "server");
const built = await Bun.build({
  entrypoints: [join(ROOT, "apps/server/src/desktop/main.ts")],
  target: "bun",
  outdir: server,
  naming: "server.js",
  // chDB loads a 350 MB native library next to its addon; it ships as a package beside the bundle.
  external: ["chdb"],
});
if (!built.success) throw new AggregateError(built.logs, "bundling the desktop backend failed");

const serverDir = join(ROOT, "apps/server");
copyPackage("chdb", serverDir, server);
copyPackage(`@chdb/lib-darwin-${arch}`, findPackage("chdb", serverDir), server);

cpSync(join(ROOT, "apps/web/dist"), join(PAYLOAD, "web"), { recursive: true });
console.log(`   ${readdirSync(join(server, "node_modules")).join(", ")}`);

if (stageOnly) process.exit(0);

console.log("3/3 Tauri bundle");
await $`bunx ${TAURI_CLI} build`.cwd(join(DESKTOP, "src-tauri"));
const dmgDir = join(DESKTOP, "src-tauri/target/release/bundle/dmg");
for (const dmg of readdirSync(dmgDir).filter((f) => f.endsWith(".dmg"))) console.log(`DMG: ${join(dmgDir, dmg)}`);
