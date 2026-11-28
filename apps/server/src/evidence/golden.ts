/**
 * Replay of our real Practice accusations through the proof check. Reads state/{dataset}/golden/ (gitignored):
 * accusations.json (GET /api/{dataset}/accuse, carries the API's correct/false) and docs/<document_id>__<file>.
 * The repo is public, so documents and the answer key never leave state/. Spends no units, accuses nobody.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Config } from "../config.ts";
import type { Db } from "../db.ts";
import { buildEvidence } from "./build.ts";
import { readBundle } from "./index.ts";
import { loadDirectory, loadEntryOwners, loadPayments } from "./master.ts";
import { checkProof, type ProofVerdict } from "./proof.ts";
import type { DocRef } from "./types.ts";

type Accusation = {
  name: string;
  employee_id?: string | null;
  correct: boolean | null;
  transaction_ids: string[];
  document_ids: string[];
  reasoning: string;
};

export type GoldenRow = {
  name: string;
  correct: boolean | null;
  verdict: ProofVerdict;
  /** What the accusation said and cited, for a second reader (eval/llm-review.ts). */
  reasoning: string;
  transaction_ids: string[];
  documents: { document_id: string; filename: string; text: string }[];
};

export const goldenDir = (cfg: Config) => join(cfg.stateDir, "golden");

export async function replayGolden(cfg: Config, db: Db): Promise<GoldenRow[]> {
  const dir = goldenDir(cfg);
  const docDir = join(dir, "docs");
  if (!existsSync(join(dir, "accusations.json")) || !existsSync(docDir)) return [];
  const files = readdirSync(docDir);
  const { accusations } = JSON.parse(readFileSync(join(dir, "accusations.json"), "utf8")) as {
    accusations: Accusation[];
  };
  const directory = await loadDirectory(db);
  const delegations = new Map<string, [string, string][]>();
  if (await db.hasTable("delegations"))
    for (const d of await db.rows<{ to: string; valid_from: string; valid_to: string }>(
      "SELECT `to`, valid_from, valid_to FROM delegations",
    )) {
      const p = d.to.match(/\((p-\d+)\)/)?.[1];
      if (p) delegations.set(p, [...(delegations.get(p) ?? []), [d.valid_from, d.valid_to]]);
    }
  const rows: GoldenRow[] = [];
  for (const a of accusations) {
    const refs: DocRef[] = a.document_ids.flatMap((id) => {
      const f = files.find((x) => x.startsWith(`${id}__`));
      return f
        ? [
            {
              source: "pbc" as const,
              document_id: id,
              zip_path: null,
              filename: f.slice(id.length + 2),
              content_type: "",
              local_path: join(docDir, f),
              tx_ids: a.transaction_ids,
              lead_id: null,
            },
          ]
        : [];
    });
    const { docs } = await readBundle(refs, { roots: [docDir] });
    const built = buildEvidence(docs, {
      dataset: cfg.dataset,
      directory,
      payments: await loadPayments(db, docs),
      entryOwners: await loadEntryOwners(db, docs),
    });
    const id = a.employee_id ?? "";
    const person =
      directory.persons.find((p) => p.person_id === id)?.person_id ??
      directory.persons.find((p) => p.name === a.name)?.person_id ??
      id;
    const dates = await db.rows<{ tx_id: string; d: string }>(
      "SELECT tx_id, toString(min(posting_date)) AS d FROM ledger WHERE tx_id IN {t:Array(String)} GROUP BY tx_id",
      { t: a.transaction_ids },
    );
    const verdict = checkProof(
      { person_id: person, transaction_ids: a.transaction_ids, document_ids: a.document_ids, reasoning: a.reasoning },
      built,
      {
        received: new Set(files.map((f) => f.split("__")[0]!)),
        docText: new Map(docs.map((d) => [d.ref.document_id!, d.text])),
        entryDate: new Map(dates.map((r) => [r.tx_id, r.d])),
        delegations,
      },
    );
    rows.push({
      name: a.name,
      correct: a.correct,
      verdict,
      reasoning: a.reasoning,
      transaction_ids: a.transaction_ids,
      documents: docs.map((d) => ({ document_id: d.ref.document_id!, filename: d.ref.filename, text: d.text })),
    });
  }
  return rows;
}
