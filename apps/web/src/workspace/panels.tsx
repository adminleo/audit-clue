/** Panels that slide over the case: entry, document, records file, release gate, graph, log, ask. URL-backed. */
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { z } from "zod";
import { AccusationDraft, Document, EvidenceItem, LedgerEntry, LogResponse } from "@audit-clue/contracts";
import { api, useApi } from "../api.ts";
import { CodeInput } from "../components/CodeInput.tsx";
import { GraphPanel } from "../components/EvidenceGraph.tsx";
import { Async } from "../Layout.tsx";
import { Chip, dangerBtn, primaryBtn, quietBtn, Stance } from "./ui.tsx";

export type PanelKind = "entry" | "doc" | "zip" | "release" | "graph" | "log";
const KINDS: PanelKind[] = ["entry", "doc", "zip", "release", "graph", "log"];

/** The open panel lives in the query string, so refresh and shared links restore it. */
export function usePanel() {
  const [params, setParams] = useSearchParams();
  const kind = KINDS.find((k) => params.has(k)) ?? null;
  const value = kind ? (params.get(kind) ?? "") : "";
  const open = useCallback(
    (k: PanelKind, v = "1") =>
      setParams((p) => {
        const next = new URLSearchParams(p);
        for (const x of KINDS) next.delete(x);
        next.set(k, v);
        return next;
      }),
    [setParams],
  );
  const close = useCallback(
    () =>
      setParams((p) => {
        const next = new URLSearchParams(p);
        for (const x of KINDS) next.delete(x);
        return next;
      }),
    [setParams],
  );
  return { kind, value, open, close };
}

function Frame({
  title,
  wide,
  onClose,
  children,
}: {
  title: ReactNode;
  wide?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div data-panel className="absolute inset-0 z-20 flex justify-end bg-ink/15" onClick={onClose}>
      <section
        onClick={(e) => e.stopPropagation()}
        className={`flex h-full flex-col bg-panel shadow-[-8px_0_24px_rgba(14,15,17,0.08)] ${wide ? "w-full" : "w-full max-w-[880px]"}`}
      >
        <header className="flex items-center justify-between gap-3 border-b border-line px-6 py-3.5">
          <h2 className="m-0 min-w-0 truncate text-[15px] font-semibold">{title}</h2>
          <button type="button" onClick={onClose} className={quietBtn}>
            Close · Esc
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
      </section>
    </div>
  );
}

const DocumentResponse = z.object({ document: Document, evidence: z.array(EvidenceItem) });
const ZipResponse = z.object({ zip_path: z.string(), evidence: z.array(EvidenceItem) });

function EvidenceRows({ evidence }: { evidence: EvidenceItem[] }) {
  if (!evidence.length) return <p className="text-[14px] text-muted">Nothing read from this record yet.</p>;
  return (
    <div>
      {evidence.map((e) => (
        <div key={e.evidence_id} className="flex gap-3 border-t border-line py-3 first:border-t-0">
          <Stance stance={e.stance} />
          <div className="min-w-0 text-[14px]">
            <p className="m-0 text-[12px] text-muted">{e.field}</p>
            <p className="m-0 mt-0.5">
              {e.extracted_value ?? "—"}
              {e.compared_to && (
                <span className="text-muted">
                  {" "}
                  vs {e.compared_to.value} ({e.compared_to.source})
                </span>
              )}
            </p>
            <q className="mt-1 block text-ink-2">{e.quote}</q>
            <p className="m-0 mt-1 text-[12px] text-muted">
              {e.stance} · {e.extractor === "llm" ? `extracted by Gemini ${e.confidence.toFixed(2)}` : e.extractor}
              {e.page != null && ` · page ${e.page}`}
            </p>
          </div>
        </div>
      ))}
    </div>
  );
}

function DocBody({ id, open }: { id: string; open: (k: PanelKind, v: string) => void }) {
  const state = useApi(`/api/documents/${encodeURIComponent(id)}`, DocumentResponse);
  return (
    <Async state={state}>
      {({ document, evidence }) => (
        <div className="grid gap-6 p-6 lg:grid-cols-[1fr_320px]">
          <iframe
            title={document.filename}
            src={`/api/documents/${encodeURIComponent(document.document_id)}/raw`}
            className="h-[70vh] w-full rounded border border-line-2 bg-panel"
          />
          <div>
            <p className="m-0 text-[12px] text-muted">
              Delivered for{" "}
              {document.tx_ids.map((t) => (
                <Chip key={t} onClick={() => open("entry", t)}>
                  {t}
                </Chip>
              ))}
            </p>
            <div className="mt-4">
              <EvidenceRows evidence={evidence} />
            </div>
          </div>
        </div>
      )}
    </Async>
  );
}

function ZipBody({ path }: { path: string }) {
  const state = useApi(`/api/zip/${path}`, ZipResponse);
  return (
    <Async state={state}>
      {({ evidence }) => (
        <div className="grid gap-6 p-6 lg:grid-cols-[1fr_320px]">
          <iframe
            title={path}
            src={`/api/zip/${path}?raw=1`}
            className="h-[70vh] w-full rounded border border-line-2 bg-panel"
          />
          <EvidenceRows evidence={evidence} />
        </div>
      )}
    </Async>
  );
}

