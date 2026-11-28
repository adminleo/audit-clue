/**
 * Step 2, How it should work: who may do what (People) and what the company's own policies say the data must
 * obey (Rulebook). The screen reads its tab and person from the URL, so it can be mounted on
 * `/app/rules`, `/app/rules/people` and `/app/rules/people/:personId` (or once on `/app/rules/*`).
 */
import { type FormEvent, useEffect, useState } from "react";
import { Link, useMatch, useSearchParams } from "react-router";
import { WbPersonPage, WbPersonRow, WbRulebook, type WbActAlone, type WbRule } from "@audit-clue/contracts";
import { z } from "zod";
import { useDecide, useWb } from "./data.tsx";
import { cap, n, of } from "./format.ts";
import {
  Btn,
  decidedTitle,
  draftBorder,
  Empty,
  ErrorLine,
  Num,
  ReasonPrompt,
  SourceChip,
  STATE_LABEL,
  Tick,
  Working,
} from "./ui.tsx";

const PEOPLE = "/api/wb/people?q=";
const People = z.array(WbPersonRow);

const looksNumeric = (v: string) => /^[\w$€£%.,:/+-]{1,32}$/.test(v) && /\d/.test(v);
const personLink = (id: string) => `/app/rules/people/${id}`;

export function RulesScreen() {
  const personId = useMatch("/app/rules/people/:personId")?.params.personId;
  const onPeople = useMatch("/app/rules/people/*") !== null;
  return (
    <div className="mx-auto w-full max-w-[1200px] px-8 py-8">
      <h1 className="text-[22px] font-semibold tracking-[-0.02em]">How it should work</h1>
      <p className="mt-1 text-[14px] text-ink-2">
        Who may do what, and the rules the company wrote for itself. The tests that follow check the books against what
        you accept here.
      </p>
      <nav aria-label="How it should work" className="mt-6 flex gap-1 border-b border-line">
        <Tab to="/app/rules/people" current={onPeople}>
          People
        </Tab>
        <Tab to="/app/rules" current={!onPeople}>
          Rulebook
        </Tab>
      </nav>
      <div className="mt-6">
        {personId ? <PersonScreen key={personId} id={personId} /> : onPeople ? <PeopleTab /> : <Rulebook />}
      </div>
    </div>
  );
}

function Tab({ to, current, children }: { to: string; current: boolean; children: React.ReactNode }) {
  return (
    <Link
      to={to}
      aria-current={current ? "page" : undefined}
      className={`relative px-3 py-2.5 text-[14px] transition ${current ? "font-semibold text-ink" : "text-ink-2 hover:text-ink"}`}
    >
      {children}
      {current && <span className="absolute inset-x-3 -bottom-px h-[2px] rounded-full bg-accent" />}
    </Link>
  );
}

// ---- Rulebook ------------------------------------------------------------------------------------

function RuleStatus({ status }: { status: WbRule["status"] }) {
  if (status === "accepted" || status === "edited") {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 text-[12px] font-medium text-checked">
        <Tick className="h-3.5 w-3.5" />
        {status === "accepted" ? "Accepted" : "Edited by auditor"}
      </span>
    );
  }
  return (
    <span className="shrink-0 text-[12px] font-medium text-muted">
      {status === "rejected" ? "Rejected" : "Proposed"}
    </span>
  );
}

