import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FigureRequest } from "@audit-clue/contracts";
import { loadConfig } from "../config.ts";
import { EspressoClient } from "./client.ts";
import { FigureStore } from "./figures.ts";

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 10 10"></svg>';

/** A fake Espresso that answers with `replies` in order, then SVGs. */
function make(replies: Response[] = []) {
  const bodies: unknown[] = [];
  const http = (async (_url: string, init: RequestInit) => {
    bodies.push(JSON.parse(init.body as string));
    return replies.shift() ?? Response.json({ choices: [{ message: { content: SVG } }] });
  }) as typeof fetch;
  const cfg = loadConfig("practice", {}, mkdtempSync(join(tmpdir(), "espresso-")));
  return { store: new FigureStore(cfg, new EspressoClient("k", "http://e", http)), bodies };
}

async function settle(store: FigureStore, id: string) {
  return (await store.settled(id))!;
}

const request = FigureRequest.parse({ request: "bar chart of votes: Yes 412, No 288" });

test("the same request is drawn once; fresh draws again", async () => {
  const { store, bodies } = make();
  const first = await settle(store, store.draw(request).figure_id);
  expect(first.status).toBe("done");
  expect(store.draw(request).figure_id).toBe(first.figure_id);
  const again = await settle(store, store.draw({ ...request, fresh: true }).figure_id);
  expect(again.figure_id).not.toBe(first.figure_id);
  expect(bodies).toHaveLength(2);
});

test("a 429 waits and retries; a failure is shown but never reused", async () => {
  const limited = new Response(null, { status: 429, headers: { "Retry-After": "0" } });
  const failed = Response.json({ error: { code: "generation_failed", message: "Send it again." } }, { status: 502 });
  const { store, bodies } = make([limited, failed]);
  const broken = await settle(store, store.draw(request).figure_id);
  expect(broken.status).toBe("error");
  expect(broken.error).toEqual({ status: 502, code: "generation_failed", message: "Send it again." });
  const retried = await settle(store, store.draw(request).figure_id);
  expect(retried.status).toBe("done");
  expect(bodies).toHaveLength(3);
});

test("figure ids are checked before they touch the file system", () => {
  const { store } = make();
  expect(() => store.svgPath("../../.env")).toThrow();
});
