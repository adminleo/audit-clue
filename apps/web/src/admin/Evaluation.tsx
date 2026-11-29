/**
 * Admin → Evaluation: the current code scored against the challenge server's results for our team. The server is
 * the truth: it names the culprits we have found, counts the ones we missed, and marks every accusation right or
 * wrong. The code's own figures (free data, synthetic companies) come first and are the same on every machine; this
 * machine's Analyst page, with its received documents and auditor decisions, follows.
 */
import { useState } from "react";
import { Link } from "react-router";
import {
  type EvalCulprit,
  type EvalDetectedRow,
  type EvalFreeData,
  type EvalFreeRank,
  type EvalStatus,
  type Rehearsal,
  type SyntheticEvaluationSummary,
  Evaluation as EvaluationSchema,
  type Evaluation as EvaluationData,
} from "@audit-clue/contracts";
import { api, useApi } from "../api.ts";
import { n, when } from "../wb/format.ts";
import { PracticeScoreTable, ScoreTable } from "../wb/PracticeScoreTable.tsx";
import { ExplanationTag } from "../wb/tags.tsx";
import { Btn, Dots, ErrorLine, Tick, Working } from "../wb/ui.tsx";

const pct = (x: number | null) => (x === null ? "—" : `${Math.round(x * 100)} %`);

const STATUS: Record<EvalStatus, (c: EvalCulprit) => string> = {
  detected: (c) => `#${c.rank} on the Analyst page`,
  single_flag: () => "Single control exception: kept secondary on the Analyst page",
  cleared: () => "A case the auditor cleared",
  scheme_found: () => "Their scheme is on the request plan; no document names them yet",
  keyed_only: () => "Only keyed flagged entries: never a case",
  dismissed: () => "Flagged only by tests the auditor dismissed",
  explained: (c) => `Explained away: ${c.explained[0]?.reason ?? "by a record"}`,
  not_flagged: () => "No test touches them",
  unknown: () => "Not in the staff records",
};