function RuleCard({ rule }: { rule: WbRule }) {
  const decide = useDecide();
  const [mode, setMode] = useState<"edit" | "reject" | null>(null);
  const [text, setText] = useState(rule.test);
  const target = { kind: "rule", id: rule.rule_id } as const;
  const rejected = rule.status === "rejected";
  const proposed = rule.status === "proposed";
  function save(e: FormEvent) {
    e.preventDefault();
    const value = text.trim();
    if (value && value !== rule.test)
      void decide({ target, action: "edit", value }, `Rule edited: ${rule.title}`).then((d) => d && setMode(null));
  }

  return (
    <article
      title={decidedTitle(rule.decided)}
      className={`rounded-xl border bg-panel p-5 ${draftBorder(rule.decided)} ${rule.decided ? "border-ink-2/40" : "border-faint"}`}
    >
      <div className="flex items-start justify-between gap-4">
        <h3 className={`text-[15px] font-semibold ${rejected ? "text-muted" : ""}`}>{rule.title}</h3>
        <RuleStatus status={rule.status} />
      </div>

      <p className={`mt-2 text-[14px] ${rejected ? "text-muted" : "text-ink-2"}`}>{rule.test}</p>
      {rule.status === "edited" && (
        <p className="mt-1 text-[12px] text-muted">
          was: <s>{rule.original_test}</s>
        </p>
      )}
      {rejected && rule.decided?.reason && (
        <p className="mt-1 text-[12px] text-muted">Rejected because: “{rule.decided.reason}”</p>
      )}

      <div className="mt-3">
        {rule.policy ? (
          <>
            <blockquote className="border-l-2 border-line-2 pl-3 text-[13px] italic text-ink-2">
              “{rule.policy.quote}”
            </blockquote>
            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[12px] text-muted">
              <a
                href={rule.policy.pdf_url}
                target="_blank"
                rel="noreferrer"
                className="num text-ink-2 underline decoration-faint underline-offset-[3px] hover:decoration-ink"
              >
                {rule.policy.doc} ↗
              </a>
              <span>{rule.policy.label}</span>
              <SourceChip source={rule.policy.source} />
            </div>
          </>
        ) : (
          <p className="text-[12px] text-muted">Analytical test, no written policy</p>
        )}
      </div>

      <p className={`mt-3 text-[12px] ${rule.tested_on === "ledger" ? "text-muted" : "text-open"}`}>
        {rule.tested_on === "ledger" ? "Tested on the ledger" : "Needs documents"}
      </p>

      {mode === null && (
        <div className="mt-4 flex gap-2">
          {rule.status !== "accepted" && rule.status !== "edited" && (
            <Btn
              size="sm"
              kind={proposed ? "primary" : "secondary"}
              onClick={() => void decide({ target, action: "accept" }, `Rule accepted: ${rule.title}`)}
            >
              Accept
            </Btn>
          )}
          <Btn
            size="sm"
            onClick={() => {
              setText(rule.test);
              setMode("edit");
            }}
          >
            Edit
          </Btn>
          {!rejected && (
            <Btn size="sm" onClick={() => setMode("reject")}>
              Reject
            </Btn>
          )}
        </div>
      )}
      {mode === "edit" && (
        <form
          onSubmit={save}
          className="mt-3 rounded-lg border border-line-2 bg-panel p-3"
          onKeyDown={(e) => e.key === "Escape" && setMode(null)}
        >
          <label className="text-[12px] font-medium text-ink-2">
            The test, in plain words
            <textarea
              autoFocus
              rows={3}
              value={text}
              onChange={(e) => setText(e.target.value)}
              className="mt-1 block w-full resize-none rounded-md border border-line-2 bg-panel px-2.5 py-1.5 text-[13px] font-normal outline-none focus:border-ink-2"
            />
          </label>
          <div className="mt-2 flex justify-end gap-2">
            <Btn size="sm" kind="ghost" onClick={() => setMode(null)}>
              Cancel
            </Btn>
            <Btn size="sm" type="submit" disabled={!text.trim() || text.trim() === rule.test}>
              Save my wording
            </Btn>
          </div>
        </form>
      )}
      {mode === "reject" && (
        <ReasonPrompt
          label="Why does this rule not apply?"
          placeholder="e.g. The company does not work this way"
          confirm="Reject rule"
          onCancel={() => setMode(null)}
          onSubmit={(reason) =>
            void decide({ target, action: "reject", reason }, `Rule rejected: ${rule.title}`).then(
              (d) => d && setMode(null),
            )
          }
        />
      )}
    </article>
  );
}

function ActAlone({ entry }: { entry: WbActAlone }) {
  return (
    <li className="rounded-xl border border-line bg-panel p-5">
      <div className="flex items-start justify-between gap-4">
        <h3 className="text-[15px] font-semibold">
          {entry.title} <span className="num ml-1 text-[12px] font-normal text-muted">{entry.role}</span>
        </h3>
        <SourceChip source={entry.source} />
      </div>
      <ol className="mt-3 flex flex-wrap items-center gap-1.5 text-[12px]">
        {entry.rights.map((r, i) => (
          <li key={r} className="flex items-center gap-1.5">
            {i > 0 && (
              <span aria-hidden className="text-faint">
                →
              </span>
            )}
            <span className="rounded-md border border-line bg-bg px-2 py-0.5 text-ink-2">{r}</span>
          </li>
        ))}
      </ol>
      <p className="mt-2 text-[14px] text-ink-2">Anyone in this job {entry.why}.</p>
      <p className="mt-2 text-[13px] text-muted">
        {n(entry.people.length)} {entry.people.length === 1 ? "person" : "people"}:{" "}
        {entry.people.map((p, i) => (
          <span key={p.person_id}>
            {i > 0 && " · "}
            <Link
              to={personLink(p.person_id)}
              className="text-ink-2 underline decoration-faint underline-offset-[3px] hover:decoration-ink"
            >
              {p.name}
            </Link>
          </span>
        ))}
      </p>
    </li>
  );
}

