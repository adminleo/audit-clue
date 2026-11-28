import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PreviewManager, PreviewRef, PreviewState } from "./dashboard.ts";
import { buildSourcePreview } from "./source-build.ts";

const repo = "adminleo/audit-clue";
const workflow = ".github/workflows/preview.yml";
const ownerLabel = "tech.creativate.audit-clue.local-preview";
const shaPattern = /^[0-9a-f]{40}$/;
type Instance = { id: string; sha: string; container: string; image: string; source: string };

async function command(argv: string[], timeout = 60_000, input?: Blob, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const child = Bun.spawn(argv, {
    stdin: input ?? "ignore",
    stdout: "pipe",
    stderr: "pipe",
    signal,
    env: { ...process.env, GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1" },
  });
  const timer = setTimeout(() => child.kill(), timeout);
  try {
    const [code, output, error] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);
    if (code !== 0) throw new Error(error.trim().slice(-500) || `${argv[0]} exited with status ${code}`);
    return output.trim();
  } finally {
    clearTimeout(timer);
  }
}

async function github<T>(path: string, filter: string, signal?: AbortSignal, paginate = false): Promise<T> {
  const args = ["gh", "api", `repos/${repo}/${path}`];
  if (paginate) args.push("--paginate");
  const json = await command([...args, "--jq", filter], undefined, undefined, signal);
  if (paginate)
    return json
      .split(/\r?\n/)
      .filter(Boolean)
      .flatMap((page) => JSON.parse(page)) as T;
  return JSON.parse(json) as T;
}

async function listRefs(signal: AbortSignal): Promise<PreviewRef[]> {
  const [main, prs] = await Promise.all([
    github<{ sha: string }>("git/ref/heads/main", "{sha:.object.sha}", signal),
    github<PreviewRef[]>(
      "pulls?state=open&per_page=100",
      "[.[] | {id:(.number|tostring), title, sha:.head.sha, branch:.head.ref, url:.html_url}]",
      signal,
      true,
    ),
  ]);
  return [
    {
      id: "main",
      title: "Latest merged website",
      sha: main.sha,
      branch: "main",
      url: `https://github.com/${repo}/tree/main`,
    },
    ...prs,
  ];
}

// Artifact names alone are insufficient: confirm the producing workflow, Git event and revision.
async function findBuild(ref: PreviewRef, name: string, signal: AbortSignal) {
  const runs = await github<{ id: number }[]>(
    `actions/artifacts?name=${name}&per_page=100`,
    "[.artifacts[] | select(.expired == false) | .workflow_run | {id}]",
    signal,
  );
  for (const entry of runs) {
    const run = await github<{
      path: string;
      event: string;
      head_sha: string;
      head_branch: string;
      conclusion: string;
    }>(`actions/runs/${entry.id}`, "{path,event,head_sha,head_branch,conclusion}", signal);
    if (
      run.path === workflow &&
      run.head_sha === ref.sha &&
      run.head_branch === ref.branch &&
      run.event === (ref.id === "main" ? "push" : "pull_request") &&
      run.conclusion === "success"
    )
      return entry.id;
  }
}

async function buildStatus(ref: PreviewRef, signal: AbortSignal) {
  const runs = await github<{ conclusion: string | null; html_url: string }[]>(
    `actions/runs?head_sha=${ref.sha}&event=${ref.id === "main" ? "push" : "pull_request"}&per_page=100`,
    `[.workflow_runs[] | select(.path == "${workflow}") | {conclusion,html_url}]`,
    signal,
  );
  return runs[0];
}

const operations = { listRefs, command, findBuild, buildStatus, buildSourcePreview };

export class LocalManager implements PreviewManager {
  private state: PreviewState = { refs: [], selected: "main", status: "Fetching branches from GitHub" };
  private live?: Instance;
  private lifetime = new AbortController();
  private discovery?: Promise<void>;
  private build?: { id: string; sha: string; controller: AbortController };
  private jobs = new Set<Promise<void>>();
  private readonly ops: typeof operations;
  constructor(overrides: Partial<typeof operations> = {}) {
    this.ops = { ...operations, ...overrides };
  }
  snapshot = () => ({ ...this.state, running: this.live && { id: this.live.id, sha: this.live.sha } });
  running = () => this.live;

  select(id: string) {
    if (!this.state.refs.some((ref) => ref.id === id)) throw new Error("This pull request is no longer open");
    this.state.selected = id;
    this.reconcile();
  }

  refresh() {
    if (this.lifetime.signal.aborted) return Promise.resolve();
    this.discovery ??= this.discover().finally(() => {
      this.discovery = undefined;
    });
    return this.discovery;
  }

  private async discover() {
    try {
      const refs = await this.ops.listRefs(this.lifetime.signal);
      if (this.lifetime.signal.aborted) return;
      this.state.refs = refs;
      this.state.updatedAt = new Date().toISOString();
      this.state.error = undefined;
      this.reconcile();
    } catch (error) {
      if (!this.lifetime.signal.aborted) this.state.error = "GitHub refresh failed. " + String(error);
    }
  }

