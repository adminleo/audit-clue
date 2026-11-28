import { expect, test } from "bun:test";
import type { PreviewRef } from "./dashboard.ts";
import { LocalManager } from "./manager.ts";

function gate() {
  let open!: () => void;
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { wait, open };
}

function revision(id: string, digit: string): PreviewRef {
  return { id, title: id, branch: id, sha: digit.repeat(40) };
}

test("refresh discovers PRs during a build, and switching target or SHA supersedes stale builds", async () => {
  const main = revision("main", "a");
  const first = revision("7", "b");
  const changed = revision("7", "c");
  const added = revision("8", "d");
  let refs = [main, first];
  const builds = new Map(
    [main, first, changed, added].map((ref) => [
      ref.sha,
      { started: gate(), finish: gate(), signal: undefined as AbortSignal | undefined, count: 0 },
    ]),
  );
  const stage = (ref: PreviewRef) => builds.get(ref.sha)!;
  const manager = new LocalManager({
    listRefs: async () => refs,
    findBuild: async () => undefined,
    buildStatus: async () => undefined,
    command: async (argv) => (argv[1] === "inspect" ? "true" : ""),
    buildSourcePreview: async (ref, _dir, _image, signal) => {
      const task = stage(ref);
      task.count++;
      task.signal = signal;
      task.started.open();
      // Delay even after cancellation, as can happen while Docker finishes a command.
      await task.finish.wait;
    },
  });
  async function waitUntilLive(ref: PreviewRef) {
    for (let i = 0; i < 100 && manager.running()?.sha !== ref.sha; i++) await Bun.sleep(5);
    expect(manager.running()?.sha).toBe(ref.sha);
  }
  try {
    await manager.refresh();
    await stage(main).started.wait;
    stage(main).finish.open();
    await waitUntilLive(main);
    manager.select(first.id);
    await stage(first).started.wait;
    refs = [main, first, added];
    await manager.refresh();
    expect(manager.snapshot().refs).toContain(added);
    expect(stage(first).count).toBe(1);

    refs = [main, changed, added];
    await manager.refresh();
    await stage(changed).started.wait;
    expect(stage(first).signal?.aborted).toBe(true);
    manager.select(added.id);
    await stage(added).started.wait;
    expect(stage(changed).signal?.aborted).toBe(true);
    expect(manager.running()?.sha).toBe(main.sha);

    stage(added).finish.open();
    await waitUntilLive(added);
    stage(first).finish.open();
    stage(changed).finish.open();
    await manager.refresh();
    expect(manager.running()?.sha).toBe(added.sha);
    expect(manager.snapshot().error).toBeUndefined();
  } finally {
    for (const build of builds.values()) build.finish.open();
    await manager.stop();
  }
});
