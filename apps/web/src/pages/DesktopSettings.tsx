/**
 * Desktop settings (/app/settings, desktop app only): your own Gemini key and challenge token in the macOS Keychain,
 * request safety (dry run, budget) and which local dataset is open. Every save restarts the local backend, so what
 * this page shows is what the backend runs with.
 */
import { type FormEvent, type ReactNode, useState } from "react";
import { type DesktopStatus, shell, useDesktop } from "../desktop.ts";
import { Btn } from "../wb/ui.tsx";
import { PAGE } from "../page.ts";

const field =
  "mt-1.5 w-full rounded-lg border border-line-2 bg-panel px-3 py-2 text-[14px] text-ink outline-none transition placeholder:text-faint focus:border-ink focus:ring-4 focus:ring-ink/5";
const label = "block text-[13px] font-medium text-ink-2";

/** Saves through the shell, then restarts the backend; the shell reopens this page once it answers. */
async function applyAndRestart(write: () => Promise<unknown>) {
  await write();
  await shell("restart_backend", { next: "/app/settings" });
}

export function DesktopSettings() {
  const status = useDesktop();
  if (status.error)
    return (
      <div className={`${PAGE} pb-20`}>
        <h1 className="text-[26px] font-semibold tracking-[-0.02em]">Settings</h1>
        <p className="mt-3 text-[14px] text-muted">Settings exist only in the Audit Clue desktop app.</p>
      </div>
    );
  if (!status.data) return <div className="p-10 text-[14px] text-muted">Loading…</div>;
  const s = status.data;
  return (
    <div className={`${PAGE} pb-20`}>
      <header>
        <h1 className="text-[26px] font-semibold tracking-[-0.02em]">Settings</h1>
        <p className="mt-1 text-[14px] text-muted">
          Everything stays on this Mac. Keys live in the macOS Keychain, data in your own folder.
        </p>
      </header>
      <ModelSection status={s} />
      <SecretSection
        name="gemini_api_key"
        title="Gemini API key"
        note="Your own key, used when the AI model is Gemini. Without a model the app shows the plain, non-AI texts; detection and proof never depend on it."
        saved={s.gemini_key}
        placeholder="AIza…"
      />
      <SecretSection
        name="challenge_token"
        title="Challenge token"
        note="Optional. Only needed to request documents from the Audit Clue API for Practice or Final. Without it nothing is requested; local datasets never need it."
        saved={s.challenge_token}
        placeholder="Your team token"
      />
      <ClickHouseSection target={s.clickhouse} />
      <Requests status={s} />
      <Data status={s} />
    </div>
  );
}

function Section({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  return (
    <section className="mt-10 grid gap-4 border-t border-line pt-8 md:grid-cols-[220px_minmax(0,1fr)] md:gap-10">
      <div>
        <h2 className="text-[16px] font-semibold tracking-[-0.01em]">{title}</h2>
        <p className="mt-1 text-[13px] leading-relaxed text-muted">{note}</p>
      </div>
      <div className="min-w-0 rounded-xl border border-line bg-panel px-5 py-5">{children}</div>
    </section>
  );
}

function Problem({ error }: { error: string | null }) {
  return error ? (
    <p role="alert" className="mt-3 text-[13px] text-refutes">
      {error}
    </p>
  ) : null;
}

function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run(write: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await applyAndRestart(write);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  }
  return { busy, error, run };
}

function SecretSection(props: { name: string; title: string; note: string; saved: boolean; placeholder: string }) {
  const [value, setValue] = useState("");
  const { busy, error, run } = useAction();
  function save(e: FormEvent) {
    e.preventDefault();
    if (value.trim()) void run(() => shell("set_secret", { name: props.name, value: value.trim() }));
  }
  return (
    <Section title={props.title} note={props.note}>
      <p className="text-[14px]">
        {props.saved ? (
          <span className="text-supports">Saved in the Keychain</span>
        ) : (
          <span className="text-muted">Not set</span>
        )}
      </p>
      <form onSubmit={save} className="mt-3 flex flex-wrap items-end gap-3">
        <label className={`${label} min-w-[16rem] flex-1`}>
          {props.saved ? "Replace with a new value" : "Paste the value"}
          <input
            className={field}
            type="password"
            autoComplete="off"
            spellCheck={false}
            placeholder={props.placeholder}
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
        </label>
        <Btn type="submit" kind="primary" size="sm" disabled={busy || !value.trim()}>
          {busy ? "Saving…" : "Save"}
        </Btn>
        {props.saved && (
          <Btn
            kind="ghost"
            size="sm"
            disabled={busy}
            onClick={() => void run(() => shell("set_secret", { name: props.name, value: null }))}
          >
            Remove
          </Btn>
        )}
      </form>
      <Problem error={error} />
    </Section>
  );
}

