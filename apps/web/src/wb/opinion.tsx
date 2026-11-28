/**
 * Second opinion on a case. First the job baseline (code): how many people with the same job title trip each red
 * flag. Then, on request, Gemini argues both sides (knowing involvement, doing their job) from the case's evidence
 * packet; every point opens its source. Advisory: it never changes the case.
 */
import { useState } from "react";
import {
  jobReading,
  type JobBaseline,
  type OpinionPoint,
  type WbSecondOpinion,
  WbSecondOpinion as WbSecondOpinionSchema,
  WbSecondOpinionState,
  WbSent,
} from "@audit-clue/contracts";
import { api } from "../api.ts";
import { useWb, useWbCtx } from "./data.tsx";
import { n } from "./format.ts";
import { Btn, ConfirmDialog, ErrorLine, SourceChip, Working } from "./ui.tsx";

const VERDICT = {
  knowing: { label: "Leans knowing involvement", tone: "text-fraud bg-fraud-soft" },
  doing_their_job: { label: "Leans doing their job", tone: "text-checked bg-checked-soft" },
  undecided: { label: "Undecided", tone: "text-ink-2 bg-bg" },
} as const;

const plural = (k: number, one: string, many = `${one}s`) => `${n(k)} ${k === 1 ? one : many}`;

/** A job title as a plural noun inside a sentence: "General ledger accountant" → "general ledger accountants". */
function titles(title: string, k: number): string {
  const t = /^[A-Z][a-z]/.test(title) ? title[0]!.toLowerCase() + title.slice(1) : title;
  return k === 1 ? t : `${t}s`;
}

/** "1 of 2 general ledger accountants · too few people with this title to tell the job from the person". */
function BaselineLine({ b }: { b: JobBaseline }) {
  return (
    <li className="flex items-center gap-3 py-1.5 text-[13.5px]">
      <span className="w-[130px] shrink-0 font-medium text-ink">{b.tag}</span>
      <span className="min-w-0 flex-1 text-ink-2">
        <span className="num">
          {n(b.peers_flagged)} of {n(b.peers)}
        </span>{" "}
        {titles(b.title, b.peers)} <span className="text-muted">· {jobReading(b)}</span>
      </span>
      <SourceChip source={{ ...b.source, label: "everyone" }} />
    </li>
  );
}

function Brief({ title, points, tone }: { title: string; points: OpinionPoint[]; tone: string }) {
  return (
    <div className="rounded-lg border border-line bg-panel px-3.5 pb-3 pt-3">
      <p className={`text-[10.5px] font-semibold uppercase tracking-[0.07em] ${tone}`}>{title}</p>
      {points.length ? (
        <ol className="mt-2 space-y-2.5">
          {points.map((p, i) => (
            <li key={i} className="text-[13.5px] leading-snug text-ink">
              {p.text}
              <span className="mt-1 flex flex-wrap gap-1">
                {p.sources.map((s) => (
                  <SourceChip key={s.source_id} source={s} className="px-1.5 text-[11px]" />
                ))}
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="mt-2 text-[13px] text-muted">No point with a checked source.</p>
      )}
    </div>
  );
}

function Settle({ opinion, onSent }: { opinion: WbSecondOpinion; onSent: () => void }) {
  const { refresh, showToast } = useWbCtx();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const s = opinion.settle;
  if (!s) return null;
  async function send() {
    setBusy(true);
    try {
      const sent = await api(`/api/wb/requests/${s!.suggestion_id}/send`, WbSent, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: true }),
      });
      showToast({
        text:
          sent.mode === "dry_run"
            ? "Dry run: logged, nothing sent, no units spent."
            : `Request ${sent.mode}: ${n(sent.units)} unit(s).`,
        decision_id: null,
      });
      refresh();
      onSent();
    } catch (err) {
      showToast({ text: (err as Error).message, decision_id: null, error: true });
    }
    setBusy(false);
    setConfirm(false);
  }
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed border-line-2 px-3.5 py-2.5">
      <p className="min-w-0 flex-1 text-[13.5px] text-ink-2">
        <span className="font-medium text-ink">Settle it:</span> {s.why}
      </p>
      <Btn size="sm" onClick={() => setConfirm(true)}>
        {s.label} · {plural(s.units, "unit")}
      </Btn>
      {confirm && (
        <ConfirmDialog
          title={s.label}
          confirm={busy ? "Sending…" : "Send request"}
          busy={busy}
          onCancel={() => setConfirm(false)}
          onConfirm={() => void send()}
        >
          <p>{s.why}</p>
          <p className="mt-3 text-muted">
            Suggested by the second opinion from the case's request plan. Sending spends {plural(s.units, "unit")}{" "}
            unless the server runs dry.
          </p>
        </ConfirmDialog>
      )}
    </div>
  );
}

