/** /api/graph/*: the stored graph for the web app and the read-only LLM tools. Responses follow the Graph contract. */
import type { Graph, Lead } from "@audit-clue/contracts";
import type { Db } from "../db.ts";
import { clusters, neighbourhood, path, sharedNodes, type View } from "./queries.ts";

/** A stored view as the Graph contract. */
export function toServed(view: View): Graph {
  return {
    nodes: view.nodes,
    edges: view.edges.map((e) => ({
      ...e,
      evidence_id: null,
      tx_id: e.tx_ids[0] ?? null,
    })),
  };
}

type GraphCtx = { db: Db; leads: () => Lead[] };
type Req = Request & { params: Record<string, string> };

const notFound = (message: string) => Response.json({ error: message }, { status: 404 });

/** Route table to spread into the server's routes; `context` resolves the dataset's db and leads per request. */
export function graphRoutes(context: (req: Request) => Promise<GraphCtx>) {
  const node = async (req: Req, focus: string) => {
    const { db } = await context(req);
    const view = await neighbourhood(db, focus);
    return view ? Response.json(toServed(view)) : notFound(`${focus} is not in the graph`);
  };
  return {
    "/api/graph/person/:id": (req: Req) => node(req, req.params.id ?? ""),
    "/api/graph/node/:id": (req: Req) => node(req, decodeURIComponent(req.params.id ?? "")),

    "/api/graph/path": async (req: Req) => {
      const url = new URL(req.url);
      const from = url.searchParams.get("from");
      const to = url.searchParams.get("to");
      if (!from || !to) return Response.json({ error: "from and to are required" }, { status: 400 });
      const found = await path((await context(req)).db, from, to);
      return found ? Response.json(toServed(found)) : notFound(`no link between ${from} and ${to}`);
    },

    "/api/graph/shared": async (req: Req) => {
      const shared = await sharedNodes((await context(req)).db);
      return Response.json(shared.map((s) => ({ ...s, edges: toServed({ nodes: [], edges: s.edges }).edges })));
    },

    "/api/graph/clusters": async (req: Req) => {
      const { db, leads } = await context(req);
      const found = await clusters(
        db,
        leads().map((l) => l.person_id),
      );
      return Response.json(found.map((c) => ({ person_ids: c.person_ids, graph: toServed(c.graph) })));
    },
  };
}
