/**
 * Your team (one per person): who is in it, its join code, and the datasets shared with it. Server: `/api/team*`
 * (apps/server/src/teams, not in packages/contracts). One shared copy for the pill, the admin guard, Account and
 * Datasets: fetched once, refreshed after create, join or leave.
 */
import { useSyncExternalStore } from "react";
import { z } from "zod";
import { api } from "./api.ts";

export const Team = z.object({
  team_id: z.string(),
  name: z.string(),
  code: z.string(),
  /** The member who joined first (the creator, until they leave). */
  owner_email: z.string(),
  created_at: z.string(),
  /** In the order they joined. Members are people by email: accounts differ from server to server, teams do not. */
  members: z.array(z.object({ email: z.string(), name: z.string(), joined_at: z.string(), owner: z.boolean() })),
});
export type Team = z.infer<typeof Team>;
export const TeamResponse = z.object({ team: Team.nullable() });

const Check = z.object({ level: z.enum(["ok", "warn", "error"]), text: z.string() });
export const TeamDataset = z.object({
  dataset_id: z.string(),
  name: z.string(),
  created_at: z.string(),
  created_by: z.object({ email: z.string(), name: z.string() }),
  rows: z.number(),
  tables: z.number(),
  documents: z.number(),
  bytes: z.number(),
  sources: z.array(z.object({ name: z.string(), size: z.number(), kind: z.string() })),
  checks: z.array(Check),
});
export type TeamDataset = z.infer<typeof TeamDataset>;
export const TeamDatasetsResponse = z.object({ datasets: z.array(TeamDataset) });
export const TeamDatasetResponse = z.object({ dataset: TeamDataset });

/** `undefined` while the first answer is on its way; `null` = in no team. */
type State = Team | null | undefined;
let state: State;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function setTeam(team: Team | null) {
  state = team;
  emit();
}

/** Team membership is by email, whatever the case it was typed in. */
export const sameEmail = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** On logout: the next person to sign in in this tab must not see this team. */
export function forgetTeam() {
  state = undefined;
  emit();
}

/** Re-reads the team from the server (after a change made elsewhere, or a failed first read). */
export function refreshTeam(): Promise<void> {
  loading ??= api("/api/team", TeamResponse)
    .then(
      (r) => setTeam(r.team),
      () => setTeam(null),
    )
    .finally(() => (loading = null));
  return loading;
}

export function useTeam(): State {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      if (state === undefined) void refreshTeam();
      return () => listeners.delete(l);
    },
    () => state,
  );
}
