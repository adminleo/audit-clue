import { type FormEvent, useState } from "react";
import { Link } from "react-router";
import { z } from "zod";
import { ConfigResponse, PbcLogEntry, PLANNER_BATCH_LIMIT, PlannerNext, TxId } from "@audit-clue/contracts";
import { api, useApi } from "../api.ts";
import { useLlmEnabled, useLlmNextStep } from "../components/llm.ts";
import { Async } from "../Layout.tsx";
import { useWbCtx } from "../wb/data.tsx";

const Next = PlannerNext.nullable();
const Received = z.array(z.string());

export function Planner() {
  const { refresh } = useWbCtx();
  const llmEnabled = useLlmEnabled();
  const [llmTick, setLlmTick] = useState(0);
  const llmNext = useLlmNextStep(llmEnabled, llmTick);
  const config = useApi("/api/config", ConfigResponse);
  const next = useApi("/api/planner/next", Next);
  const received = useApi("/api/planner/received", Received);
  const [txIds, setTxIds] = useState("");
  const [reason, setReason] = useState("");
  const [leadId, setLeadId] = useState<string | null>(null);
  const [result, setResult] = useState<PbcLogEntry | string | null>(null);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState("");
  const ids = [
    ...new Set(
      txIds
        .trim()
        .split(/[\s,]+/)
        .filter(Boolean),
    ),
  ];
  const cached = new Set(received.data);
  const missing = ids.filter((id) => !cached.has(id));
  const invalid = ids.filter((id) => !TxId.safeParse(id).success);
  const ready =
    !!config.data &&
    !!received.data &&
    missing.length > 0 &&
    missing.length <= PLANNER_BATCH_LIMIT &&
    invalid.length === 0 &&
    reason.trim().length >= 10;
  const charged = config.data?.dry_run ? 0 : missing.length;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setResult(null);
    try {
      setResult(
        await api("/api/pbc", PbcLogEntry, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tx_ids: missing, reason: reason.trim(), lead_id: leadId }),
        }),
      );
      config.reload();
      next.reload();
      received.reload();
      setLlmTick((t) => t + 1);
      refresh();
    } catch (err) {
      setResult((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section>
      <h1>Request planner</h1>
      <Async state={config}>
        {(c) => (
          <p className="mt-1 text-muted">
            {c.budget.remaining} of {c.budget.limit} units remaining · {c.dry_run ? "Dry run" : "Live requests"}
          </p>
        )}
      </Async>
      <h2>Next question</h2>
      <Async state={next}>
        {(suggestion) => {
          const worded =
            suggestion && llmNext && llmNext.primary_action.tx_ids.join(",") === suggestion.tx_ids.join(",")
              ? llmNext
              : null;
          return suggestion ? (
            <div className="rounded-xl border border-line bg-panel p-4">
              {worded ? (
                <>
                  <p className="font-medium">{worded.title}</p>
                  <p className="mt-1 text-[13px] text-ink-2">{worded.why}</p>
                  <p className="mt-1 text-[11px] text-muted">
                    Worded by Gemini · entry chosen by deterministic planner
                  </p>
                </>
              ) : (
                <p className="font-medium">{suggestion.reason}</p>
              )}
              <p className="mt-1 text-[13px] text-muted">
                {suggestion.tx_ids.map((id) => (
                  <Link key={id} className="num mr-2" to={`/app/entry/${id}`}>
                    {id}
                  </Link>
                ))}{" "}
                · {suggestion.units} {suggestion.units === 1 ? "unit" : "units"} live
              </p>
              <button
                type="button"
                className="mt-3"
                onClick={() => {
                  setTxIds(suggestion.tx_ids.join(", "));
                  setReason(suggestion.reason);
                  setLeadId(suggestion.lead_id);
                  setResult(null);
                }}
              >
                Use suggestion
              </button>
            </div>
          ) : (
            <p className="text-muted">No open leads have another entry to request.</p>
          );
        }}
      </Async>
      <h2>Request supporting records</h2>
      <form onSubmit={submit} className="max-w-2xl rounded-xl border border-line bg-panel p-4">
        <fieldset disabled={busy}>
          <label className="block text-[13px] font-medium">
            Ledger entry numbers
            <input
              className="mt-1 block w-full"
              type="text"
              placeholder="GJ-YYYY-NNNNNNN"
              value={txIds}
              onChange={(e) => {
                setTxIds(e.target.value);
                setLeadId(null);
                setResult(null);
              }}
            />
          </label>
          <label className="mt-3 block text-[13px] font-medium">
            What could these records settle?
            <textarea
              className="mt-1 block w-full"
              rows={2}
              value={reason}
              minLength={10}
              onChange={(e) => {
                setReason(e.target.value);
                setResult(null);
              }}
            />
          </label>
          {invalid.length > 0 && (
            <p className="mt-1 text-[12px] text-refutes">Use the Entry number in the format GJ-YYYY-NNNNNNN.</p>
          )}
          {missing.length > PLANNER_BATCH_LIMIT && (
            <p className="mt-1 text-[12px] text-refutes">Choose up to {PLANNER_BATCH_LIMIT} new entries per request.</p>
          )}
          {ids
            .filter((id) => cached.has(id))
            .map((id) => (
              <p key={id} className="mt-1 text-muted">
                Already received · <Link to={`/app/entry/${id}`}>Reopen {id}</Link>
              </p>
            ))}
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button disabled={!ready || busy}>
              {busy ? "Requesting…" : config.data?.dry_run ? "Run dry request" : "Request records"}
            </button>
            {received.data && config.data && (
              <span className="text-[13px] text-muted">
                {charged} {charged === 1 ? "unit" : "units"}
                {config.data.dry_run && missing.length > 0 ? ` · ${missing.length} live` : ""}
              </span>
            )}
          </div>
        </fieldset>
      </form>
      {typeof result === "string" && (
        <p role="alert" className="error mt-3">
          {result}
        </p>
      )}
      {result && typeof result === "object" && (
        <div role="status" className="mt-3 rounded-lg border border-line bg-panel px-4 py-3">
          <p>
            {result.mode.replaceAll("_", " ")} · {result.units_charged} units charged · {result.document_ids.length}{" "}
            documents received
          </p>
          {result.error && <p className="error">{result.error}</p>}
          {result.document_ids.length > 0 &&
            result.tx_ids.map((id) => (
              <Link className="mr-3 text-[13px]" key={id} to={`/app/entry/${id}`}>
                Open {id} →
              </Link>
            ))}
        </div>
      )}
      <h2>Received entries</h2>
      <Async state={received}>
        {(entries) =>
          entries.length ? (
            <div className="max-w-2xl">
              <label className="block text-[13px] text-muted">
                Find a cached entry
                <input
                  type="text"
                  value={filter}
                  className="mt-1 block w-full"
                  onChange={(e) => setFilter(e.target.value)}
                />
              </label>
              <div className="mt-2 max-h-64 overflow-y-auto rounded-lg border border-line bg-panel">
                {entries
                  .filter((id) => id.toLowerCase().includes(filter.toLowerCase()))
                  .map((id) => (
                    <Link
                      key={id}
                      className="flex items-center justify-between border-b border-line px-3 py-2 last:border-0"
                      to={`/app/entry/${id}`}
                    >
                      <span className="num text-[13px]">{id}</span>
                      <span className="text-[12px] text-muted">Reopen · 0 units</span>
                    </Link>
                  ))}
                {!entries.some((id) => id.toLowerCase().includes(filter.toLowerCase())) && (
                  <p className="p-3 text-muted">No matching entries.</p>
                )}
              </div>
            </div>
          ) : (
            <p className="text-muted">No records have been received for this dataset.</p>
          )
        }
      </Async>
    </section>
  );
}
