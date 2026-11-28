/**
 * Asking for a new red flag in plain words. It is saved for the team (state/{dataset}/proposed_flags.json) and
 * waits for a detector: a developer adds one in apps/server/src/detectors (see its README), and the next
 * detector run shows it as a red flag with its people. Nothing here runs SQL or spends requests.
 */
import { type FormEvent, useState } from "react";
import { z } from "zod";
import { api } from "../api.ts";
import { useWb, useWbCtx } from "./data.tsx";
import { when } from "./format.ts";
import { Btn } from "./ui.tsx";

const Flag = z.object({
  flag_id: z.string(),
  title: z.string(),
  description: z.string(),
  by: z.string(),
  at: z.string(),
  status: z.string(),
});
const Flags = z.array(Flag);

export function AddFlag({ onDone }: { onDone: () => void }) {
  const { refresh, showToast } = useWbCtx();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/api/wb/flags/proposed", Flag, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, description }),
      });
      refresh();
      showToast({ text: `Saved “${title}”. It runs once a detector exists for it.`, decision_id: null });
      onDone();
    } catch (err) {
      setError((err as Error).message);
    }
    setBusy(false);
  }

  const field =
    "mt-1 w-full rounded-lg border border-line-2 bg-panel px-3 py-2 text-[14px] outline-none focus:border-ink-2";
  return (
    <form onSubmit={submit} className="mt-5 max-w-[680px] rounded-xl border border-line bg-panel p-5">
      <p className="text-[15px] font-semibold">Add a red flag</p>
      <p className="mt-1 text-[13px] text-muted">
        Say in plain words who it should catch. Example: “Flag people who changed a supplier’s bank account and then
        approved a payment to it within 30 days.”
      </p>
      <label className="mt-4 block text-[13px] text-ink-2">
        Name
        <input
          className={field}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={120}
          placeholder="Bank account changed, then paid"
        />
      </label>
      <label className="mt-3 block text-[13px] text-ink-2">
        Who should it catch, and why is that suspicious?
        <textarea
          className={`${field} min-h-[92px]`}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          maxLength={1000}
        />
      </label>
      {error && <p className="mt-2 text-[13px] text-fraud">{error}</p>}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Btn
          kind="primary"
          size="sm"
          type="submit"
          disabled={busy || title.trim().length < 3 || description.trim().length < 10}
        >
          Save red flag
        </Btn>
        <Btn size="sm" kind="ghost" onClick={onDone}>
          Cancel
        </Btn>
        <span className="text-[12px] text-muted">
          It is saved for the team and runs on the next scan once a detector exists for it.
        </span>
      </div>
    </form>
  );
}

/** Red flags asked for and not yet running. */
export function ProposedFlags() {
  const state = useWb("/api/wb/flags/proposed", Flags);
  const flags = state.data ?? [];
  if (!flags.length) return null;
  return (
    <section className="mt-5 max-w-[680px]" aria-label="Red flags asked for">
      <h2 className="text-[12px] font-semibold uppercase tracking-[0.06em] text-muted">Asked for, not running yet</h2>
      <ul className="mt-2 divide-y divide-line border-y border-line">
        {flags.map((f) => (
          <li key={f.flag_id} className="py-2.5 text-[14px]">
            <p>
              <span className="font-medium">{f.title}</span>{" "}
              <span className="rounded border border-dashed border-line-2 px-1.5 py-px text-[11px] text-muted">
                {f.status}
              </span>
            </p>
            <p className="mt-0.5 text-ink-2">{f.description}</p>
            <p className="mt-0.5 text-[12px] text-muted">
              {f.by} · {when(f.at)}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}
