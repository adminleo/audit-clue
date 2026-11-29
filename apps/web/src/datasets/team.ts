/**
 * Datasets shared with your team: the processed result goes to the server (`POST /api/team/datasets`), which stores it
 * in ClickHouse for everyone in the team. The ledger travels as the gzip CSV the reader already made; nothing is
 * re-encoded. The upload reports its progress (XHR: `fetch` cannot report a request body's progress).
 */
import { useEffect, useState } from "react";
import { api } from "../api.ts";
import { TeamDatasetResponse, type TeamDataset, TeamDatasetsResponse, useTeam } from "../team.ts";
import type { StoredDataset } from "./protocol.ts";

export type Draft = Omit<StoredDataset, "id" | "createdAt">;

export function listTeamDatasets(): Promise<TeamDataset[]> {
  return api("/api/team/datasets", TeamDatasetsResponse).then((r) => r.datasets);
}

/**
 * Your team's shared datasets, newest first: `undefined` while loading, `[]` when you are in no team (or this server
 * has no ClickHouse). The Analyst can open only these.
 */
export function useSharedDatasets(): { list: TeamDataset[] | undefined; error?: string } {
  const team = useTeam();
  const teamId = team?.team_id;
  const [state, setState] = useState<{ list?: TeamDataset[]; error?: string; team?: string }>({});
  useEffect(() => {
    if (!teamId) return;
    let live = true;
    listTeamDatasets().then(
      (list) => live && setState({ list, team: teamId }),
      (e: Error) => live && setState({ error: e.message, team: teamId }),
    );
    return () => {
      live = false;
    };
  }, [teamId]);
  if (team === undefined) return { list: undefined };
  if (team === null) return { list: [] };
  return state.team === teamId ? { list: state.list, error: state.error } : { list: undefined };
}

export async function deleteTeamDataset(id: string): Promise<void> {
  const res = await fetch(`/api/team/datasets/${encodeURIComponent(id)}`, { method: "DELETE" });
  if (!res.ok)
    throw new Error(((await res.json().catch(() => null)) as { error?: string })?.error ?? `HTTP ${res.status}`);
}

/** Sends one dataset; `onProgress` gets the share of the body sent (0–1). Resolves once the server stored all of it. */
export function shareDataset(d: Draft, onProgress: (sent: number) => void, signal?: AbortSignal): Promise<TeamDataset> {
  const form = new FormData();
  form.set(
    "meta",
    JSON.stringify({
      name: d.name,
      sources: d.sources,
      ledger: d.ledger
        ? {
            sourceColumns: d.ledger.sourceColumns,
            columns: d.ledger.columns,
            roles: d.ledger.roles ?? {},
            stats: d.ledger.stats,
            checks: d.ledger.checks,
          }
        : null,
      checks: d.checks,
      skipped: d.skipped,
    }),
  );
  if (d.ledger) form.set("ledger", d.ledger.csv, "ledger.csv.gz");
  form.set("tables", JSON.stringify(d.tables));
  form.set("documents", JSON.stringify(d.documents));

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/team/datasets");
    xhr.responseType = "json";
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      const body = xhr.response as { error?: string } | null;
      if (xhr.status < 200 || xhr.status >= 300)
        return reject(new Error(body?.error ?? `The server answered ${xhr.status}.`));
      try {
        resolve(TeamDatasetResponse.parse(body).dataset);
      } catch (e) {
        reject(e as Error);
      }
    };
    xhr.onerror = () => reject(new Error("The upload did not reach the server; check the connection and try again."));
    xhr.onabort = () => reject(new DOMException("Stopped", "AbortError"));
    signal?.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(form);
  });
}
