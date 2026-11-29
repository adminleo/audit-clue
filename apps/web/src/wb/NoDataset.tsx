/**
 * The workbench with no dataset open. There is no built-in dataset: the Analyst works only on a dataset shared with
 * your team (Datasets tab). When the team has one, the newest opens by itself; otherwise this says how to get one.
 */
import { useEffect } from "react";
import { Link } from "react-router";
import { openDataset, teamDatasetKey } from "../dataset.ts";
import { useSharedDatasets } from "../datasets/team.ts";
import { useTeam } from "../team.ts";
import { PAGE } from "../page.ts";
import { ErrorLine, PageWorking } from "./ui.tsx";

export function NoDataset() {
  const team = useTeam();
  const shared = useSharedDatasets();
  const newest = shared.list?.[0];
  useEffect(() => {
    if (newest) openDataset(teamDatasetKey(newest.dataset_id));
  }, [newest]);

  if (shared.error) return <ErrorLine error={`Could not load your team's datasets. ${shared.error}`} />;
  if (!shared.list || newest) return <PageWorking>Opening your team's dataset…</PageWorking>;
  return (
    <div className={PAGE}>
      <h1 className="text-[26px] font-semibold tracking-[-0.02em]">No dataset yet</h1>
      <p className="mt-2 max-w-[60ch] text-[14px] text-ink-2">
        {team
          ? `The Analyst works on a dataset shared with ${team.name}. Bring in a company's ledger and records on the Datasets page and share them with the team.`
          : "The Analyst works on a dataset shared with your team. Join or create a team on your Account page, then bring in a company's ledger and records on the Datasets page."}
      </p>
      <p className="mt-5 flex flex-wrap gap-3 text-[14px]">
        <Link
          to="/app/datasets"
          className="rounded-md bg-accent px-3.5 py-2 font-medium text-white hover:bg-[#1d3cb3] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          Go to Datasets
        </Link>
        {!team && (
          <Link
            to="/app/account"
            className="rounded-md border border-line-2 px-3.5 py-2 font-medium text-ink hover:border-ink-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            Your team
          </Link>
        )}
      </p>
    </div>
  );
}