function Rulebook() {
  const { data, error } = useWb("/api/wb/rules", WbRulebook);
  if (!data) return error ? <ErrorLine error={error} /> : <Working>Reading the policies…</Working>;
  const decided = data.rules.filter((r) => r.status !== "proposed").length;
  return (
    <div>
      <p className="text-[14px] text-ink-2">
        <strong className="font-semibold text-ink">{of(decided, data.rules.length)}</strong> rules decided. Dashed rules
        are my proposals; accept, edit or reject each one.
      </p>
      {data.rules.length === 0 ? (
        <div className="mt-4">
          <Empty>
            No rules yet. Once the policy documents are read, each rule I can test shows up here for you to decide.
          </Empty>
        </div>
      ) : (
        <div className="mt-4 grid items-start gap-4 lg:grid-cols-2">
          {data.rules.map((r) => (
            <RuleCard key={r.rule_id} rule={r} />
          ))}
        </div>
      )}

      <h2 className="mt-12 text-[17px] font-semibold tracking-[-0.01em]">Where one person can act alone</h2>
      <p className="mt-1 text-[14px] text-ink-2">
        Job titles whose access rights cover a whole chain, so nobody else has to agree.
      </p>
      {data.act_alone.length === 0 ? (
        <div className="mt-4">
          <Empty>No job title can finish a whole chain alone. Nothing to check here.</Empty>
        </div>
      ) : (
        <ul className="mt-4 grid items-start gap-4 lg:grid-cols-2">
          {data.act_alone.map((a) => (
            <ActAlone key={a.role} entry={a} />
          ))}
        </ul>
      )}
    </div>
  );
}

// ---- People --------------------------------------------------------------------------------------

function Flags({ personId, flags }: { personId: string; flags: string[] }) {
  return (
    <span className="flex flex-wrap items-center gap-1">
      {flags.map((f) =>
        f === "case" ? (
          <Link
            key={f}
            to={`/app/cases/c-${personId}`}
            className="relative z-10 rounded-full border border-line-2 px-2 py-px text-[11px] text-ink-2 underline decoration-faint underline-offset-2 hover:border-ink-2"
          >
            case
          </Link>
        ) : (
          <span key={f} className="rounded-full border border-line-2 px-2 py-px text-[11px] text-ink-2">
            {f}
          </span>
        ),
      )}
    </span>
  );
}

const PERSON_COLUMNS = "grid-cols-[minmax(0,1.3fr)_minmax(0,1.2fr)_minmax(0,1fr)_88px_minmax(0,1.3fr)]";

