import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { PreviewRef } from "./dashboard.ts";
import { inBuildJob } from "./windows-build-job.ts";

const upstream = "https://github.com/adminleo/audit-clue.git";
const checkout = resolve(import.meta.dir, "../..");
const shaPattern = /^[0-9a-f]{40}$/;
const gitEnv = { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" };

async function tail(stream: ReadableStream<Uint8Array>) {
  const decoder = new TextDecoder();
  let output = "";
  for await (const chunk of stream) output = (output + decoder.decode(chunk, { stream: true })).slice(-4096);
  return (output + decoder.decode()).trim();
}

async function command(args: string[], signal: AbortSignal, stdin?: ReadableStream<Uint8Array>, timeout = 120_000) {
  signal.throwIfAborted();
  const child = Bun.spawn(args, {
    stdin: stdin ?? "ignore",
    stdout: "pipe",
    stderr: "pipe",
    signal,
    env: args[0] === "git" ? gitEnv : process.env,
  });
  const timer = setTimeout(() => child.kill(), timeout);
  try {
    const [exit, out, err] = await Promise.all([child.exited, tail(child.stdout), tail(child.stderr)]);
    if (exit !== 0) throw new Error((err || out || `${args[0]} exited with ${exit}`).slice(-1800));
    return out;
  } finally {
    clearTimeout(timer);
  }
}

/** Build the selected GitHub revision when its Actions artifact is unavailable. The caller owns the directory and tag. */
export async function buildSourcePreview(
  ref: PreviewRef,
  dir: string,
  image: string,
  signal: AbortSignal,
): Promise<void> {
  if (!shaPattern.test(ref.sha) || !(ref.id === "main" || /^[1-9]\d*$/.test(ref.id))) {
    throw new Error("Invalid GitHub preview revision.");
  }
  const localGit = (...args: string[]) => command(["git", "-C", checkout, ...args], signal);
  const origin = await localGit("remote", "get-url", "origin");
  if (
    !/^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)adminleo\/audit-clue(?:\.git)?\/?$/i.test(
      origin,
    )
  ) {
    throw new Error("The preview supervisor must run from a checkout of adminleo/audit-clue.");
  }
  const harness = await localGit("rev-parse", "--verify", "HEAD^{commit}");
  if (!shaPattern.test(harness)) throw new Error("Invalid local harness revision.");
  await localGit("cat-file", "-e", `${harness}:apps/server/src/preview/index.ts`).catch(() => {
    throw new Error("The checked-out supervisor revision must include the committed sample preview.");
  });
  const store = await localGit("rev-parse", "--path-format=absolute", "--git-path", "objects");
  const bare = join(dir, "source.git");
  const git = (...args: string[]) => command(["git", "--git-dir", bare, ...args], signal);
  await command(["git", "init", "--bare", "--template=", bare], signal);
  // Existing history is readable in-place. Fetched packfiles and refs live only in the temporary bare repo.
  await mkdir(join(bare, "objects", "info"), { recursive: true });
  await writeFile(join(bare, "objects", "info", "alternates"), store + "\n");
  await git("update-ref", "refs/heads/harness", harness);
  const sourceRef = ref.id === "main" ? "refs/heads/main" : `refs/pull/${ref.id}/head`;
  await git("fetch", "--no-tags", "--no-recurse-submodules", upstream, `+${sourceRef}:refs/heads/selected`);
  const actual = await git("rev-parse", "--verify", "refs/heads/selected^{commit}");
  if (actual !== ref.sha)
    throw new Error("The GitHub branch changed before the build. Refresh to get the latest commit.");

  let tree = actual;
  const hasPreview = await git("cat-file", "-e", `${actual}:apps/server/src/preview/index.ts`).then(
    () => true,
    () => false,
  );
  if (!hasPreview) {
    try {
      tree = (await git("merge-tree", "--write-tree", "--name-only", harness, actual)).split(/\r?\n/)[0]!;
    } catch (error) {
      throw new Error("The selected revision conflicts with the preview harness. " + String(error).slice(-800));
    }
  }
  if (!shaPattern.test(tree)) throw new Error("Git did not produce a preview tree.");

  const archive = Bun.spawn(["git", "--git-dir", bare, "archive", "--format=tar", tree], {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "ignore",
    env: gitEnv,
    signal,
  });
  try {
    // Pass only versioned repository contents; clear automatic proxy build arguments from Docker client settings.
    const proxies = ["HTTP_PROXY", "HTTPS_PROXY", "FTP_PROXY", "ALL_PROXY", "NO_PROXY"].flatMap((name) => [
      "--build-arg",
      name + "=",
      "--build-arg",
      name.toLowerCase() + "=",
    ]);
    await command(
      inBuildJob(["docker", "build", "--tag", image, ...proxies, "-"]),
      signal,
      archive.stdout,
      25 * 60_000,
    );
    if ((await archive.exited) !== 0) throw new Error("Git could not archive the preview tree.");
  } finally {
    if (archive.exitCode === null) archive.kill();
  }
}