/** ClickHouse Cloud for processed results: all three values go to the Keychain, the page shows only the host. */
function ClickHouseSection({ target }: { target: DesktopStatus["clickhouse"] }) {
  const host = target?.host ?? null;
  const [url, setUrl] = useState("");
  const [user, setUser] = useState("default");
  const [password, setPassword] = useState("");
  const [prefix, setPrefix] = useState("");
  const { busy, error, run } = useAction();
  function save(e: FormEvent) {
    e.preventDefault();
    void run(async () => {
      await shell("set_secret", { name: "clickhouse_url", value: url.trim() });
      await shell("set_secret", { name: "clickhouse_user", value: user.trim() || "default" });
      await shell("set_secret", { name: "clickhouse_password", value: password });
      await shell("set_secret", { name: "clickhouse_prefix", value: prefix.trim() || null });
    });
  }
  async function forget() {
    for (const name of ["clickhouse_url", "clickhouse_user", "clickhouse_password", "clickhouse_prefix"])
      await shell("set_secret", { name, value: null });
  }
  return (
    <Section
      title="ClickHouse Cloud"
      note="Optional. Where processed results (leads, evidence, verdicts) are kept. Processing itself always runs on this Mac."
    >
      <p className="text-[14px]">
        {host ? (
          <span className="text-supports">
            Connected to <span className="num">{host}</span>, database <span className="num">{target?.database}</span>
          </span>
        ) : (
          <span className="text-muted">Not set: results stay on this Mac only</span>
        )}
      </p>
      <form onSubmit={save} className="mt-3 grid gap-4 sm:grid-cols-2">
        <label className={`${label} sm:col-span-2`}>
          Service URL
          <input
            className={field}
            required
            type="url"
            spellCheck={false}
            placeholder="https://xxxx.eu-central-1.aws.clickhouse.cloud:8443"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
        </label>
        <label className={label}>
          User
          <input className={field} spellCheck={false} value={user} onChange={(e) => setUser(e.target.value)} />
        </label>
        <label className={label}>
          Password
          <input
            className={field}
            required
            type="password"
            autoComplete="off"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        <label className={`${label} sm:col-span-2`}>
          Database prefix (optional)
          <input
            className={field}
            spellCheck={false}
            placeholder="audit_clue_dev"
            value={prefix}
            onChange={(e) => setPrefix(e.target.value)}
          />
        </label>
        <div className="flex gap-3">
          <Btn type="submit" kind="primary" size="sm" disabled={busy || !url.trim() || !password}>
            {busy ? "Saving…" : host ? "Replace" : "Save"}
          </Btn>
          {host && (
            <Btn kind="ghost" size="sm" disabled={busy} onClick={() => void run(forget)}>
              Remove
            </Btn>
          )}
        </div>
      </form>
      <Problem error={error} />
    </Section>
  );
}

const OLLAMA = "http://127.0.0.1:11434/v1";

/** Gemini (cloud, your key) or an open-weights model on this Mac behind an OpenAI-compatible URL. */
function ModelSection({ status }: { status: DesktopStatus }) {
  const llm = status.llm;
  const [provider, setProvider] = useState(llm.provider);
  const [baseUrl, setBaseUrl] = useState(llm.base_url ?? OLLAMA);
  const [model, setModel] = useState(llm.provider === "openai-compatible" ? llm.model : "");
  const [key, setKey] = useState("");
  const { busy, error, run } = useAction();
  const open = provider === "openai-compatible";
  function save(e: FormEvent) {
    e.preventDefault();
    void run(async () => {
      if (open && key.trim()) await shell("set_secret", { name: "llm_api_key", value: key.trim() });
      await shell("save_llm", { provider, baseUrl: open ? baseUrl.trim() : null, model: open ? model.trim() : null });
    });
  }
  return (
    <Section
      title="AI model"
      note="Explains cases and drafts text; it never decides. Gemini needs your key below. An open model runs on your own machine (Ollama, LM Studio, llama.cpp), so case data never leaves it."
    >
      <p className="text-[14px]">
        {llm.enabled ? (
          <span className="text-supports">
            In use: {llm.provider === "gemini" ? "Gemini" : "open model"} · <span className="num">{llm.model}</span>
          </span>
        ) : (
          <span className="text-muted">No model set up: plain, non-AI texts</span>
        )}
      </p>
      <form onSubmit={save} className="mt-4 grid gap-4">
        <div className="flex flex-wrap gap-5 text-[14px]">
          <label className="flex items-center gap-2">
            <input type="radio" checked={!open} onChange={() => setProvider("gemini")} />
            Gemini (your key)
          </label>
          <label className="flex items-center gap-2">
            <input type="radio" checked={open} onChange={() => setProvider("openai-compatible")} />
            Open model (OpenAI-compatible URL)
          </label>
        </div>
        {open && (
          <div className="grid gap-4 sm:grid-cols-2">
            <label className={label}>
              Endpoint
              <input
                className={field}
                required
                spellCheck={false}
                placeholder={OLLAMA}
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
              />
            </label>
            <label className={label}>
              Model
              <input
                className={field}
                required
                spellCheck={false}
                placeholder="qwen3:8b"
                value={model}
                onChange={(e) => setModel(e.target.value)}
              />
            </label>
            <label className={`${label} sm:col-span-2`}>
              API key{" "}
              {llm.key ? "(saved in the Keychain; paste to replace)" : "(optional, most local servers need none)"}
              <input
                className={field}
                type="password"
                autoComplete="off"
                spellCheck={false}
                value={key}
                onChange={(e) => setKey(e.target.value)}
              />
            </label>
            <p className="text-[12px] text-muted sm:col-span-2">
              Ollama: <span className="num">ollama pull qwen3:8b</span>, then endpoint {OLLAMA}. The model needs tool
              calling for Ask.
            </p>
          </div>
        )}
        <div>
          <Btn type="submit" kind="primary" size="sm" disabled={busy || (open && (!baseUrl.trim() || !model.trim()))}>
            {busy ? "Saving…" : "Save"}
          </Btn>
        </div>
      </form>
      <Problem error={error} />
    </Section>
  );
}