export function SecondOpinion({ caseId }: { caseId: string }) {
  const state = useWb(`/api/wb/cases/${caseId}/second-opinion`, WbSecondOpinionState);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string>();
  const [fresh, setFresh] = useState<WbSecondOpinion | null>(null);
  if (state.error) return null; // read-only preview or no case: the section stays out of the way
  const data = state.data;
  const opinion = fresh?.case_id === caseId ? fresh : (data?.opinion ?? null);

  async function ask() {
    setAsking(true);
    setError(undefined);
    try {
      setFresh(await api(`/api/wb/cases/${caseId}/second-opinion`, WbSecondOpinionSchema, { method: "POST" }));
    } catch (err) {
      setError((err as Error).message);
    }
    setAsking(false);
  }

  return (
    <section className="border-t border-line pt-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">
          Knowing involvement, or doing their job?
        </h3>
        <p className="text-[12px] text-faint">Second opinion · advisory, never changes the case</p>
      </div>

      {data && data.baseline.length > 0 && (
        <div className="mt-3">
          <p className="text-[12.5px] text-muted">
            Is this just the job? Everyone with the same job title, per red flag:
          </p>
          <ul className="mt-1 divide-y divide-line">
            {data.baseline.map((b) => (
              <BaselineLine key={b.test_id} b={b} />
            ))}
          </ul>
        </div>
      )}

      {asking ? (
        <div className="mt-4">
          <Working>Gemini is arguing both sides from this case's evidence…</Working>
        </div>
      ) : opinion ? (
        <div className="mt-4 flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`rounded-full px-2.5 py-0.5 text-[12.5px] font-medium ${VERDICT[opinion.verdict].tone}`}>
              {VERDICT[opinion.verdict].label}
            </span>
            <span className="text-[12.5px] text-muted">{opinion.confidence} confidence</span>
            {opinion.stale && <span className="text-[12.5px] text-open">· the evidence changed since</span>}
            <Btn size="sm" kind="secondary" className="ml-auto" onClick={() => void ask()} disabled={!data?.enabled}>
              Ask again
            </Btn>
          </div>
          <p className="text-[14px] leading-snug text-ink">{opinion.summary}</p>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <Brief title="Knowing involvement" points={opinion.knowing} tone="text-fraud" />
            <Brief title="Doing their job" points={opinion.doing_their_job} tone="text-checked" />
          </div>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-1.5 text-[13.5px] md:grid-cols-[auto_1fr]">
            <dt className="text-muted">What tips it</dt>
            <dd className="text-ink-2">{opinion.deciding}</dd>
            <dt className="text-muted">What would change it</dt>
            <dd className="text-ink-2">{opinion.would_change}</dd>
          </dl>
          <Settle opinion={opinion} onSent={() => state.reload()} />
          <p className="text-[12px] text-faint">
            {opinion.model} · read {plural(opinion.packet.entries, "entry", "entries")} and{" "}
            {plural(opinion.packet.documents, "document")} · every point above opens its source
            {opinion.guards.map((g) => (
              <span key={g} className="block">
                Code check: {g}.
              </span>
            ))}
          </p>
        </div>
      ) : (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Btn onClick={() => void ask()} disabled={!data?.enabled}>
            Ask for a second opinion
          </Btn>
          <p className="min-w-0 flex-1 text-[13px] text-muted">
            {data?.enabled
              ? "Gemini argues both sides from this case's evidence; each point links to its source, and code removes any point it cannot check."
              : "Gemini is not configured on this server (GEMINI_API_KEY)."}
          </p>
        </div>
      )}
      <ErrorLine error={error} />
    </section>
  );
}
