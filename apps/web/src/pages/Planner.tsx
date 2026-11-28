import { type FormEvent, useState } from "react";
import { ConfigResponse, PbcLogEntry, PlannerNext } from "@audit-clue/contracts";
import { api, useApi } from "../api.ts";
import { Async } from "../Layout.tsx";

const Next = PlannerNext.nullable();

export function Planner() {
  const config = useApi("/api/config", ConfigResponse);
  const next = useApi("/api/planner/next", Next);
  const [txIds, setTxIds] = useState("");
  const [reason, setReason] = useState("");
  const [leadId, setLeadId] = useState<string | null>(null);
  const [result, setResult] = useState<PbcLogEntry | string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const ids = txIds.split(/[\s,]+/).filter(Boolean);
    try {
      setResult(
        await api("/api/pbc", PbcLogEntry, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tx_ids: ids, reason, lead_id: leadId }),
        }),
      );
    } catch (err) {
      setResult((err as Error).message);
    }
    config.reload();
    next.reload();
  }

  return (
    <section>
      <h1>Request planner</h1>
      <Async state={config}>
        {(c) => (
          <p>
            Budget: {c.budget.used} used of {c.budget.limit}, {c.budget.remaining} left
            {c.dry_run && " · dry run: nothing is sent"}
          </p>
        )}
      </Async>
      <Async state={next}>
        {(n) =>
          n ? (
            <p>
              Suggested for lead {n.lead_id}: {n.tx_ids.join(", ")} because “{n.reason}”, expected value{" "}
              {n.expected_value}, {n.units} unit(s).{" "}
              <button
                type="button"
                onClick={() => {
                  setTxIds(n.tx_ids.join(", "));
                  setReason(n.reason);
                  setLeadId(n.lead_id);
                }}
              >
                Use suggestion
              </button>
            </p>
          ) : (
            <p className="muted">No candidate transactions from open or suspect leads.</p>
          )
        }
      </Async>
      <form className="row" onSubmit={submit}>
        <input type="text" placeholder="GJ-2025-0000001, …" value={txIds} onChange={(e) => setTxIds(e.target.value)} />
        <input
          type="text"
          placeholder="next request because …"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
        <button type="submit" disabled={!txIds.trim() || reason.trim().length < 10}>
          Request
        </button>
      </form>
      {typeof result === "string" && <p className="error">{result}</p>}
      {result && typeof result === "object" && (
        <p>
          {result.mode}: {result.units_charged} unit(s), {result.document_ids.length} document(s)
          {result.error && <span className="error"> · {result.error}</span>}
        </p>
      )}
    </section>
  );
}