function Requests({ status }: { status: DesktopStatus }) {
  const [dryRun, setDryRun] = useState(status.dry_run);
  const [budget, setBudget] = useState(String(status.budget));
  const { busy, error, run } = useAction();
  const dirty = dryRun !== status.dry_run || budget !== String(status.budget);
  function save(e: FormEvent) {
    e.preventDefault();
    void run(() =>
      shell("save_settings", { dataset: status.dataset, dryRun, budget: Math.max(0, Math.floor(Number(budget) || 0)) }),
    );
  }
  return (
    <Section
      title="Document requests"
      note="The same rules as the server: every request is cached, never repeated, logged with its reason and counted against the budget. A dry run logs the request and sends nothing."
    >
      <form onSubmit={save} className="grid gap-4">
        <label className="flex items-center gap-3 text-[14px]">
          <input type="checkbox" checked={dryRun} onChange={(e) => setDryRun(e.target.checked)} />
          Dry run: log requests, send nothing
        </label>
        <label className={`${label} max-w-[16rem]`}>
          Budget for {status.dataset} (units)
          <input
            className={field}
            type="number"
            min={0}
            step={1}
            value={budget}
            onChange={(e) => setBudget(e.target.value)}
          />
        </label>
        <p className="text-[12px] text-muted">
          Practice and Final requests also need the challenge token; local datasets read their own pbc/ folder.
        </p>
        <div>
          <Btn type="submit" kind="primary" size="sm" disabled={busy || !dirty}>
            {busy ? "Saving…" : "Save"}
          </Btn>
        </div>
      </form>
      <Problem error={error} />
    </Section>
  );
}

function Data({ status }: { status: DesktopStatus }) {
  const [dataset, setDataset] = useState(status.dataset);
  const { busy, error, run } = useAction();
  const [folderError, setFolderError] = useState<string | null>(null);
  const options = status.datasets.includes(status.dataset) ? status.datasets : [status.dataset, ...status.datasets];
  return (
    <Section
      title="Data"
      note="Datasets are folders in your data folder: a company of your own as local-<name>, or the Practice and Final downloads."
    >
      <p className="num break-all text-[13px] text-muted">{status.home}/data</p>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label className={`${label} min-w-[14rem]`}>
          Open dataset
          <select className={field} value={dataset} onChange={(e) => setDataset(e.target.value)}>
            {options.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </label>
        <Btn
          kind="primary"
          size="sm"
          disabled={busy || dataset === status.dataset}
          onClick={() => void run(() => shell("save_settings", { dataset, dryRun: status.dry_run, budget: null }))}
        >
          {busy ? "Opening…" : "Open"}
        </Btn>
        <Btn
          size="sm"
          onClick={() => void shell("open_data_folder").catch((err: Error) => setFolderError(err.message))}
        >
          Show in Finder
        </Btn>
      </div>
      <div className="mt-5 border-t border-line pt-4 text-[13px] leading-relaxed text-ink-2">
        <p className="font-medium">Add a company</p>
        <pre className="num mt-2 overflow-x-auto rounded-lg bg-bg p-3 text-[12px]">
          {`data/local-acme/raw/ledger.csv(.gz)   same columns as the Practice ledger
data/local-acme/raw/records.zip       or an unpacked records/ folder
data/local-acme/pbc/<entry>/*         documents behind an entry`}
        </pre>
        <p className="mt-2 text-muted">
          Practice or Final: put the downloaded ledger.csv.gz and records.zip into data/practice/raw/ or
          data/final/raw/. New folders show up here after reopening this page.
        </p>
      </div>
      <Problem error={error ?? folderError} />
    </Section>
  );
}