function PeopleTab() {
  const [params, setParams] = useSearchParams();
  const [text, setText] = useState(params.get("q") ?? "");
  const [q, setQ] = useState(text.trim());
  const urlQ = params.get("q") ?? "";
  useEffect(() => {
    const next = text.trim();
    const t = setTimeout(() => {
      setQ(next);
      if (next !== urlQ) setParams(next ? { q: next } : {}, { replace: true });
    }, 150);
    return () => clearTimeout(t);
  }, [text, urlQ, setParams]);

  const all = useWb(PEOPLE, People);
  const found = useWb(q ? `${PEOPLE}${encodeURIComponent(q)}` : null, People);
  const rows = q ? found.data : all.data;
  const error = all.error ?? found.error;

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <input
          type="search"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Search by name, job title, department or employee no"
          aria-label="Search people"
          className="w-[420px] max-w-full rounded-lg border border-line-2 bg-panel px-3 py-1.5 text-[14px] outline-none transition placeholder:text-faint focus:border-ink-2"
        />
        {rows && all.data && (
          <p className="text-[13px] text-muted">
            <strong className="font-semibold text-ink-2">{of(rows.length, all.data.length)}</strong> people
          </p>
        )}
      </div>
      <div className="mt-4">
        <ErrorLine error={error} />
        {!rows && !error && <Working>Reading the staff directory…</Working>}
        {rows && rows.length === 0 && (
          <Empty>No one matches “{q}”. Try part of a name, a job title or an employee number.</Empty>
        )}
        {rows && rows.length > 0 && (
          <div className="overflow-hidden rounded-xl border border-line bg-panel">
            <div className={`grid ${PERSON_COLUMNS} gap-4 border-b border-line px-4 py-2 text-[12px] text-muted`}>
              <span>Name</span>
              <span>Job title</span>
              <span>Department</span>
              <span className="text-right">Employee no</span>
              <span>Flags</span>
            </div>
            <ul className="divide-y divide-line">
              {rows.map((p) => (
                <li
                  key={p.person_id}
                  className={`relative grid ${PERSON_COLUMNS} items-center gap-4 px-4 py-2 text-[14px] transition hover:bg-bg`}
                >
                  <Link to={personLink(p.person_id)} className="truncate font-medium after:absolute after:inset-0">
                    {p.name}
                  </Link>
                  <span className="truncate text-ink-2">{p.title}</span>
                  <span className="truncate text-ink-2">{p.department}</span>
                  <span className="num text-right text-[13px] text-ink-2">{p.employee_no}</span>
                  <Flags personId={p.person_id} flags={p.flags} />
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}

function PersonScreen({ id }: { id: string }) {
  const { data, error } = useWb(`/api/wb/people/${encodeURIComponent(id)}`, WbPersonPage);
  const back = (
    <Link to="/app/rules/people" className="text-[13px] text-muted hover:text-ink">
      ← All people
    </Link>
  );
  if (!data) {
    return (
      <div>
        {back}
        <div className="mt-4">{error ? <ErrorLine error={error} /> : <Working>Reading {id}…</Working>}</div>
      </div>
    );
  }
  const { person, sections, cases } = data;
  return (
    <div>
      {back}
      <div className="mt-2 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-[22px] font-semibold tracking-[-0.02em]">{person.name}</h2>
          <p className="mt-1 text-[14px] text-ink-2">
            {person.title} · {person.department} · {person.site}
          </p>
          <p className="mt-1 text-[13px] text-muted">
            {person.manager ? (
              <>
                Reports to{" "}
                <Link
                  to={personLink(person.manager.person_id)}
                  className="text-ink-2 underline decoration-faint underline-offset-[3px] hover:decoration-ink"
                >
                  {person.manager.name}
                </Link>
              </>
            ) : (
              "Reports to no one on the staff list"
            )}
          </p>
        </div>
        <div className="flex flex-col items-end gap-2">
          <span className="num text-[13px] text-muted">{person.employee_no}</span>
          <Flags personId={person.person_id} flags={person.flags} />
        </div>
      </div>

      <p className="mt-4 flex flex-wrap items-center gap-2 text-[13px] text-muted">
        Cases:
        {cases.length === 0 && <span>none on this person.</span>}
        {cases.map((c) => (
          <Link
            key={c.case_id}
            to={`/app/cases/${c.case_id}`}
            className="rounded-full border border-line-2 px-2.5 py-0.5 text-[12px] text-ink-2 hover:border-ink-2"
          >
            {(STATE_LABEL as Record<string, string>)[c.state] ?? cap(c.state)} →
          </Link>
        ))}
      </p>

      <div className="mt-6 grid items-start gap-4 lg:grid-cols-2">
        {sections.map((s) => (
          <section key={s.title} className="rounded-xl border border-line bg-panel p-5">
            <div className="flex items-start justify-between gap-3">
              <h3 className="text-[15px] font-semibold">{s.title}</h3>
              <SourceChip source={s.source} />
            </div>
            {s.facts.length === 0 ? (
              <p className="mt-3 text-[13px] text-muted">{s.empty ?? "Nothing on record."}</p>
            ) : (
              <dl className="mt-3 divide-y divide-line">
                {s.facts.map((f, i) => (
                  <div key={i} className="grid grid-cols-[130px_minmax(0,1fr)] gap-3 py-1.5">
                    <dt className="text-[13px] text-muted">{s.facts[i - 1]?.label === f.label ? "" : f.label}</dt>
                    <dd className="break-words text-[14px]">
                      {looksNumeric(f.value) ? <Num source={s.source}>{f.value}</Num> : f.value}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
          </section>
        ))}
      </div>
    </div>
  );
}