function EntryBody({ tx, open }: { tx: string; open: (k: PanelKind, v: string) => void }) {
  const state = useApi(`/api/entries/${encodeURIComponent(tx)}`, LedgerEntry);
  return (
    <Async state={state}>
      {(e) => (
        <div className="p-6 text-[14px]">
          <p className="num m-0 text-[20px]">{e.tx_id}</p>
          <p className="m-0 mt-1 text-ink-2">
            {e.source} · {e.posting_date} · {e.document_number}
          </p>
          <p className="m-0 mt-1">{e.memo}</p>
          <table className="mt-5 w-full border-collapse">
            <thead>
              <tr className="text-left text-[12px] text-muted">
                <th className="py-1.5 font-medium">Line</th>
                <th className="px-2 py-1.5 font-medium">Account</th>
                <th className="py-1.5 text-right font-medium">Debit</th>
                <th className="py-1.5 text-right font-medium">Credit</th>
              </tr>
            </thead>
            <tbody>
              {e.lines.map((l) => (
                <tr key={l.line} className="border-t border-line">
                  <td className="py-2">{l.line}</td>
                  <td className="px-2 py-2">{l.account}</td>
                  <td className="num py-2 text-right">{l.debit}</td>
                  <td className="num py-2 text-right">{l.credit}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="m-0 mt-5">
            {e.persons.map((p) => (
              <span key={`${p.person_id}-${p.relation}`} className="mr-4 inline-block">
                <span className="text-muted">{p.relation.replace("_", " ")}</span>{" "}
                <span className="num">{p.person_id}</span>
              </span>
            ))}
          </p>
          <p className="m-0 mt-3">
            <span className="text-muted">Documents: </span>
            {e.document_ids.length
              ? e.document_ids.map((d) => (
                  <Chip key={d} onClick={() => open("doc", d)}>
                    {d}
                  </Chip>
                ))
              : "not requested yet"}
          </p>
        </div>
      )}
    </Async>
  );
}

function LogBody() {
  const state = useApi("/api/log", LogResponse);
  return (
    <Async state={state}>
      {(log) => (
        <div className="p-6">
          <p className="m-0 text-[14px] text-ink-2">
            <span className="num">
              {log.pbc.filter((e) => e.mode === "live").reduce((n, e) => n + e.units_charged, 0)}
            </span>{" "}
            paid requests · <span className="num">{log.pbc.length}</span> tries in total ·{" "}
            <span className="num">{log.accusations.length}</span> accusations ·{" "}
            <span className="num">{log.llm.length}</span> Gemini calls
          </p>
          {log.pbc.length === 0 ? (
            <p className="mt-4 text-[14px] text-muted">No requests yet.</p>
          ) : (
            <table className="mt-4 w-full border-collapse text-[14px]">
              <thead>
                <tr className="text-left text-[12px] text-muted">
                  <th className="py-1.5 font-medium">Time</th>
                  <th className="px-2 py-1.5 font-medium">Entries</th>
                  <th className="px-2 py-1.5 font-medium">Reason</th>
                  <th className="px-2 py-1.5 font-medium">Mode</th>
                  <th className="py-1.5 text-right font-medium">Counted</th>
                </tr>
              </thead>
              <tbody>
                {log.pbc.toReversed().map((e) => (
                  <tr key={`${e.ts}-${e.idempotency_key}`} className="border-t border-line align-top">
                    <td className="num py-2 text-[12px]">{e.ts.slice(11, 16)}</td>
                    <td className="num px-2 py-2 text-[12px]">{e.tx_ids.join(", ")}</td>
                    <td className="px-2 py-2 text-ink-2">{e.reason}</td>
                    <td className="px-2 py-2 text-muted">{MODE[e.mode] ?? e.mode}</td>
                    <td className="num py-2 text-right">{e.units_charged}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </Async>
  );
}

const Drafts = z.array(AccusationDraft);
const MODE: Record<string, string> = {
  live: "sent",
  dry_run: "practice, not sent",
  cache_hit: "already had it",
  blocked_budget: "blocked: over budget",
  blocked_repeat: "blocked: asked before",
  error: "failed",
};
const post = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

/** The release gate: evidence first, then Freigeben (Final) + 2FA code, then a separate send. */
function ReleaseBody({
  draftId,
  final,
  open,
}: {
  draftId: string;
  final: boolean;
  open: (k: PanelKind, v: string) => void;
}) {
  const state = useApi("/api/drafts", Drafts);
  const [phrase, setPhrase] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"approve" | "code" | "send" | "sent">("approve");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function call(path: string, body: unknown, next: typeof step) {
    setBusy(true);
    setError(null);
    try {
      await api(path, AccusationDraft, post(body));
      setStep(next);
      state.reload();
    } catch (err) {
      setError((err as Error).message);
    }
    setBusy(false);
  }

  return (
    <Async state={state}>
      {(drafts) => {
        const d = drafts.find((x) => x.draft_id === draftId);
        if (!d) return <p className="p-6 text-muted">No draft {draftId}.</p>;
        const sent = step === "sent" || d.status === "sent";
        return (
          <div className="flex flex-col gap-5 p-6 text-[15px]">
            <div>
              <p className="m-0 text-[13px] text-muted">
                Draft <span className="num">{d.draft_id}</span> · to {final ? "FINAL" : "practice"} · {d.status}
              </p>
              <p className="m-0 mt-1 text-[20px] font-semibold">
                {d.name} · <span className="num text-[16px] font-normal">{d.employee_id}</span>
              </p>
            </div>
            <p className="m-0 whitespace-pre-wrap leading-relaxed">{d.reasoning}</p>
            <p className="m-0 text-[13px]">
              <span className="text-muted">Ledger entries </span>
              {d.transaction_ids.map((t) => (
                <Chip key={t} onClick={() => open("entry", t)}>
                  {t}
                </Chip>
              ))}
              <span className="ml-3 text-muted">Documents </span>
              {d.document_ids.map((x) => (
                <Chip key={x} onClick={() => open("doc", x)}>
                  {x}
                </Chip>
              ))}
              {d.zip_paths.map((z) => (
                <Chip key={z} onClick={() => open("zip", z)}>
                  {z}
                </Chip>
              ))}
            </p>
            {d.neighbours_cleared.length > 0 && (
              <p className="m-0 text-[14px] text-ink-2">
                <span className="font-medium text-ink">Cleared: </span>
                {d.neighbours_cleared.map((n) => `${n.person_id}: ${n.reason}`).join(" · ")}
              </p>
            )}
            <p className="m-0 text-[13px] text-muted">Reasoning {d.reasoning.length} / 4000</p>

            <div className="border-t border-line pt-5">
              {error && <p className="m-0 mb-3 text-[14px] text-refutes">{error}</p>}
              {sent ? (
                <p className="m-0 font-medium text-supports">
                  Sent{d.response ? ` · ${d.response.accusation_id}` : ""}
                </p>
              ) : step === "approve" ? (
                <div className="flex flex-wrap items-end gap-3">
                  {final && (
                    <label className="flex flex-col gap-1.5 text-[13px] text-ink-2">
                      Type Freigeben to approve this draft
                      <input
                        value={phrase}
                        onChange={(e) => setPhrase(e.target.value)}
                        placeholder="Freigeben"
                        className="min-h-11 w-60 rounded-lg border border-line-2 px-3 text-[15px] outline-none focus:border-ink"
                      />
                    </label>
                  )}
                  <button
                    type="button"
                    disabled={busy || (final && phrase !== "Freigeben")}
                    onClick={() =>
                      void call(
                        `/api/drafts/${d.draft_id}/approve`,
                        { phrase: final ? phrase : "", approved_by: "" },
                        "code",
                      )
                    }
                    className={final ? dangerBtn : primaryBtn}
                  >
                    Approve · send SMS code
                  </button>
                </div>
              ) : step === "code" ? (
                <div className="flex flex-wrap items-end gap-4">
                  <div>
                    <p className="m-0 mb-1.5 text-[13px] text-ink-2">Code for this draft only, valid 10 minutes</p>
                    <CodeInput value={code} onChange={setCode} />
                  </div>
                  <button
                    type="button"
                    disabled={busy || code.length !== 6}
                    onClick={() => void call(`/api/drafts/${d.draft_id}/verify`, { code }, "send")}
                    className={primaryBtn}
                  >
                    Verify
                  </button>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-3">
                  <p className="m-0 text-[14px]">
                    Approved with 2FA. Last check: {d.transaction_ids.length} entries, {d.document_ids.length}{" "}
                    documents.
                  </p>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void call(`/api/drafts/${d.draft_id}/send`, { confirm: true }, "sent")}
                    className={final ? dangerBtn : primaryBtn}
                  >
                    Send to {final ? "FINAL" : "practice"}
                  </button>
                </div>
              )}
            </div>
          </div>
        );
      }}
    </Async>
  );
}

export function PanelHost({ personId, final }: { personId: string | null; final: boolean }) {
  const { kind, value, open, close } = usePanel();
  if (!kind) return null;
  const titles: Record<PanelKind, string> = {
    entry: `Entry · ${value}`,
    doc: `Document · ${value}`,
    zip: `Records · ${value}`,
    release: "Review and send",
    graph: "Graph",
    log: "Log · every request and why",
  };
  return (
    <Frame title={titles[kind]} wide={kind === "graph"} onClose={close}>
      {kind === "entry" && <EntryBody key={value} tx={value} open={open} />}
      {kind === "doc" && <DocBody key={value} id={value} open={open} />}
      {kind === "zip" && <ZipBody key={value} path={value} />}
      {kind === "release" && <ReleaseBody key={value} draftId={value} final={final} open={open} />}
      {kind === "log" && <LogBody />}
      {kind === "graph" &&
        (personId ? (
          <div className="p-6">
            <GraphPanel key={personId} personId={personId} />
          </div>
        ) : (
          <p className="p-6 text-muted">Pick a person first.</p>
        ))}
    </Frame>
  );
}
