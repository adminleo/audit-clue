import { Link, useParams } from "react-router";
import { z } from "zod";
import { ExpenseReview } from "@audit-clue/contracts";
import { useApi } from "../api.ts";
import { DraftCheck } from "../components/DraftCheck.tsx";
import { Async } from "../Layout.tsx";

const Reviews = z.array(ExpenseReview);
type Review = z.infer<typeof Reviews>[number];

const money = (value: number, currency: string) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency }).format(value);
const reviewPath = (id: string) => `/app/reviews/${encodeURIComponent(id)}`;

/** Link evidence back to its ledger entry, person case file, and saved draft. */
export function RelatedReviews({ personId, txId, draftId }: { personId?: string; txId?: string; draftId?: string }) {
  const { data } = useApi("/api/reviews", Reviews);
  const matches = data?.filter(
    (r) =>
      r.tx_id === txId ||
      r.draft.draft_id === draftId ||
      (!!personId && (r.claimant.person_id === personId || r.approver.person_id === personId)),
  );
  if (!matches?.length) return null;
  return (
    <div className="my-4 flex flex-wrap gap-3">
      {matches.map((r) => (
        <Link
          key={r.tx_id}
          to={reviewPath(r.tx_id)}
          className="rounded-lg border border-line-2 bg-panel px-3 py-2 text-[13px]"
        >
          Review {r.claim_number} · {money(r.difference, r.currency)} difference →
        </Link>
      ))}
    </div>
  );
}

function SourceCard({ title, amount, id }: { title: string; amount: string; id: string }) {
  return (
    <div className="min-w-0 rounded-xl border border-line bg-panel">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
        <div>
          <p className="text-[13px] text-muted">{title}</p>
          <strong className="num text-[22px]">{amount}</strong>
        </div>
        <Link className="text-[13px]" to={`/app/doc/${encodeURIComponent(id)}`}>
          Open original →
        </Link>
      </div>
      <iframe
        sandbox=""
        className="h-64 w-full rounded-b-xl border-t border-line bg-white"
        title={title}
        src={`/api/documents/${encodeURIComponent(id)}/raw`}
      />
    </div>
  );
}

function CaseDetail({ review: r }: { review: Review }) {
  return (
    <>
      <Link to="/app/reviews" className="text-[13px]">
        ← Evidence reviews
      </Link>
      <h1 className="mt-3">Expense claim {r.claim_number}</h1>
      <Link className="num text-[13px]" to={`/app/entry/${r.tx_id}`}>
        {r.tx_id}
      </Link>
      <div className="mt-5 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-line bg-panel p-5">
        <div>
          <p className="text-muted">Claim less receipt</p>
          <strong className="num text-[30px] text-refutes">{money(r.difference, r.currency)}</strong>
        </div>
        <dl className="grid gap-x-10 gap-y-2 sm:grid-cols-2">
          <div>
            <dt className="text-[12px] text-muted">Claimant</dt>
            <dd>
              <Link to={`/app/person/${r.claimant.person_id}`}>{r.claimant.name}</Link>
            </dd>
          </div>
          <div>
            <dt className="text-[12px] text-muted">Approved by</dt>
            <dd>
              {r.approver.person_id ? (
                <Link to={`/app/person/${r.approver.person_id}`}>{r.approver.name}</Link>
              ) : (
                r.approver.name
              )}
            </dd>
          </div>
        </dl>
      </div>
      <h2>Source comparison</h2>
      <div className="grid gap-4 xl:grid-cols-2">
        <SourceCard title="Employee claim" amount={r.claim_quote} id={r.claim_doc_id} />
        <SourceCard title="Merchant receipt" amount={r.receipt_quote} id={r.receipt_doc_id} />
      </div>
      <h2>Attribution and citations</h2>
      <p className="mb-3 text-muted">
        Check the amounts, each person's role, and any explanation for the difference before recording a conclusion.
      </p>
      <DraftCheck
        draft={r.draft}
        documentLabels={{ [r.claim_doc_id]: "Claim form", [r.receipt_doc_id]: "Merchant receipt" }}
      />
      <p className="mt-5 text-[14px]">
        <Link to={`/app/report/accusations/${encodeURIComponent(r.draft.draft_id)}`} className="font-medium">
          Next: the accusation and Freigeben →
        </Link>
      </p>
    </>
  );
}

export function ExpenseReviews() {
  const { txId } = useParams();
  const state = useApi("/api/reviews", Reviews);
  return (
    <Async state={state}>
      {(cases) => {
        if (txId) {
          const selected = cases.find((r) => r.tx_id === txId);
          return selected ? (
            <CaseDetail key={txId} review={selected} />
          ) : (
            <>
              <h1>Evidence review unavailable</h1>
              <Link to="/app/reviews">View available reviews</Link>
            </>
          );
        }
        return (
          <>
            <h1>Evidence reviews</h1>
            <p className="mt-1 text-muted">
              Expense claims with a difference between the claimed amount and a cached merchant receipt.
            </p>
            {cases.length ? (
              <div className="mt-5 overflow-x-auto">
                <table>
                  <thead>
                    <tr>
                      <th>Expense claim</th>
                      <th>Claimant</th>
                      <th>Claimed</th>
                      <th>Receipt</th>
                      <th>Difference</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cases.map((r) => (
                      <tr key={r.tx_id}>
                        <td>
                          <Link className="font-semibold" to={reviewPath(r.tx_id)}>
                            {r.claim_number} →
                          </Link>
                          <p className="num text-[11px] text-muted">{r.tx_id}</p>
                        </td>
                        <td>{r.claimant.name}</td>
                        <td className="num">{money(r.claimed, r.currency)}</td>
                        <td className="num">{money(r.receipted, r.currency)}</td>
                        <td className="num font-semibold text-refutes">{money(r.difference, r.currency)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="mt-5 rounded-lg border border-line bg-panel p-4">
                No comparable claim and receipt pairs are available. <Link to="/app/planner">Open request planner</Link>
              </p>
            )}
          </>
        );
      }}
    </Async>
  );
}
