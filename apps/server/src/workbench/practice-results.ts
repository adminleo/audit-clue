import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import type { AccusationDraft, PracticeResultsResponse } from "@audit-clue/contracts";
import type { Config } from "../config.ts";
import type { Db } from "../db.ts";
import { confinedPath, inside } from "../safe-path.ts";

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const Snapshot = z.object({
  dataset: z.literal("practice"),
  source: z.string().startsWith("Cortea Practice checker GET /api/practice/team"),
  ledgerSha256: digest,
  recordsSha256: digest,
  culprits: z
    .array(
      z.object({
        personId: z.string().min(1),
        employeeNo: z.string().min(1),
        explanationTags: z.array(z.string().trim().min(1).max(100)).max(6).optional(),
      }),
    )
    .min(1),
});

async function sha256(file: string) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

type Submission = Pick<
  AccusationDraft,
  "dataset" | "person_id" | "status" | "response" | "transaction_ids" | "reasoning"
>;

/** The checker confirms identities. Citations and narratives belong to the team's recorded submissions. */
export async function readPracticeResults(
  cfg: Config,
  db: Pick<Db, "rows">,
  readSubmissions: () => readonly Submission[],
): Promise<PracticeResultsResponse> {
  if (cfg.dataset !== "practice") return null;
  const snapshot = confinedPath([cfg.stateDir], inside(cfg.stateDir, "labels/verified-results.json"));
  if (!existsSync(snapshot)) return { people: [] };
  const saved = Snapshot.parse(JSON.parse(await readFile(snapshot, "utf8")));

  // A synthetic preview can share the Practice dataset name and even some staff IDs.
  const ledger = confinedPath([cfg.dataDir], inside(cfg.dataDir, "raw/ledger.csv.gz"));
  const records = confinedPath([cfg.dataDir], inside(cfg.dataDir, "raw/records.zip"));
  if (!existsSync(ledger) || !existsSync(records)) return null;
  const [ledgerHash, recordsHash] = await Promise.all([sha256(ledger), sha256(records)]);
  if (ledgerHash !== saved.ledgerSha256 || recordsHash !== saved.recordsSha256) return null;

  const ids = saved.culprits.map((c) => c.personId);
  if (new Set(ids).size !== ids.length) throw new Error("The saved Practice results repeat a person.");
  const submitted = readSubmissions().filter(
    (s) =>
      s.dataset === cfg.dataset && ids.includes(s.person_id) && s.status === "sent" && s.response?.correct === true,
  );
  const txIds = [...new Set(submitted.flatMap((s) => s.transaction_ids))];
  const [staff, entries] = await Promise.all([
    db.rows<{ person_id: string; employee_no: string; name: string; title: string }>(
      "SELECT person_id, employee_no, name, title FROM persons WHERE person_id IN {ids:Array(String)}",
      { ids },
    ),
    db.rows<{ tx_id: string; source: string }>(
      "SELECT tx_id, any(source) AS source FROM ledger WHERE tx_id IN {ids:Array(String)} GROUP BY tx_id",
      { ids: txIds },
    ),
  ]);
  const directory = new Map(staff.map((p) => [p.person_id, p]));
  const ledgerEntries = new Map(entries.map((e) => [e.tx_id, e]));
  return {
    people: saved.culprits.map((c) => {
      const p = directory.get(c.personId);
      if (!p || p.employee_no !== c.employeeNo)
        throw new Error("The Practice results do not match the loaded staff directory.");
      const submissions = submitted.filter((s) => s.person_id === p.person_id);
      const cited = [...new Set(submissions.flatMap((s) => s.transaction_ids))];
      return {
        person_id: p.person_id,
        name: p.name,
        title: p.title,
        explanation_tags: submissions.length ? [...new Set(c.explanationTags)] : [],
        entries: cited.flatMap((tx) => ledgerEntries.get(tx) ?? []),
        submitted_reasoning: [...new Set(submissions.map((s) => s.reasoning))],
      };
    }),
  };
}
