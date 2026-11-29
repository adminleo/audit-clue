/**
 * The accusation on the case page, so the case explains itself from the conclusion back to the records: the verdict,
 * the proof check with each check opening the document it rests on, the documents by file name and the entries.
 * Every chip opens the original in the evidence panel. Freigeben (phone step-up) and Send accusation sit on the card
 * once the proof check says proven. A prepared draft without documents shows the request it waits for instead. The
 * proof check reads only documents already received: it spends no units.
 */
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { z } from "zod";
import { AccusationDraft, ProofVerdict, WbAround, WbProgress, WbSourceView } from "@audit-clue/contracts";
import { api } from "../api.ts";
import { ReleaseGate } from "../components/ReleaseGate.tsx";
import { useWb, useWbCtx } from "./data.tsx";
import { CaseTree } from "./trees.tsx";
import { Btn, SourceChip } from "./ui.tsx";

const Drafts = z.array(AccusationDraft);
type Verdict = z.infer<typeof ProofVerdict>;

export const VERDICT: Record<Verdict["verdict"], { word: string; tone: string }> = {
  proven: { word: "Proven", tone: "bg-checked-soft text-checked" },
  strong: { word: "Strong, not proven", tone: "bg-open-soft text-open" },
  insufficient: { word: "Not enough yet", tone: "bg-fraud-soft text-fraud" },
};

/** The four things a proof needs, in the words a reviewer would use. */
const CHECK: Record<string, string> = {
  citations: "The entries and documents exist",
  quotes_verbatim: "The quotes are in the documents",
  names_person: "A document names the person",
  benefit: "They gained something",
  concealment: "They concealed it",
  independent_documents: "From independent documents",
};

