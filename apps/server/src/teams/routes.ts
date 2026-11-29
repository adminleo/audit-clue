/**
 * Teams and their datasets (`/api/team*`). Every route needs a logged-in user (app.ts wraps them in `protect`).
 * Teams live in the auth SQLite (auth/store.ts); the datasets live in ClickHouse Cloud (datasets.ts).
 */
import { z } from "zod";
import type { RouteValue } from "../api/app.ts";
import { SlidingWindow } from "../auth/limits.ts";
import { AuthError } from "../auth/routes.ts";
import type { AuthStore, Team } from "../auth/store.ts";
import type { Cloud } from "../cloud.ts";
import { datasetUploader, deleteDataset, deleteTeamData, listDatasets, parseUpload, storeDataset } from "./datasets.ts";

/** Wrong join codes per user before the 429; the code is the only secret that lets someone into a team. */
export const JOIN_LIMIT = { limit: 10, windowMs: 60 * 60 * 1000 };

type Req = Request & { params: Record<string, string> };
type Who = { user_id: string; name: string; email: string };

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
  requireUser: (req: Request) => Who,
): Record<string, RouteValue> {
  const wrongCodes = new SlidingWindow(JOIN_LIMIT.limit, JOIN_LIMIT.windowMs);

  const needTeam = (user: Who): Team => {
    const team = store.teamOf(user.user_id);
    if (!team) throw new AuthError(403, "Join a team first.");
    return team;
  };
  const needCloud = (): Cloud => {
    if (!cloud) throw new AuthError(503, "Team datasets need ClickHouse Cloud, which is not set up on this server.");
    return cloud;
  };

  return {
    "/api/team": {
      GET: (req: Req) => Response.json({ team: store.teamOf(requireUser(req).user_id) }),

      POST: async (req: Req) => {
        const user = requireUser(req);
        const { name } = await readBody(req, CreateBody);
        const made = store.createTeam(user.user_id, name);
        if ("refused" in made)
          throw new AuthError(409, "You are already in a team. Leave it before you create another.");
        return Response.json({ team: made.team }, { status: 201 });
      },
    },

    "/api/team/join": {
      POST: async (req: Req) => {
        const user = requireUser(req);
        if (wrongCodes.blocked(user.user_id)) {
          store.log(user.user_id, user.email, "team_join_limited");
          throw new AuthError(429, "Too many wrong team codes. Try again later.");
        }
        const { code } = await readBody(req, JoinBody);
        const joined = store.joinTeam(user.user_id, code);
        if ("team" in joined) return Response.json({ team: joined.team });
        if (joined.refused === "in_team")
          throw new AuthError(409, "You are already in a team. Leave it before you join another.");
        wrongCodes.hit(user.user_id);
        store.log(user.user_id, user.email, "team_join_failed");
        throw new AuthError(404, "No team has this code.");
      },
    },

    "/api/team/leave": {
      POST: async (req: Req) => {
        const user = requireUser(req);
        const mine = store.teamOf(user.user_id);
        if (!mine) return Response.json({ team: null });
        // The last member dissolves the team: its datasets go first, so a failure leaves everything as it was.
        if (mine.members.length === 1 && cloud) {
          await deleteTeamData(cloud, mine.team_id);
          store.log(user.user_id, user.email, "team_data_deleted", `team=${mine.team_id}`);
        }
        store.leaveTeam(user.user_id);
        return Response.json({ team: null });
      },
    },

    "/api/team/datasets": {
      GET: async (req: Req) => {
        const team = needTeam(requireUser(req));
        return Response.json({ datasets: await listDatasets(needCloud(), team.team_id) });
      },

      POST: async (req: Req) => {
        const user = requireUser(req);
        const team = needTeam(user);
        const target = needCloud();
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
          const dataset = await storeDataset(target, { teamId: team.team_id, user, upload });
          const detail = `team=${team.team_id} dataset=${dataset.dataset_id}`;
          store.log(user.user_id, user.email, "team_dataset_added", detail);
          return Response.json({ dataset }, { status: 201 });
        } catch (err) {
          store.log(user.user_id, user.email, "team_dataset_failed", `team=${team.team_id}`);
          throw err;
        }
      },
    },

    "/api/team/datasets/:dataset_id": {
      DELETE: async (req: Req) => {
        const user = requireUser(req);
        const team = needTeam(user);
        const target = needCloud();
        const datasetId = req.params.dataset_id ?? "";
        const uploader = await datasetUploader(target, team.team_id, datasetId);
        if (uploader === null) throw new AuthError(404, "Your team has no such dataset.");
        if (uploader !== user.user_id && team.owner_id !== user.user_id)
          throw new AuthError(403, "Only the person who uploaded a dataset or the team owner can delete it.");
        await deleteDataset(target, team.team_id, datasetId);
        store.log(user.user_id, user.email, "team_dataset_deleted", `team=${team.team_id} dataset=${datasetId}`);
        return Response.json({ ok: true });
      },
    },
  };
}
