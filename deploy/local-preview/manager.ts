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

async function command(argv: string[], timeout = 60_000, input?: Blob) {
  const child = Bun.spawn(argv, {
    stdin: input ?? "ignore",
    stdout: "pipe",
    stderr: "pipe",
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

async function github<T>(path: string, filter: string, paginate = false): Promise<T> {
  const args = ["gh", "api", `repos/${repo}/${path}`];
  if (paginate) args.push("--paginate");
  const json = await command([...args, "--jq", filter]);
  if (paginate)
    return json
      .split(/\r?\n/)
      .filter(Boolean)
      .flatMap((page) => JSON.parse(page)) as T;
  return JSON.parse(json) as T;
}

async function listRefs(): Promise<PreviewRef[]> {
  const [main, prs] = await Promise.all([
    github<{ sha: string }>("commits/main", "{sha}"),
    github<PreviewRef[]>(
      "pulls?state=open&per_page=100",
      "[.[] | {id:(.number|tostring), title, sha:.head.sha, branch:.head.ref, url:.html_url}]",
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
async function findBuild(ref: PreviewRef, name: string) {
  const runs = await github<{ id: number }[]>(
    `actions/artifacts?name=${name}&per_page=100`,
    "[.artifacts[] | select(.expired == false) | .workflow_run | {id}]",
  );
  for (const entry of runs) {
    const run = await github<{
      path: string;
      event: string;
      head_sha: string;
      head_branch: string;
      conclusion: string;
    }>(`actions/runs/${entry.id}`, "{path,event,head_sha,head_branch,conclusion}");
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

async function buildStatus(ref: PreviewRef) {
  const runs = await github<{ conclusion: string | null; html_url: string }[]>(
    `actions/runs?head_sha=${ref.sha}&event=${ref.id === "main" ? "push" : "pull_request"}&per_page=100`,
    `[.workflow_runs[] | select(.path == "${workflow}") | {conclusion,html_url}]`,
  );
  return runs[0];
}

export class LocalManager implements PreviewManager {
  private state: PreviewState = { refs: [], selected: "main", status: "Fetching branches from GitHub" };
  private live?: Instance;
  private busy = false;
  private again = false;
  private stopped = false;
  snapshot = () => ({ ...this.state, running: this.live && { id: this.live.id, sha: this.live.sha } });
  running = () => this.live;

  select(id: string) {
    if (!this.state.refs.some((ref) => ref.id === id)) throw new Error("This pull request is no longer open");
    this.state.selected = id;
    this.state.status = "Checking selected revision";
    void this.refresh();
  }

  async refresh() {
    if (this.stopped) return;
    if (this.busy) {
      this.again = true;
      return;
    }
    this.busy = true;
    try {
      this.state.refs = await listRefs();
      this.state.updatedAt = new Date().toISOString();
      this.state.error = undefined;
      const ref = this.state.refs.find((entry) => entry.id === this.state.selected) ?? this.state.refs[0]!;
      this.state.selected = ref.id;
      if (this.live && !this.state.refs.some((entry) => entry.id === this.live?.id)) {
        const old = this.live;
        this.live = undefined;
        await this.retire(old);
      }
      if (
        this.live?.id === ref.id &&
        this.live.sha === ref.sha &&
        (await command(["docker", "inspect", "-f", "{{.State.Running}}", this.live.container]).catch(() => "")) ===
          "true"
      ) {
        this.state.status = this.live.source;
        return;
      }
      if (!shaPattern.test(ref.sha)) throw new Error("GitHub returned an invalid revision");
      const name = `local-preview-${ref.id}-${ref.sha}`;
      const run = await findBuild(ref, name);
      if (!run) {
        const recent = await buildStatus(ref);
        if (recent && recent.conclusion !== "success") {
          this.state.status = recent.conclusion
            ? `GitHub build ${recent.conclusion} · ${recent.html_url}`
            : "GitHub is building this commit";
          return;
        }
      }
      this.state.status = run ? "Downloading the tested build from GitHub" : "Building this revision locally in Docker";
      await this.launch(ref, run, name);
    } catch (error) {
      this.state.status = "Preview update failed. Retrying on the next check";
      this.state.error = error instanceof Error ? error.message : String(error);
    } finally {
      this.busy = false;
      if (this.again && !this.stopped) {
        this.again = false;
        void this.refresh();
      }
    }
  }

  private async launch(ref: PreviewRef, run: number | undefined, name: string) {
    const dir = await mkdtemp(join(tmpdir(), "audit-preview-"));
    const container = `audit-local-preview-${crypto.randomUUID()}`;
    const source = run
      ? ref.id === "main"
        ? "Serving the main build from GitHub Actions"
        : "Serving the PR merge build from GitHub Actions"
      : "Serving the selected revision with local preview support";
    const instance = { id: ref.id, sha: ref.sha, container, image: container + ":local", source };
    let serving = false;
    try {
      if (run) {
        await command(["gh", "run", "download", String(run), "--repo", repo, "-n", name, "-D", dir], 600_000);
        await command(
          ["docker", "import", "--change", `LABEL ${ownerLabel}=true`, "-", instance.image],
          300_000,
          Bun.file(join(dir, "rootfs.tar.gz")),
        );
      } else {
        await buildSourcePreview(ref, dir, instance.image);
      }
      if (this.stopped || this.state.selected !== ref.id) return;
      this.state.status = "Starting the isolated sample case";
      await command([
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
      for (let attempt = 0; attempt < 30 && !this.stopped && this.state.selected === ref.id; attempt++) {
        const probe = await command(["docker", "exec", "-i", container, "/usr/local/bin/bun", "-"], 8_000, check).then(
          () => true,
          () => false,
        );
        if (probe) {
          ready = true;
          break;
        }
        if ((await command(["docker", "inspect", "-f", "{{.State.Running}}", container])) !== "true") break;
        await Bun.sleep(1000);
      }
      if (this.stopped || this.state.selected !== ref.id) return;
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
    await command(["docker", "rm", "-fv", instance.container]).catch(() => {});
    await command(["docker", "image", "rm", instance.image]).catch(() => {});
  }

  async stop() {
    this.stopped = true;
    if (this.live) await this.retire(this.live);
    while (this.busy) await Bun.sleep(100);
  }
}