/** File names for document ids (the panel title of each `doc:` source), read once per set. */
export function useDocNames(ids: string[]) {
  const [names, setNames] = useState<Record<string, string>>({});
  const key = ids.join("|");
  useEffect(() => {
    let live = true;
    void Promise.all(
      ids.map((id) =>
        api(`/api/wb/source?id=${encodeURIComponent(`doc:${id}`)}`, WbSourceView)
          .then((v) => [id, v.original?.name ?? v.scope.split(" · ")[0] ?? id] as const)
          .catch(() => [id, id] as const),
      ),
    ).then((pairs) => live && setNames(Object.fromEntries(pairs)));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return names;
}

const firstSentences = (text: string, n = 2) => {
  const parts = text.split(/(?<=\.)\s+/);
  return parts.slice(0, n).join(" ") + (parts.length > n ? " …" : "");
};

function OneAccusation({ draft, last }: { draft: AccusationDraft; last: Verdict["verdict"] | null }) {
  const { refresh } = useWbCtx();
  const [proof, setProof] = useState<Verdict | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [full, setFull] = useState(false);
  const names = useDocNames(draft.document_ids);
  const verdict = proof?.verdict ?? last;
  const docChip = (id: string) => (
    <SourceChip key={id} source={{ source_id: `doc:${id}`, label: names[id] ?? "document" }} />
  );

  async function check() {
    setBusy(true);
    setError(null);
    try {
      const v = await api(`/api/drafts/${encodeURIComponent(draft.draft_id)}/proof`, ProofVerdict, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: draft.name,
          employee_id: draft.employee_id,
          transaction_ids: draft.transaction_ids,
          document_ids: draft.document_ids,
          reasoning: draft.reasoning,
        }),
      });
      setProof(v);
      refresh();
    } catch (err) {
      setError((err as Error).message);
    }
    setBusy(false);
  }

  const waiting = draft.document_ids.length === 0;
  // The verdict on record is shown at once; the checks behind it are read when the page opens (received files only).
  // A prepared draft without documents has nothing to check yet.
  useEffect(() => {
    if (!waiting) void check();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft.draft_id]);

  return (
    <article className="rounded-xl border border-line bg-panel p-5">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-[17px] font-semibold">Accusation</h2>
        <span
          className={`rounded-full px-2.5 py-0.5 text-[12px] font-medium ${verdict ? VERDICT[verdict].tone : "bg-bg text-muted"}`}
        >
          {waiting
            ? "Needs documents"
            : busy && !proof
              ? "Checking the proof…"
              : verdict
                ? VERDICT[verdict].word
                : "Proof not checked"}
        </span>
        {draft.status === "sent" && (
          <span className="rounded-full bg-checked-soft px-2.5 py-0.5 text-[12px] font-medium text-checked">
            Sent{draft.response?.accusation_id ? ` · ${draft.response.accusation_id}` : ""}
          </span>
        )}
      </div>

      {waiting && draft.needs.length > 0 && (
        <p className="mt-3 text-[14px] text-ink-2">
          Waiting for the planned request:{" "}
          {draft.needs.map((n) => (
            <span key={n.tx_id} className="num font-medium">
              {n.tx_id}
            </span>
          ))}
          . Request it on its step of the case trail; once its documents are cited, the proof check runs here.
        </p>
      )}

      <p className="mt-3 text-[14px] leading-relaxed text-ink-2">
        {full ? draft.reasoning : firstSentences(draft.reasoning)}{" "}
        {!full && draft.reasoning.length > firstSentences(draft.reasoning).length && (
          <button onClick={() => setFull(true)} className="text-[13px] font-medium text-accent hover:underline">
            Read all
          </button>
        )}
      </p>

      {error && <p className="mt-3 text-[13px] text-fraud">{error}</p>}
      {proof && <CaseTree personId={draft.person_id} proof={proof} docNames={names} />}
      {proof && (
        <details className="mt-3 text-[14px]">
          <summary className="cursor-pointer text-[13px] font-medium text-muted hover:text-ink">
            The checks in words
          </summary>
          <ul className="mt-4 divide-y divide-line border-y border-line" aria-label="Why it is proven">
            {proof.checks
              .filter((c) => CHECK[c.id] && c.id !== "quotes_verbatim")
              .map((c) => (
                <li key={c.id} className="grid grid-cols-[18px_minmax(0,1fr)] gap-x-2 py-2.5 text-[14px]">
                  <span aria-hidden className={c.ok ? "text-checked" : "text-fraud"}>
                    {c.ok ? "✓" : "✗"}
                  </span>
                  <div className="min-w-0">
                    <p className="font-medium">{CHECK[c.id]}</p>
                    <p className="mt-0.5 text-[13px] text-ink-2">{c.detail}</p>
                    {c.document_ids.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap gap-1.5">{c.document_ids.map(docChip)}</div>
                    )}
                  </div>
                </li>
              ))}
          </ul>
        </details>
      )}
      {proof && proof.missing.length > 0 && (
        <p className="mt-3 text-[13px] text-ink-2">
          <span className="font-medium">Still missing:</span> {proof.missing.join("; ")}
        </p>
      )}
      {!proof && !busy && (
        <div className="mt-3">
          <Btn size="sm" onClick={() => void check()}>
            Check the proof
          </Btn>
        </div>
      )}

      <p className="mt-4 text-[12px] font-semibold uppercase tracking-[0.08em] text-muted">
        Documents · {draft.document_ids.length}
      </p>
      <div className="mt-1.5 flex flex-wrap gap-1.5">{draft.document_ids.map(docChip)}</div>
      <p className="mt-3 text-[12px] font-semibold uppercase tracking-[0.08em] text-muted">
        Ledger entries · {draft.transaction_ids.length}
      </p>
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {draft.transaction_ids.map((t) => (
          <SourceChip key={t} source={{ source_id: `tx:${t}`, label: t }} />
        ))}
      </div>
      {verdict === "proven" && draft.status !== "sent" && <ReleaseGate draft={draft} verdict={verdict} />}
    </article>
  );
}

/** The accusations drafted for one person; nothing when there are none. */
export function CaseAccusation({ personId }: { personId: string }) {
  const drafts = useWb("/api/drafts", Drafts);
  const progress = useWb("/api/wb/progress", WbProgress);
  const mine = useMemo(() => (drafts.data ?? []).filter((d) => d.person_id === personId), [drafts.data, personId]);
  if (!mine.length) return null;
  return (
    <section className="space-y-4" aria-label="Accusation">
      {mine.map((d) => (
        <OneAccusation
          key={d.draft_id}
          draft={d}
          last={progress.data?.proof.find((p) => p.draft_id === d.draft_id)?.verdict ?? null}
        />
      ))}
    </section>
  );
}

