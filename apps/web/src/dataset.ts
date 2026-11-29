/**
 * The dataset the Analyst works on: a challenge dataset configured on the server (`practice` or `final`), or a dataset
 * shared with the team, opened as `local-team-<dataset_id>` (apps/server/src/teams/open.ts). It lives in the
 * `audit_clue_dataset` cookie, so every request of this browser carries it (API calls, and the originals the pages
 * show in frames and images); the server checks team membership for `local-team-*` and falls back to its configured
 * dataset (`AUDIT_CLUE_DATASET`) otherwise.
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import { type ConfiguredDataset, ConfiguredDatasetResponse } from "@audit-clue/contracts";

const COOKIE = "audit_clue_dataset";
const TEAM_PREFIX = "local-team-";

/** The workbench name of a shared dataset. */
export const teamDatasetKey = (datasetId: string) => `${TEAM_PREFIX}${datasetId}`;

/** True when `dataset` is a challenge dataset (`practice` or `final`) rather than a team-shared dataset. */
export const isChallengeDataset = (dataset: string | null | undefined): dataset is "practice" | "final" =>
  dataset === "practice" || dataset === "final";

/** Human label for a challenge dataset in the Analyst picker. */
export const challengeDatasetLabel = (dataset: string) =>
  dataset === "final" ? "Final" : dataset === "practice" ? "Practice" : dataset;

function read(): string | null {
  if (typeof document === "undefined") return null;
  const v = document.cookie
    .split("; ")
    .find((c) => c.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1);
  const value = v ? decodeURIComponent(v) : null;
  return value && (value.startsWith(TEAM_PREFIX) || isChallengeDataset(value)) ? value : null;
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

let cachedConfigured: ConfiguredDataset | null = null;
let inflightConfigured: Promise<ConfiguredDataset | null> | null = null;

function fetchConfiguredDataset(): Promise<ConfiguredDataset | null> {
  if (cachedConfigured) return Promise.resolve(cachedConfigured);
  inflightConfigured ??= fetch("/api/datasets/configured")
    .then((res) => (res.ok ? res.json() : null))
    .then((body) => {
      const parsed = ConfiguredDatasetResponse.safeParse(body);
      cachedConfigured = parsed.success ? parsed.data : null;
      return cachedConfigured;
    })
    .catch(() => null)
    .finally(() => {
      inflightConfigured = null;
    });
  return inflightConfigured;
}

/** Lightweight metadata for the server's configured dataset (`AUDIT_CLUE_DATASET`), cached per session. */
export function useConfiguredDataset(): { data: ConfiguredDataset | null; loading: boolean } {
  const [state, setState] = useState<{ data: ConfiguredDataset | null; loading: boolean }>(() => ({
    data: cachedConfigured,
    loading: cachedConfigured === null,
  }));
  useEffect(() => {
    if (cachedConfigured) return;
    let live = true;
    void fetchConfiguredDataset().then((data) => {
      if (live) setState({ data, loading: false });
    });
    return () => {
      live = false;
    };
  }, []);
  return state;
}
