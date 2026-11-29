/**
 * The dataset the Analyst works on: null = the server's configured one (Practice or Final), otherwise a dataset
 * shared with the team, opened as `local-team-<dataset_id>` (apps/server/src/teams/open.ts). It lives in the
 * `audit_clue_dataset` cookie, so every request of this browser carries it (API calls, and the originals the pages
 * show in frames and images); the server checks the team on each one.
 */
import { useSyncExternalStore } from "react";

const COOKIE = "audit_clue_dataset";
const TEAM_PREFIX = "local-team-";

/** The workbench name of a shared dataset. */
export const teamDatasetKey = (datasetId: string) => `${TEAM_PREFIX}${datasetId}`;

function read(): string | null {
  if (typeof document === "undefined") return null;
  const v = document.cookie
    .split("; ")
    .find((c) => c.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1);
  const value = v ? decodeURIComponent(v) : null;
  return value?.startsWith(TEAM_PREFIX) ? value : null;
}

let current = read();
const listeners = new Set<() => void>();

export function openDataset(dataset: string | null) {
  if (dataset === current) return;
  current = dataset;
  document.cookie = dataset
    ? `${COOKIE}=${encodeURIComponent(dataset)}; Path=/; SameSite=Strict; Max-Age=31536000`
    : `${COOKIE}=; Path=/; SameSite=Strict; Max-Age=0`;
  listeners.forEach((l) => l());
}

export function useOpenDataset(): string | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
    () => null,
  );
}