/**
 * Per person, the state of their accusation for the Analyst rows: the last proof verdict, "drafted" when the proof
 * was never checked, nothing when there is no accusation.
 */
export function useAccusationStates(): Map<string, Verdict["verdict"] | "drafted"> {
  const drafts = useWb("/api/drafts", Drafts);
  const progress = useWb("/api/wb/progress", WbProgress);
  return useMemo(() => {
    const out = new Map<string, Verdict["verdict"] | "drafted">();
    const rank = { proven: 3, strong: 2, insufficient: 1, drafted: 0 } as const;
    for (const d of drafts.data ?? []) {
      const v = progress.data?.proof.find((p) => p.draft_id === d.draft_id)?.verdict ?? "drafted";
      const had = out.get(d.person_id);
      if (!had || rank[v] > rank[had]) out.set(d.person_id, v);
    }
    return out;
  }, [drafts.data, progress.data]);
}

/** For the Analyst page: every accusation, linking to its case, so the conclusion is one click from the start. */
export function AccusationsLine() {
  const drafts = useWb("/api/drafts", Drafts);
  const progress = useWb("/api/wb/progress", WbProgress);
  const list = drafts.data ?? [];
  if (!list.length) return null;
  return (
    <section className="mt-10" aria-label="Accusations">
      <h2 className="text-[13px] font-semibold uppercase tracking-[0.08em] text-muted">Accusations · {list.length}</h2>
      <ul className="mt-2 divide-y divide-line border-y border-line">
        {list.map((d) => {
          const v = progress.data?.proof.find((p) => p.draft_id === d.draft_id)?.verdict ?? null;
          return (
            <li key={d.draft_id}>
              <Link
                to={`/app/cases/c-${d.person_id}`}
                className="flex items-center justify-between gap-3 py-2.5 text-[14px] hover:text-accent"
              >
                <span className="font-medium">{d.name}</span>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[12px] font-medium ${v ? VERDICT[v].tone : "bg-bg text-muted"}`}
                >
                  {v ? VERDICT[v].word : "Proof not checked"}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** A neighbour's relation in words: never a suspect, and why. */
const RELATION: Record<string, string> = {
  processor: "processed, not a suspect",
  "could have acted": "could have acted, cleared",
};

/**
 * The people around a case, so nobody mistakes the clerk for the culprit: who only processed the entries, who could
 * have acted but did not (each with the reason), and the documents' own words on who requested or approved. Read
 * only; none of them is an accusation target.
 */
export function CaseAround({ personId }: { personId: string }) {
  const state = useWb(`/api/wb/people/${encodeURIComponent(personId)}/around`, WbAround);
  const around = state.data;
  const names = useDocNames([...new Set((around?.instructions ?? []).map((i) => i.document_id))]);
  if (!around || (!around.neighbours.length && !around.instructions.length)) return null;
  return (
    <section className="rounded-xl border border-line bg-panel p-5" aria-label="People around this case">
      <h2 className="text-[17px] font-semibold">Who acted, and who did not</h2>
      {around.instructions.length > 0 && (
        <ul className="mt-3 space-y-1.5 text-[14px]">
          {around.instructions.map((i) => (
            <li key={`${i.label}|${i.document_id}`} className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <span className="text-ink-2">{i.label}</span>
              <span className="font-medium">“{i.quote}”</span>
              <SourceChip source={{ source_id: `doc:${i.document_id}`, label: names[i.document_id] ?? "document" }} />
            </li>
          ))}
        </ul>
      )}
      {around.neighbours.length > 0 && (
        <ul className="mt-3 divide-y divide-line border-y border-line">
          {around.neighbours.map((n) => (
            <li key={n.person_id} className="py-2.5 text-[14px]">
              <p>
                <span className="font-medium">{n.name}</span>
                {n.title && <span className="text-ink-2"> · {n.title}</span>}
                <span className="ml-2 rounded-full bg-checked-soft px-2 py-0.5 text-[12px] font-medium text-checked">
                  {RELATION[n.relation] ?? n.relation}
                </span>
              </p>
              {n.why && <p className="mt-0.5 text-[13px] text-ink-2">{n.why}</p>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
