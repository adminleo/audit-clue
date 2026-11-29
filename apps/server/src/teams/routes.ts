/**
 * Teams and their datasets (`/api/team*`). Every route needs a logged-in user (app.ts wraps them in `protect`) and
 * ClickHouse Cloud: teams (teams.ts) and datasets (datasets.ts) both live there, shared by every local server, and
 * members are identified by email. The auth SQLite is only used for its sign-in log.
 */
import { z } from "zod";
import type { RouteValue } from "../api/app.ts";
import { SlidingWindow } from "../auth/limits.ts";
import { AuthError } from "../auth/routes.ts";
import type { AuthStore } from "../auth/store.ts";
import type { Cloud } from "../cloud.ts";
import { datasetUploader, deleteDataset, listDatasets, parseUpload, storeDataset } from "./datasets.ts";
import { createTeam, ensureTeam, joinTeam, leaveTeam, type Team, type Who } from "./teams.ts";

/** Wrong join codes per person before the 429; the code is the only secret that lets someone into a team. */
export const JOIN_LIMIT = { limit: 10, windowMs: 60 * 60 * 1000 };

type Req = Request & { params: Record<string, string> };
type Account = { user_id: string; name: string; email: string };

const CreateBody = z.object({
  name: z
    .string("Give the team a name.")
    .trim()
    .min(2, "A team name needs at least 2 characters.")
    .max(60, "A team name can have at most 60 characters."),
});
const JoinBody = z.object({ code: z.string("Enter the team code.").max(64, "That is not a team code.") });

async function readBody<S extends z.ZodType>(req: Request, schema: S): Promise<z.infer<S>> {
  const json: unknown = await req.json().catch(() => {
    throw new AuthError(400, "Send the request body as JSON.");
  });
  const parsed = schema.safeParse(json);
  if (!parsed.success) throw new AuthError(400, parsed.error.issues[0]?.message ?? "The request is not valid.");
  return parsed.data;
}

/** The parts of a parsed multipart body the upload reads: a plain value, or a file part. */
type FilePart = { text(): Promise<string>; arrayBuffer(): Promise<ArrayBuffer> };
type Form = { get(name: string): string | FilePart | null };

/** A multipart field as text, whether the browser sent it as a plain value or as a file part. */
async function fieldText(form: Form, name: string): Promise<string | null> {
  const value = form.get(name);
  return value === null ? null : typeof value === "string" ? value : await value.text();
}

