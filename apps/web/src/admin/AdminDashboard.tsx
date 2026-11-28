import { useState } from "react";
import { Link } from "react-router";
import { z } from "zod";
import {
  AdminAccount,
  AdminFunnel,
  AdminMonthly,
  AdminOverview,
  AdminPeople,
  type AdminPersonCount,
} from "@audit-clue/contracts";
import { useApi } from "../api.ts";
import { Async } from "../Layout.tsx";
import { count, money } from "./format.ts";
import { MonthlyChart } from "./MonthlyChart.tsx";

const Monthly = z.array(AdminMonthly);
const Accounts = z.array(AdminAccount);

export function AdminDashboard() {
  const monthly = useApi("/api/admin/monthly", Monthly);
  return (
    <>
      <OverviewSection />
      <FunnelSection />
      <section>
        <h2>Entries per month</h2>
        <Async state={monthly}>{(rows) => <MonthlyChart rows={rows} />}</Async>
      </section>
      <PeopleSection />
      <AccountsSection />
    </>
  );
}

function OverviewSection() {
  const state = useApi("/api/admin/overview", AdminOverview);
  return (
    <section>
      <h1>Ledger overview</h1>
      <Async state={state}>
        {(o) => (
          <dl className="facts">
            <Fact label="Ledger lines" value={count(o.lines)} />
            <Fact label="Entries" value={count(o.entries)} />
            <Fact label="Posting dates" value={`${o.first_date} → ${o.last_date}`} />
            <Fact label="Total debits" value={money(o.total_debit)} />
            <Fact label="People" value={count(o.persons)} />
            <Fact label="Suppliers · customers" value={`${count(o.suppliers)} · ${count(o.customers)}`} />
            <Fact label="System-prepared entries" value={count(o.system_entries)} />
            <Fact label="Lines without approver" value={count(o.lines_without_approver)} />
            <Fact label="Self-approved lines" value={count(o.self_approved_lines)} hint="preparer = approver" />
            <Fact label="Entries after year end" value={count(o.entries_after_year_end)} hint="cut-off checks" />
          </dl>
        )}
      </Async>
    </section>
  );
}

function Fact({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div>
      <dt>
        {label}
        {hint && <span className="muted"> ({hint})</span>}
      </dt>
      <dd>{value}</dd>
    </div>
  );
}

function FunnelSection() {
  const state = useApi("/api/admin/funnel", AdminFunnel);
  return (
    <section>
      <h2>Leads and units</h2>
      <Async state={state}>
        {(f) => {
          const steps = [
            ["Open leads", f.leads.open],
            ["Suspect", f.leads.suspect],
            ["Proven", f.leads.proven],
            ["Cleared", f.leads.cleared],
            ["Accusations sent", f.drafts.sent],
          ] as const;
          const widest = Math.max(1, ...steps.map(([, n]) => n));
          return (
            <>
              <table className="funnel">
                <tbody>
                  {steps.map(([label, n]) => (
                    <tr key={label}>
                      <th scope="row">{label}</th>
                      <td className="num">{count(n)}</td>
                      <td className="bar-cell">
                        {n > 0 && <span className="bar" style={{ width: `${(n / widest) * 100}%` }} />}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p>
                {count(f.units_used)} of {count(f.budget)} units spent · {count(f.documents_received)} documents
                received · {count(f.evidence_items)} evidence items
              </p>
              {steps.every(([, n]) => n === 0) && (
                <p className="muted">No leads yet. Detectors write them to state/&lt;dataset&gt;/leads.json.</p>
              )}
            </>
          );
        }}
      </Async>
    </section>
  );
}

function PeopleSection() {
  const state = useApi("/api/admin/people", AdminPeople);
  return (
    <section>
      <h2>People in the ledger</h2>
      <Async state={state}>
        {(p) => (
          <div className="columns">
            <PeopleTable title="Top preparers" rows={p.preparers} measure="entries" />
            <PeopleTable title="Top approvers" rows={p.approvers} measure="entries" />
            <PeopleTable title="Self-approved (preparer = approver)" rows={p.self_approved} measure="lines" />
          </div>
        )}
      </Async>
    </section>
  );
}

function PeopleTable({
  title,
  rows,
  measure,
}: {
  title: string;
  rows: AdminPersonCount[];
  measure: "entries" | "lines";
}) {
  const widest = Math.max(1, ...rows.map((r) => r[measure]));
  return (
    <div>
      <h3>{title}</h3>
      {rows.length === 0 ? (
        <p className="muted">None.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Person</th>
              <th className="num">{measure}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.person_id}>
                <td>
                  <Link to={`/app/rules/people/${r.person_id}`}>{r.name}</Link>
                  <div className="muted">{r.title ?? r.person_id}</div>
                </td>
                <td className="num">
                  {count(r[measure])}
                  <span className="bar" style={{ width: `${(r[measure] / widest) * 100}%` }} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function AccountsSection() {
  const state = useApi("/api/admin/accounts", Accounts);
  const [filter, setFilter] = useState("");
  return (
    <section>
      <h2>Accounts</h2>
      <input
        type="search"
        placeholder="Filter accounts"
        aria-label="Filter accounts"
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
      />
      <Async state={state}>
        {(rows) => (
          <table>
            <thead>
              <tr>
                <th>Account</th>
                <th className="num">Lines</th>
                <th className="num">Debit</th>
                <th className="num">Credit</th>
                <th className="num">Net (debit − credit)</th>
              </tr>
            </thead>
            <tbody>
              {rows
                .filter((a) => a.account.toLowerCase().includes(filter.toLowerCase()))
                .map((a) => (
                  <tr key={a.account}>
                    <td>{a.account}</td>
                    <td className="num">{count(a.lines)}</td>
                    <td className="num">{money(a.debit)}</td>
                    <td className="num">{money(a.credit)}</td>
                    <td className="num">{money(Number(a.debit) - Number(a.credit))}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        )}
      </Async>
    </section>
  );
}
