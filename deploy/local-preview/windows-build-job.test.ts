import { expect, test } from "bun:test";
import { inBuildJob } from "./windows-build-job.ts";

test.if(process.platform === "win32")("stopping one build job ends its child and grandchild only", async () => {
  const plugin = `
    const server = Bun.serve({ hostname:"127.0.0.1", port:0, fetch:() => new Response("ready") });
    process.stdout.write(String(server.port) + "\\n");
    setTimeout(() => process.exit(0), 10000);
  `;
  const cli = `
    const child = Bun.spawn([process.execPath, "-e", ${JSON.stringify(plugin)}], { stdout:"inherit", stderr:"inherit" });
    await child.exited;
  `;
  const fakeBuild = (signal?: AbortSignal) =>
    Bun.spawn(inBuildJob([process.execPath, "-e", cli]), {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "inherit",
      signal,
    });
  async function address(build: ReturnType<typeof fakeBuild>) {
    const reader = build.stdout.getReader();
    const { value } = await reader.read();
    reader.releaseLock();
    const port = Number(new TextDecoder().decode(value).trim());
    expect(port).toBeGreaterThan(0);
    return `http://127.0.0.1:${port}`;
  }
  async function alive(url: string) {
    return fetch(url, { keepalive: false, signal: AbortSignal.timeout(200) }).then(
      (r) => r.ok,
      () => false,
    );
  }
  async function stopped(url: string) {
    for (let i = 0; i < 50; i++) {
      if (!(await alive(url))) return true;
      await Bun.sleep(10);
    }
    return false;
  }
  const controller = new AbortController();
  const first = fakeBuild(controller.signal);
  const second = fakeBuild();
  try {
    const [a, b] = await Promise.all([address(first), address(second)]);
    expect(await alive(a)).toBe(true);
    expect(await alive(b)).toBe(true);
    controller.abort();
    await first.exited;
    expect(await stopped(a)).toBe(true);
    expect(await alive(b)).toBe(true);
    // The build timeout kills its wrapper through the same handle used here.
    second.kill();
    await second.exited;
    expect(await stopped(b)).toBe(true);
  } finally {
    if (first.exitCode === null) first.kill();
    if (second.exitCode === null) second.kill();
    await Promise.all([first.exited, second.exited]);
  }
});
