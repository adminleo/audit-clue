/**
 * Accuse (/app/accuse): every suspect in one list, most suspicious first (Gemini's rating, else the rule order), with
 * where their accusation stands. Draft one in a click (POST /api/wb/cases/:case_id/draft, nothing is sent); sending is
 * on the case page (#send-verdict: proven proof check, Freigeben, phone code).
 */
import { useMemo, useState } from "react";
import { Link } from "react-router";
import { z } from "zod";
import { AccusationDraft, orderedCases, WbCaseCard } from "@audit-clue/contracts";
import { api } from "../api.ts";
import { useSession } from "../session.tsx";
import { useAccusationStates } from "./CaseAccusation.tsx";
import { useWb, useWbCtx } from "./data.tsx";
import { bySuspicion, dotsOf, useSuspicion } from "./suspicion.ts";
import { Btn, ErrorLine, PageWorking } from "./ui.tsx";
import { PAGE } from "../page.ts";

const Cards = z.array(WbCaseCard);
const STATE: Record<string, { word: string; tone: string }> = {
  proven: { word: "Proven: ready to send", tone: "bg-checked-soft text-checked" },
  strong: { word: "Drafted · strong, not proven", tone: "bg-open-soft text-open" },
  insufficient: { word: "Drafted · not enough yet", tone: "bg-fraud-soft text-fraud" },
  drafted: { word: "Drafted", tone: "bg-bg text-ink-2" },
};

export function AccuseScreen() {
  const cards = useWb("/api/wb/cases", Cards);
  const suspicion = useSuspicion(!!cards.data);
  const accused = useAccusationStates();
  const { refresh, showToast } = useWbCtx();
  const { viewRole } = useSession();
  const canDraft = viewRole === "admin" || viewRole === "auditor";
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const rows = useMemo(() => {
    const suspects = orderedCases(cards.data ?? []).filter(
      (c) => c.state !== "cleared" && !(c.state === "concluded" && c.conclusion !== "fraud"),
    );
    const scores = new Map((suspicion?.scores ?? []).map((s) => [s.person_id, s] as const));
    return bySuspicion(
      suspects.map((c) => ({ personId: c.person_id, c, s: scores.get(c.person_id) })),
      new Map([...scores].map(([id, s]) => [id, s.score])),
    );
  }, [cards.data, suspicion]);

  async function draft(caseId: string, name: string) {
    setBusy(caseId);
    setError(null);
    try {
      await api(`/api/wb/cases/${encodeURIComponent(caseId)}/draft`, AccusationDraft, { method: "POST" });
      showToast({ text: `Accusation of ${name} drafted. Nothing was sent.`, decision_id: null });
      refresh();
    } catch (err) {
      setError(`${name}: ${(err as Error).message}`);
    }
    setBusy(null);
  }

  return (
    <div className={`${PAGE} pb-20`}>
      <h1 className="text-[26px] font-semibold tracking-[-0.02em]">Accuse</h1>
      <p className="mt-1 max-w-[70ch] text-[14px] text-muted">
        Every suspect, most suspicious first. Draft an accusation here; send it from the case page once its proof check
        says proven (Freigeben and your phone code). Drafting sends nothing.
      </p>
      {cards.error && <ErrorLine error={cards.error} />}
      {error && <p className="mt-3 text-[13px] text-fraud">{error}</p>}
      {!cards.data && !cards.error && <PageWorking>Loading the suspects…</PageWorking>}
      {cards.data && (
        <ul className="mt-6 overflow-hidden rounded-2xl border border-line bg-panel">
          {rows.map(({ c, s }) => {
            const state = accused.get(c.person_id);
            return (
              <li
                key={c.case_id}
                className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line px-4 py-3 last:border-b-0 md:px-5"
              >
                <span className="w-16 shrink-0 tabular-nums text-[13px] text-ink-2" title={s?.reason}>
                  {s ? (
                    <>
                      <span className="font-medium text-ink">{s.score}</span>
                      <span className="text-faint">/100 {"●".repeat(dotsOf(s.score))}</span>
                    </>
                  ) : (
                    <span className="text-faint">—</span>
                  )}
                </span>
                <Link
                  to={`/app/cases/${c.case_id}`}
                  className="min-w-0 flex-1 truncate text-[15px] font-medium text-ink hover:underline"
                >
                  {c.name}
                  <span className="ml-2 text-[13px] font-normal text-muted">{c.reason}</span>
                </Link>
                {state ? (
                  <>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[12px] font-medium ${STATE[state]?.tone ?? STATE.drafted!.tone}`}
                    >
                      {STATE[state]?.word ?? "Drafted"}
                    </span>
                    <Link
                      to={`/app/cases/${c.case_id}#send-verdict`}
                      className="text-[13px] font-medium text-accent hover:underline"
                    >
                      Send in the verdict →
                    </Link>
                  </>
                ) : canDraft ? (
                  <Btn size="sm" onClick={() => void draft(c.case_id, c.name)} disabled={busy !== null}>
                    {busy === c.case_id ? "Drafting…" : "Draft accusation"}
                  </Btn>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
