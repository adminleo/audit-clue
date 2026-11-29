/**
 * The workbench with no dataset open. On production (or preview) with a configured challenge dataset (`final` or
 * `practice`), it opens the server's challenge dataset by itself; otherwise the newest team-shared dataset opens, or
 * this offers opening the configured challenge dataset / uploading on Datasets.
 */
import { useEffect } from "react";
import { Link } from "react-router";
import { challengeDatasetLabel, openDataset, teamDatasetKey, useConfiguredDataset } from "../dataset.ts";
import { useSharedDatasets } from "../datasets/team.ts";
import { useTeam } from "../team.ts";
import { PAGE } from "../page.ts";
import { Btn, ErrorLine, PageWorking } from "./ui.tsx";

export function NoDataset() {
  const team = useTeam();
  const shared = useSharedDatasets();
  const configured = useConfiguredDataset();
  const newest = shared.list?.[0];
  const challenge = configured.data?.challenge ? configured.data.dataset : null;
  const preferChallenge = Boolean(challenge && (configured.data?.env === "production" || configured.data?.preview));
  const autoTarget = preferChallenge ? challenge : newest ? teamDatasetKey(newest.dataset_id) : null;
  const waiting = configured.loading || (!preferChallenge && shared.list === undefined);

  useEffect(() => {
    if (autoTarget) openDataset(autoTarget);
  }, [autoTarget]);

  if (shared.error && !challenge) return <ErrorLine error={`Could not load your team's datasets. ${shared.error}`} />;
  if (waiting || autoTarget) return <PageWorking>Opening dataset…</PageWorking>;
  return (
    <div className={PAGE}>
      <h1 className="text-[26px] font-semibold tracking-[-0.02em]">No dataset yet</h1>
      <p className="mt-2 max-w-[60ch] text-[14px] text-ink-2">
        {team
          ? `The Analyst works on datasets shared with ${team.name}${challenge ? ` or the server's configured ${challengeDatasetLabel(challenge)} dataset` : ""}. On the Datasets page, bring in a company's ledger and records, or share one you saved on this device.`
          : challenge
            ? `Open the server's configured ${challengeDatasetLabel(challenge)} dataset, or configure ClickHouse to share team datasets.`
            : "The Analyst works on datasets shared with your team, and this server has no ClickHouse to share them with."}
      </p>
      <div className="mt-5 flex flex-wrap items-center gap-3 text-[14px]">
        {challenge && (
          <Btn kind="primary" onClick={() => openDataset(challenge)}>
            Open {challengeDatasetLabel(challenge)}
          </Btn>
        )}
        {team && (
          <Link
            to="/app/datasets"
            className={
              challenge
                ? "inline-block rounded-md border border-line-2 bg-panel px-3.5 py-2 font-medium text-ink hover:border-ink-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                : "inline-block rounded-md bg-accent px-3.5 py-2 font-medium text-white hover:bg-[#1d3cb3] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            }
          >
            Go to Datasets
          </Link>
        )}
      </div>
    </div>
  );
}