function Cross({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" className={`h-4 w-4 shrink-0 ${className}`} aria-label="wrong">
      <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function Figure({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[13px] text-muted">{label}</dt>
      <dd className="mt-1 text-[28px] font-semibold leading-none tracking-[-0.02em] text-ink tabular-nums">{value}</dd>
      {detail && <dd className="mt-1.5 text-[13px] text-ink-2">{detail}</dd>}
    </div>
  );
}

/** One cell per row of the Analyst page, in its order; culprits filled. Culprits off the page follow, dashed. */
function DetectedStrip({ e }: { e: EvaluationData }) {
  const off = e.culprits.filter((c) => c.status !== "detected");
  const cell = "grid h-8 w-8 place-items-center rounded-md text-[12px] font-medium tabular-nums";
  const top = e.score.culprits;
  return (
    <figure>
      <div className="flex flex-wrap items-center gap-1.5" role="list" aria-label="Analyst page, in order">
        {e.detected.map((r: EvalDetectedRow) => (
          <span key={r.case_id} role="listitem" className="contents">
            {r.rank === top + 1 && <span aria-hidden className="mx-1.5 h-8 w-px bg-line-2" />}
            <Link
              to={`/app/cases/${r.case_id}`}
              title={`#${r.rank} ${r.name} · ${r.reason}${r.culprit ? " · culprit" : ""}`}
              className={`${cell} ${r.culprit ? "bg-ink text-white" : "border border-line-2 bg-panel text-muted hover:border-ink-2"}`}
            >
              {r.rank}
            </Link>
          </span>
        ))}
        {off.length > 0 && (
          <>
            <span aria-hidden className="mx-3 h-8 w-px bg-line-2" />
            {off.map((c) => (
              <span
                key={c.name}
                role="listitem"
                title={`${c.name} · ${STATUS[c.status](c)}`}
                className={`${cell} border border-dashed border-open bg-open-soft text-open`}
              >
                ?
              </span>
            ))}
          </>
        )}
      </div>
      <figcaption className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-[13px] text-muted">
        <span className="flex items-center gap-1.5">
          <span className="h-3 w-3 rounded-sm bg-ink" /> culprit
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-3 w-3 rounded-sm border border-line-2 bg-panel" />
          {e.dataset === "practice" ? "outside the checker reference" : "not a culprit"}
        </span>
        {off.length > 0 && (
          <span className="flex items-center gap-1.5">
            <span className="h-3 w-3 rounded-sm border border-dashed border-open bg-open-soft" /> culprit missing from
            the page
          </span>
        )}
        {e.detected.length > top && <span>The line marks the first {n(top)} rows, one per culprit.</span>}
        <span>
          {n(e.other_cases)} more {e.other_cases === 1 ? "case sits" : "cases sit"} below the page (single control
          exception or cleared).
        </span>
      </figcaption>
    </figure>
  );
}

/** Where the current code puts them from free data alone: the same on every machine. */
function FreeDataCell({ r }: { r?: EvalFreeRank }) {
  if (!r) return <span className="text-[13px] text-faint">—</span>;
  const listed = r.listed ?? r.signs >= 2;
  if (r.rank !== null)
    return (
      <span className={`flex items-center gap-2 ${listed ? "text-ink" : "text-open"}`}>
        {listed && <Tick />}#{r.rank} · {n(r.signs)} warning{" "}
        {r.signs === 1 ? (listed ? "sign" : "sign: not listed") : "signs"}
      </span>
    );
  if (r.scheme) return <span className="text-open">Scheme found ({r.scheme}); who acted needs a document</span>;
  return <span className="text-open">Nothing in free data points at them</span>;
}

function CulpritRow({ c, free }: { c: EvalCulprit; free?: EvalFreeRank }) {
  const hit = c.status === "detected";
  const to = c.case_id ? `/app/cases/${c.case_id}` : c.person_id ? `/app/person/${c.person_id}` : null;
  return (
    <tr className="border-t border-line align-top">
      <td className="py-3 pr-4">
        {to ? (
          <Link to={to} className="font-medium text-ink hover:text-accent">
            {c.name}
          </Link>
        ) : (
          <span className="font-medium">{c.name}</span>
        )}
        {c.title && <span className="block text-[13px] text-muted">{c.title}</span>}
        {c.what && <span className="mt-1 block max-w-[52ch] text-[13px] text-ink-2">{c.what}</span>}
      </td>
      <td className="py-3 pr-4">
        <FreeDataCell r={free} />
      </td>
      <td className="py-3 pr-4">
        <span className={`flex items-center gap-2 ${hit ? "text-ink" : "text-open"}`}>
          {hit && <Tick />}
          {STATUS[c.status](c)}
        </span>
        {c.strength && (
          <span className="mt-1 flex items-center gap-2 text-[13px] text-muted">
            <Dots strength={c.strength} /> {c.strength}
            {c.state && c.state !== "lead" && ` · ${c.state}`}
          </span>
        )}
        {c.status === "explained" && c.explained.length > 0 && (
          <span className="mt-1 block text-[13px] text-muted">
            by {[...new Set(c.explained.map((x) => x.test))].join(", ")}
          </span>
        )}
      </td>
      <td className="py-3 pr-4">
        {c.flags.length ? (
          <span className="flex flex-wrap gap-1">
            {c.flags.map((f) => (
              <ExplanationTag key={f} label={f} />
            ))}
          </span>
        ) : (
          <span className="text-[13px] text-faint">None open</span>
        )}
      </td>
      <td className="py-3">
        {c.accusation ? (
          <span className="flex items-center gap-2">
            {c.accusation.correct === true ? (
              <Tick />
            ) : c.accusation.correct === false ? (
              <Cross className="text-ink-2" />
            ) : null}
            <span className="whitespace-nowrap text-[13px] text-ink-2 tabular-nums">
              {n(c.accusation.entries_matched)} of {n(c.accusation.entries_cited)} entries matched
            </span>
          </span>
        ) : (
          <span className="text-[13px] text-faint">Not accused</span>
        )}
      </td>
    </tr>
  );
}

const th = "pb-2 pr-4 text-left text-[12px] font-medium text-muted";

function Section({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <section className="mt-12">
      <h2 className="text-[17px] font-semibold tracking-[-0.01em]">{title}</h2>
      {note && <p className="mt-1 max-w-[70ch] text-[14px] text-muted">{note}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

/** The current code on free data alone, against the checker's named culprits: the same figures on every machine. */
export function FreeDataScores({ f, total }: { f: EvalFreeData; total: number }) {
  const schemes = f.culprits.filter((c) => c.signs === 0 && c.scheme);
  const unseen = f.culprits.filter((c) => c.signs === 0 && !c.scheme);
  return (
    <section className="mt-8" aria-labelledby="admin-free-data">
      <h2 id="admin-free-data" className="text-[22px] font-semibold tracking-[-0.02em]">
        What the current code finds
      </h2>
      <p className="mt-1 max-w-[70ch] text-sm text-muted">
        From free data alone, against the {n(total)} {total === 1 ? "person" : "people"} the checker confirmed. No
        received document and no auditor decision counts, so every machine shows the same figures. Listed means a
        specific fraud pattern or two or more independent warning signs, the Analyst page's rule before any document.
      </p>
      <ScoreTable
        label="Current code on free data"
        total={total}
        stages={[
          {
            stage: "Listed: pattern match or 2+ warning signs",
            counts: { matched: f.listed_culprits, reported: f.listed },
          },
          { stage: "Flagged: one warning sign or more", counts: { matched: f.flagged_culprits, reported: f.flagged } },
        ]}
      />
      <ul className="space-y-1 text-sm text-ink-2">
        <li>
          {n(f.top_hits)} of {n(total)} rank in the first {n(total)} places, ties counted against them.
        </li>
        {schemes.length > 0 && (
          <li>Scheme found, who acted needs a document: {schemes.map((c) => `${c.name} (${c.scheme})`).join(", ")}.</li>
        )}
        {unseen.length > 0 && (
          <li className="text-open">Nothing in free data points at {unseen.map((c) => c.name).join(", ")}.</li>
        )}
      </ul>
    </section>
  );
}

export function PracticeScores({
  e,
}: {
  e: Pick<EvaluationData, "culprits" | "detected" | "released" | "missed"> & Partial<Pick<EvaluationData, "live">>;
}) {
  const confirmed = new Set(e.culprits.map((c) => c.person_id ?? `name:${c.name.trim().toLowerCase()}`));
  const detected = new Set(e.detected.map((r) => r.person_id));
  const matched = [...detected].filter((id) => confirmed.has(id)).length;
  const challengeTotal = confirmed.size + e.missed;
  const entries = e.live?.cached_entries ?? 0;
  return (
    <section className="mt-12" aria-labelledby="admin-practice-evaluation">
      <h2 id="admin-practice-evaluation" className="text-[22px] font-semibold tracking-[-0.02em]">
        This machine's Analyst page
      </h2>
      <p className="mt-1 max-w-[70ch] text-sm text-muted">
        What an auditor sees here: free data plus the documents received on this machine ({n(entries)}{" "}
        {entries === 1 ? "entry" : "entries"}) and the auditor's decisions. Another machine with other documents shows
        other figures.
      </p>
      {confirmed.size > 0 ? (
        <PracticeScoreTable total={confirmed.size} detection={{ matched, reported: detected.size }} />
      ) : (
        <p className="mt-2 text-sm text-muted">The checker has not named any confirmed people yet.</p>
      )}
      {!e.released && (
        <p className="mt-2 text-sm text-muted">Challenge-wide recall is pending the release of results.</p>
      )}
      {e.released && e.missed > 0 && (
        <p className="mt-2 text-sm text-muted">
          Across the full Practice challenge, the investigation detected {n(matched)} of {n(challengeTotal)} culprits (
          {pct(matched / challengeTotal)} recall). The checker has yet to name {n(e.missed)}.
        </p>
      )}
    </section>
  );
}

function Report({ e }: { e: EvaluationData }) {
  const s = e.score;
  const live = e.live;
  const practice = e.dataset === "practice";
  const found = e.culprits.length;
  const falsePositives = e.detected.filter((r) => !r.culprit);
  const wrong = e.accusations.filter((a) => a.correct === false);
  const rankOf = new Map(e.detected.map((r) => [r.person_id, r.rank]));
  const freeOf = new Map(e.free_data?.culprits.map((r) => [r.name, r]));
  const hasReplay = Boolean(live && live.cached_entries > 0);
  const replayPerCulprit =
    live && live.planner_found > 0
      ? `${(live.planner_units_to_find / live.planner_found).toFixed(1).replace(/\.0$/, "")} per culprit (${n(live.planner_found)} found)`
      : live && live.cached_entries > 0
        ? `${n(live.planner_units)} spent over ${n(live.cached_entries)} cached`
        : undefined;
  return (
    <>
      {e.free_data && found > 0 && <FreeDataScores f={e.free_data} total={found} />}
      <SyntheticScores scores={e.synthetic ?? []} />
      <RehearsalScores r={e.rehearsal ?? null} />
      {practice && <PracticeScores e={e} />}
      <dl
        className={`mt-8 grid grid-cols-2 gap-x-8 gap-y-6 border-y border-line py-6 ${practice ? "" : "md:grid-cols-4"}`}
      >
        {practice ? (
          <Figure
            label="Confirmed people in the top leads"
            value={`${n(s.top_hits)} in the first ${n(s.culprits)} rows`}
          />
        ) : (
          <>
            <Figure
              label="Culprits on the Analyst page"
              value={`${n(s.detected_culprits)} of ${n(s.culprits)}`}
              detail={`recall ${pct(s.recall)}${e.missed ? ` · ${n(e.missed)} not yet found by us` : ""}`}
            />
            <Figure
              label="Analyst page that is right"
              value={`${n(s.detected_culprits)} of ${n(s.detected)}`}
              detail={`precision ${pct(s.precision)} · ${n(s.top_hits)} in the first ${n(s.culprits)} rows`}
            />
            {live ? (
              <Figure
                label="Proof gate (live code)"
                value={`${n(live.proven_right)} right · ${n(live.proven_wrong)} wrong`}
                detail={`server history: ${n(s.accusations_correct)} right, ${n(s.accusations_wrong)} wrong (${n(e.accusations.length)} sent)`}
              />
            ) : (
              <Figure
                label="Accusations"
                value={`${n(s.accusations_correct)} right`}
                detail={`${n(s.accusations_wrong)} wrong · ${n(e.accusations.length)} sent`}
              />
            )}
          </>
        )}
        {hasReplay && live ? (
          <Figure
            label="Planner units (live replay)"
            value={n(live.planner_units_to_find || live.planner_units)}
            detail={`${replayPerCulprit ? `${replayPerCulprit} · ` : ""}server metered: ${n(s.units)}`}
          />
        ) : (
          <Figure
            label="Units metered"
            value={n(s.units)}
            detail={found ? `${(s.units / found).toFixed(1).replace(/\.0$/, "")} per culprit found` : undefined}
          />
        )}
      </dl>

      <Section
        title="The Analyst page, row by row"
        note="Each square is one person on the Analyst page, in the order an auditor sees them. Open one to see the case."
      >
        <DetectedStrip e={e} />
      </Section>

      <Section
        title="Culprits"
        note={
          e.released
            ? "Named by the challenge server. Where the current code puts each one from free data, where this machine's Analyst page leaves them, and the red flags still open on them."
            : "Results are not released yet: these are the culprits our right accusations named."
        }
      >
        {found ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1040px] table-fixed text-[14px]">
              <colgroup>
                <col className="w-[32%]" />
                <col className="w-[18%]" />
                <col className="w-[18%]" />
                <col className="w-[18%]" />
                <col className="w-[14%]" />
              </colgroup>
              <thead>
                <tr>
                  <th className={th}>Person</th>
                  <th className={th}>From free data</th>
                  <th className={th}>On this machine</th>
                  <th className={th}>Open red flags</th>
                  <th className={th}>Accusation</th>
                </tr>
              </thead>
              <tbody>
                {e.culprits.map((c) => (
                  <CulpritRow key={c.name} c={c} free={freeOf.get(c.name)} />
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-[14px] text-muted">The server names no culprits for this dataset yet.</p>
        )}
        {e.missed > 0 && (
          <p className="mt-3 text-[14px] text-open">
            The server counts {n(e.missed)} more {e.missed === 1 ? "culprit" : "culprits"} we have not found. It does
            not name them.
          </p>
        )}
      </Section>

      {e.schemes.length > 0 && (
        <Section
          title="Schemes waiting for a document"
          note="Found on a supplier, payee or employee record. Who acted is not in the ledger: one request for the entry whose documents name them (Requests → Find who acted) turns them into a case."
        >
          <ul className="divide-y divide-line border-y border-line">
            {e.schemes.map((s) => (
              <li key={`${s.kind}-${s.label}`} className="flex flex-wrap items-baseline gap-x-3 py-2.5 text-[14px]">
                <span className="font-medium">{s.label}</span>
                <ExplanationTag label={s.tag} />
                <span className="text-[13px] text-muted">{s.kind.replace(/_/g, " ")}</span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {wrong.length > 0 && (
        <Section title="Wrong accusations" note="Sent, and the server says the person is innocent.">
          <table className="w-full text-[14px]">
            <thead>
              <tr>
                <th className={th}>Person</th>
                <th className={th}>Entries cited</th>
                <th className={th}>Sent</th>
                <th className={th}>In the app</th>
              </tr>
            </thead>
            <tbody>
              {wrong.map((a) => {
                const rank = a.person_id ? rankOf.get(a.person_id) : undefined;
                return (
                  <tr key={`${a.name}-${a.at}`} className="border-t border-line">
                    <td className="py-2.5 pr-4 font-medium">{a.name}</td>
                    <td className="py-2.5 pr-4 text-ink-2 tabular-nums">{n(a.entries_cited)}</td>
                    <td className="py-2.5 pr-4 text-ink-2">{a.at ? when(a.at) : "—"}</td>
                    <td className="py-2.5 text-ink-2">{rank ? `#${rank} on the Analyst page` : "Not on the page"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Section>
      )}

      {falsePositives.length > 0 && (
        <Section
          title={practice ? "Additional people flagged for investigation" : "On the Analyst page, not a culprit"}
          note={
            practice
              ? "These people appear in the investigation leads and fall outside the checker’s named reference."
              : "Innocent people the app puts in front of an auditor. Each one is a rule that fires on routine work."
          }
        >
          <ul className="divide-y divide-line border-y border-line">
            {falsePositives.map((r) => (
              <li key={r.case_id} className="grid grid-cols-[3rem_minmax(0,1fr)] gap-3 py-2.5 text-[14px]">
                <span className="text-muted tabular-nums">#{r.rank}</span>
                <span>
                  <Link to={`/app/cases/${r.case_id}`} className="font-medium text-ink hover:text-accent">
                    {r.name}
                  </Link>
                  <span className="text-ink-2"> · {r.reason}</span>
                  {r.flags.length > 0 && (
                    <span className="mt-1 flex flex-wrap gap-1">
                      {r.flags.map((flag) => (
                        <ExplanationTag key={flag} label={flag} />
                      ))}
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <p className="mt-12 border-t border-line pt-4 text-[13px] text-muted">
        Shared ClickHouse Cloud:{" "}
        {e.cloud ? (
          <>
            <span className="text-ink-2">{e.cloud.host}</span>
            {e.cloud.ok ? (
              <span className="text-checked"> · connected</span>
            ) : (
              <span className="text-open"> · not connected: {e.cloud.error}</span>
            )}
            {e.run &&
              (e.run.recorded ? (
                <span>
                  {" "}
                  · this run is in audit_clue.eval_runs ({when(e.run.at)}, commit {e.run.commit.slice(0, 7)})
                </span>
              ) : (
                <span className="text-open"> · this run was not recorded: {e.run.error}</span>
              ))}
          </>
        ) : (
          "not configured (set CLICKHOUSE_URL, CLICKHOUSE_USER and CLICKHOUSE_PASSWORD in .env)"
        )}
      </p>
    </>
  );
}

export function SyntheticScores({ scores }: { scores: readonly SyntheticEvaluationSummary[] }) {
  const holdouts = scores.filter((s) => s.dataset.holdout);
  const sum = (k: "proven" | "planted" | "false_positives") => holdouts.reduce((t, s) => t + s.metrics[k], 0);
  return (
    <Section
      title="Synthetic evaluations"
      note="Generated companies with planted schemes. The six published ones were used while building the detectors; the holdouts never were, so they are the fair test. Re-scan & update reruns all of them."
    >
      {scores.length === 0 ? (
        <p className="text-sm text-muted">No synthetic companies have been scored on this server yet.</p>
      ) : (
        <div className="overflow-x-auto">
          {holdouts.length > 0 && (
            <p className="mb-3 text-sm text-ink-2">
              Never-tuned holdouts: {n(sum("proven"))} of {n(sum("planted"))} culprits proven,{" "}
              {n(sum("false_positives"))} incorrect, over {n(holdouts.length)}{" "}
              {holdouts.length === 1 ? "company" : "companies"}.
            </p>
          )}
          <table aria-label="Synthetic evaluation results" className="w-full text-left text-sm">
            <thead>
              <tr>
                {["Company", "Culprits proven", "Incorrect", "Precision", "Recall", "Last evaluated"].map((label) => (
                  <th key={label} scope="col" className={th}>
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {scores.map(({ dataset, metrics, evaluated_at }) => (
                <tr key={dataset.id} className="border-t border-line">
                  <th scope="row" className="py-2.5 pr-4 font-medium">
                    {dataset.holdout ? (
                      <>
                        {dataset.company_name} <span className="font-normal text-muted">· holdout</span>
                      </>
                    ) : (
                      <Link
                        className="text-accent hover:underline"
                        to={`/app/cases?example=${encodeURIComponent(dataset.id)}`}
                      >
                        {dataset.company_name}
                      </Link>
                    )}
                  </th>
                  <td className="py-2.5 pr-4 tabular-nums">
                    {n(metrics.proven)} of {n(metrics.planted)}
                  </td>
                  <td className="py-2.5 pr-4 tabular-nums">{n(metrics.false_positives)}</td>
                  <td className="py-2.5 pr-4 tabular-nums">{pct(metrics.precision)}</td>
                  <td className="py-2.5 pr-4 tabular-nums">{pct(metrics.recall)}</td>
                  <td className="py-2.5">
                    <time dateTime={evaluated_at}>{when(evaluated_at, true)}</time>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}

/** Both suites of one order and budget added up. */
function rehearsalTotal(r: Rehearsal, order: "default" | "final-round", budget: "first round" | "with reserve") {
  const rows = r.rows.filter((x) => x.order === order && x.budget === budget);
  const sum = (k: "culprits" | "found" | "wrong" | "lookalikes" | "units") => rows.reduce((t, x) => t + x[k], 0);
  return {
    culprits: sum("culprits"),
    found: sum("found"),
    wrong: sum("wrong"),
    lookalikes: sum("lookalikes"),
    units: sum("units"),
  };
}

export function RehearsalScores({ r }: { r: Rehearsal | null }) {
  return (
    <Section
      title="Final rehearsal"
      note="The Final plan played through on the adversarial scenarios: up to 500 staff, 20-culprit companies, look-alikes, documents that come back unavailable, and a sealed holdout half. One request per culprit for the first round (20 on Final), the same again as reserve. Re-scan & update reruns it."
    >
      {!r ? (
        <p className="text-sm text-muted">Not run yet: Re-scan & update, or bun run eval:rehearsal.</p>
      ) : (
        <div className="overflow-x-auto">
          {(() => {
            const full = rehearsalTotal(r, "default", "with reserve");
            const first = rehearsalTotal(r, "default", "first round");
            const sealed = r.rows.find(
              (x) => x.suite === "meta-holdout" && x.order === "default" && x.budget === "with reserve",
            );
            return (
              <p className="mb-3 text-sm text-ink-2">
                With reserve: {n(full.found)} of {n(full.culprits)} culprits proven, {n(full.wrong)} incorrect,{" "}
                {n(full.lookalikes)} look-alikes accused, over {n(r.scenarios)} scenarios
                {sealed && (
                  <>
                    {" "}
                    (sealed half: {n(sealed.found)} of {n(sealed.culprits)})
                  </>
                )}
                . First round alone: {n(first.found)} of {n(first.culprits)}.
              </p>
            );
          })()}
          <table aria-label="Final rehearsal by order and budget" className="w-full text-left text-sm">
            <thead>
              <tr>
                {["Order", "Budget", "Culprits proven", "Incorrect", "Look-alikes", "Requests per culprit"].map(
                  (label) => (
                    <th key={label} scope="col" className={th}>
                      {label}
                    </th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {(["default", "final-round"] as const).flatMap((order) =>
                (["first round", "with reserve"] as const).map((budget) => {
                  const x = rehearsalTotal(r, order, budget);
                  return (
                    <tr key={`${order}-${budget}`} className="border-t border-line">
                      <th scope="row" className="py-2.5 pr-4 font-medium">
                        {order === "default" ? "Engine order (family by family)" : "Top 2 per scheme first"}
                      </th>
                      <td className="py-2.5 pr-4">{budget}</td>
                      <td className="py-2.5 pr-4 tabular-nums">
                        {n(x.found)} of {n(x.culprits)}
                      </td>
                      <td className="py-2.5 pr-4 tabular-nums">{n(x.wrong)}</td>
                      <td className="py-2.5 pr-4 tabular-nums">{n(x.lookalikes)}</td>
                      <td className="py-2.5 pr-4 tabular-nums">{x.found ? (x.units / x.found).toFixed(2) : "—"}</td>
                    </tr>
                  );
                }),
              )}
            </tbody>
          </table>
          <table aria-label="Final rehearsal by scheme" className="mt-6 w-full text-left text-sm">
            <thead>
              <tr>
                {["Scheme", "Culprits", "Proven, first round", "Proven, with reserve"].map((label) => (
                  <th key={label} scope="col" className={th}>
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {r.schemes.map((s) => (
                <tr key={s.scheme} className="border-t border-line">
                  <th scope="row" className="py-2.5 pr-4 font-medium">
                    {s.scheme}
                  </th>
                  <td className="py-2.5 pr-4 tabular-nums">{n(s.planted)}</td>
                  <td className="py-2.5 pr-4 tabular-nums">{n(s.found_first_round)}</td>
                  <td className="py-2.5 pr-4 tabular-nums">{n(s.found_with_reserve)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-3 text-[12px] text-muted">
            Engine order, per scheme. Commit {r.commit}, run{" "}
            <time dateTime={r.generated_at}>{when(r.generated_at, true)}</time>.
          </p>
        </div>
      )}
    </Section>
  );
}

export function Evaluation() {
  const state = useApi("/api/admin/evaluation", EvaluationSchema);
  const [fresh, setFresh] = useState<{ data?: EvaluationData; error?: string; running?: "refresh" | "rescan" }>({});
  function runEvaluation(rescan: boolean) {
    setFresh((f) => ({ ...f, running: rescan ? "rescan" : "refresh", error: undefined }));
    const url = rescan ? "/api/admin/evaluation?fresh=1&rescan=1" : "/api/admin/evaluation?fresh=1";
    api(url, EvaluationSchema).then(
      (data) => setFresh({ data }),
      (err: Error) => setFresh((f) => ({ ...f, error: err.message, running: undefined })),
    );
  }
  const e = fresh.data ?? state.data;
  const error = fresh.error ?? (fresh.data || fresh.running ? undefined : state.error);
  const disabled = !!fresh.running || (!e && !state.error);
  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[26px] font-semibold tracking-[-0.02em]">Evaluation</h1>
          <p className="mt-1 max-w-[70ch] text-[14px] text-muted">
            Live score of the current code against the challenge server's truth
            {e && (
              <>
                {" "}
                for <span className="text-ink-2">{e.team ?? "our team"}</span> on{" "}
                <span className="text-ink-2">{e.dataset}</span>, updated {when(e.fetched_at)}
              </>
            )}
            .
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Btn size="sm" onClick={() => runEvaluation(false)} disabled={disabled}>
            {fresh.running === "refresh" ? "Updating…" : "Refresh"}
          </Btn>
          <Btn size="sm" kind="primary" onClick={() => runEvaluation(true)} disabled={disabled}>
            {fresh.running === "rescan" ? "Re-scanning and scoring…" : "Re-scan & update"}
          </Btn>
        </div>
      </div>
      <ErrorLine error={error} />
      {e ? <Report e={e} /> : !error && <Working>Scoring the Analyst page against the results…</Working>}
    </div>
  );
}