export function teamRoutes(
  store: AuthStore,
  cloud: Cloud | null,
  requireUser: (req: Request) => Account,
): Record<string, RouteValue> {
  const wrongCodes = new SlidingWindow(JOIN_LIMIT.limit, JOIN_LIMIT.windowMs);

  /** The logged-in user as the teams know them (by email); 503 when this server has no ClickHouse. */
  function session(req: Request) {
    const user = requireUser(req);
    if (!cloud) throw new AuthError(503, "Teams need ClickHouse; it is not configured on this server.");
    const who: Who = { email: user.email.trim().toLowerCase(), name: user.name };
    const log = (event: string, detail: string | null = null) => store.log(user.user_id, who.email, event, detail);
    return { cloud, who, log };
  }

  // One personal-team creation at a time per person on this server: the page asks for the team from several places.
  const making = new Map<string, Promise<Team>>();

  /** Your team; someone in none gets a personal one ("Ann Lee's team"), so there is always a team to share with. */
  function needTeam(c: Cloud, who: Who, log: (event: string, detail?: string | null) => void): Promise<Team> {
    let p = making.get(who.email);
    if (!p) {
      p = ensureTeam(c, who).then(({ team, created }) => {
        if (created) log("team_created", `team=${team.team_id} personal`);
        return team;
      });
      void p.finally(() => making.delete(who.email)).catch(() => undefined);
      making.set(who.email, p);
    }
    return p;
  }

  return {
    "/api/team": {
      GET: async (req: Req) => {
        const { cloud: c, who, log } = session(req);
        return Response.json({ team: await needTeam(c, who, log) });
      },

      POST: async (req: Req) => {
        const { cloud: c, who, log } = session(req);
        const { name } = await readBody(req, CreateBody);
        const made = await createTeam(c, who, name);
        if ("refused" in made)
          throw new AuthError(409, "Your team has other members. Leave it before you create another.");
        log("team_created", `team=${made.team.team_id}`);
        return Response.json({ team: made.team }, { status: 201 });
      },
    },

    "/api/team/join": {
      POST: async (req: Req) => {
        const { cloud: c, who, log } = session(req);
        if (wrongCodes.blocked(who.email)) {
          log("team_join_limited");
          throw new AuthError(429, "Too many wrong team codes. Try again later.");
        }
        const { code } = await readBody(req, JoinBody);
        const joined = await joinTeam(c, who, code);
        if ("team" in joined) {
          log("team_joined", `team=${joined.team.team_id}`);
          return Response.json({ team: joined.team });
        }
        if (joined.refused === "in_team")
          throw new AuthError(409, "Your team has other members. Leave it before you join another.");
        wrongCodes.hit(who.email);
        log("team_join_failed");
        throw new AuthError(404, "No team has this code.");
      },
    },

    "/api/team/leave": {
      POST: async (req: Req) => {
        const { cloud: c, who, log } = session(req);
        // The last member leaving dissolves the team: its datasets go first, so a failure leaves them still a member.
        const left = await leaveTeam(c, who.email);
        if (left?.dissolved) {
          log("team_data_deleted", `team=${left.team_id}`);
          log("team_dissolved", `team=${left.team_id}`);
        } else if (left) {
          log("team_left", `team=${left.team_id}`);
          if (left.owner_changed) log("team_owner_changed", `team=${left.team_id} to=${left.owner_email}`);
        }
        // Nobody is without a team: the leaver is back in a personal one.
        return Response.json({ team: await needTeam(c, who, log) });
      },
    },

    "/api/team/datasets": {
      GET: async (req: Req) => {
        const { cloud: c, who, log } = session(req);
        const team = await needTeam(c, who, log);
        return Response.json({ datasets: await listDatasets(c, team.team_id) });
      },

      POST: async (req: Req) => {
        const { cloud: c, who, log } = session(req);
        const team = await needTeam(c, who, log);
        const form = await req.formData().catch(() => {
          throw new AuthError(400, "Send the dataset as multipart/form-data.");
        });
        const meta = await fieldText(form, "meta");
        if (meta === null) throw new AuthError(400, "The meta field is missing.");
        const file = form.get("ledger");
        if (typeof file === "string") throw new AuthError(400, "The ledger must be sent as a file.");
        const bytes = file ? new Uint8Array(await file.arrayBuffer()) : null;
        const upload = parseUpload({
          meta,
          tables: (await fieldText(form, "tables")) ?? "[]",
          documents: (await fieldText(form, "documents")) ?? "[]",
          ledger: bytes?.length ? bytes : null,
        });
        try {
          const dataset = await storeDataset(c, { teamId: team.team_id, user: who, upload });
          log("team_dataset_added", `team=${team.team_id} dataset=${dataset.dataset_id}`);
          return Response.json({ dataset }, { status: 201 });
        } catch (err) {
          log("team_dataset_failed", `team=${team.team_id}`);
          throw err;
        }
      },
    },

    "/api/team/datasets/:dataset_id": {
      DELETE: async (req: Req) => {
        const { cloud: c, who, log } = session(req);
        const team = await needTeam(c, who, log);
        const datasetId = req.params.dataset_id ?? "";
        const uploader = await datasetUploader(c, team.team_id, datasetId);
        if (uploader === null) throw new AuthError(404, "Your team has no such dataset.");
        if (uploader !== who.email && team.owner_email !== who.email)
          throw new AuthError(403, "Only the person who uploaded a dataset or the team owner can delete it.");
        await deleteDataset(c, team.team_id, datasetId);
        log("team_dataset_deleted", `team=${team.team_id} dataset=${datasetId}`);
        return Response.json({ ok: true });
      },
    },
  };
}