  private reconcile() {
    if (this.lifetime.signal.aborted) return;
    const ref = this.state.refs.find((entry) => entry.id === this.state.selected) ?? this.state.refs[0];
    if (!ref) return;
    this.state.selected = ref.id;
    if (this.build?.id === ref.id && this.build.sha === ref.sha) return;
    this.build?.controller.abort();
    const controller = new AbortController();
    this.build = { id: ref.id, sha: ref.sha, controller };
    this.state.status = "Checking selected revision";
    this.state.error = undefined;
    const job = this.update(ref, controller.signal)
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        this.state.status = "Preview update failed. Retrying on the next check";
        this.state.error = error instanceof Error ? error.message : String(error);
      })
      .finally(() => {
        if (this.build?.controller === controller) this.build = undefined;
        this.jobs.delete(job);
      });
    this.jobs.add(job);
  }

  private async update(ref: PreviewRef, signal: AbortSignal) {
    if (!shaPattern.test(ref.sha)) throw new Error("GitHub returned an invalid revision");
    const live = this.live;
    if (live?.id === ref.id && live.sha === ref.sha) {
      const active = await this.ops
        .command(["docker", "inspect", "-f", "{{.State.Running}}", live.container], undefined, undefined, signal)
        .catch(() => "");
      signal.throwIfAborted();
      if (active === "true") {
        this.state.status = live.source;
        return;
      }
    }
    const name = `local-preview-${ref.id}-${ref.sha}`;
    const run = await this.ops.findBuild(ref, name, signal);
    signal.throwIfAborted();
    if (!run) {
      const recent = await this.ops.buildStatus(ref, signal);
      signal.throwIfAborted();
      if (recent && recent.conclusion !== "success") {
        this.state.status = recent.conclusion
          ? `GitHub build ${recent.conclusion} · ${recent.html_url}`
          : "GitHub is building this commit";
        return;
      }
    }
    this.state.status = run ? "Downloading the tested build from GitHub" : "Building this revision locally in Docker";
    await this.launch(ref, run, name, signal);
  }

  private async launch(ref: PreviewRef, run: number | undefined, name: string, signal: AbortSignal) {
    const dir = await mkdtemp(join(tmpdir(), "audit-preview-"));
    const container = `audit-local-preview-${crypto.randomUUID()}`;
    const source = run
      ? ref.id === "main"
        ? "Serving the main build from GitHub Actions"
        : "Serving the PR merge build from GitHub Actions"
      : "Serving the selected revision with local preview support";
    const instance = { id: ref.id, sha: ref.sha, container, image: container + ":local", source };
    const execute = (args: string[], timeout?: number, input?: Blob) => this.ops.command(args, timeout, input, signal);
    let serving = false;
    try {
      if (run) {
        await execute(["gh", "run", "download", String(run), "--repo", repo, "-n", name, "-D", dir], 600_000);
        await execute(
          ["docker", "import", "--change", `LABEL ${ownerLabel}=true`, "-", instance.image],
          300_000,
          Bun.file(join(dir, "rootfs.tar.gz")),
        );
      } else {
        await this.ops.buildSourcePreview(ref, dir, instance.image, signal);
      }
      signal.throwIfAborted();
      this.state.status = "Starting the isolated sample case";
      await execute([
        "docker",
        "run",
        "-d",
        "--name",
        container,
        "--label",
        ownerLabel,
        "--network",
        "none",
        "--read-only",
        "--no-healthcheck",
        "--tmpfs",
        "/tmp:rw,nosuid,nodev,size=256m",
        "--user",
        "1000:1000",
        "--cap-drop",
        "ALL",
        "--security-opt",
        "no-new-privileges",
        "--memory",
        "1g",
        "--cpus",
        "2",
        "--pids-limit",
        "512",
        "--workdir",
        "/app",
        "-e",
        "NODE_ENV=production",
        "-e",
        "PORT=8787",
        "-e",
        `AUDIT_PREVIEW_SHA=${ref.sha}`,
        "-e",
        `AUDIT_PREVIEW_LABEL=${ref.id === "main" ? "main" : "PR #" + ref.id}`,
        "--entrypoint",
        "/usr/local/bin/bun",
        instance.image,
        "--no-env-file",
        "apps/server/src/preview/index.ts",
      ]);
      const check = Bun.file(join(import.meta.dir, "check.ts"));
      let ready = false;
      for (let attempt = 0; attempt < 30 && !signal.aborted; attempt++) {
        const probe = await execute(["docker", "exec", "-i", container, "/usr/local/bin/bun", "-"], 8_000, check).then(
          () => true,
          () => false,
        );
        if (probe) {
          ready = true;
          break;
        }
        if ((await execute(["docker", "inspect", "-f", "{{.State.Running}}", container])) !== "true") break;
        await Bun.sleep(1000);
      }
      signal.throwIfAborted();
      if (!ready) throw new Error("The build failed its local sample-case check");
      const old = this.live;
      this.live = instance;
      serving = true;
      this.state.status = source;
      if (old) await this.retire(old);
    } finally {
      if (!serving) await this.retire(instance);
      await rm(dir, { recursive: true, force: true });
    }
  }

  private async retire(instance: Instance) {
    await this.ops.command(["docker", "rm", "-fv", instance.container]).catch(() => {});
    await this.ops.command(["docker", "image", "rm", instance.image]).catch(() => {});
  }

  async stop() {
    this.lifetime.abort();
    this.build?.controller.abort();
    await Promise.all([this.discovery, ...this.jobs]);
    if (this.live) await this.retire(this.live);
    this.live = undefined;
  }
}
