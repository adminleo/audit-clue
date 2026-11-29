/**
 * The case tree on a case's detail page, built on wb/Tree.tsx from data the app already has: the verdict, the proof
 * checks and the sources behind each (a source opens the original with the pen), a missing check with the planner's
 * next records request, the people who are not suspects, and the red flags back to the free data.
 */
import { useMemo, useState } from "react";
import { Link } from "react-router";
import { z } from "zod";
import { type ProofVerdict, WbAround, WbRequests, type WbSuggestion, WbTest } from "@audit-clue/contracts";
import { useLlmEnabled } from "../components/llm.ts";
import { RequestedRecords, RequestReason } from "../components/RequestReason.tsx";
import { useSession } from "../session.tsx";
import { useWb } from "./data.tsx";
import { useDrawer } from "./drawer.tsx";
import { launchFlight } from "./flight.ts";
import { Tree, TreeLegend, type TreeNode, type TreeStatus } from "./Tree.tsx";

const Tests = z.array(WbTest);

/** Open suggestions per case id: the planner's next entry for that case. */
function useNextRequest() {
  const req = useWb("/api/wb/requests", WbRequests);
  return useMemo(() => {
    const out = new Map<string, WbSuggestion>();
    for (const s of req.data?.suggestions ?? [])
      if (s.status === "suggested") for (const c of s.settles) if (!out.has(c.case_id)) out.set(c.case_id, s);
    return out;
  }, [req.data]);
}

function CaseRequestDetails({ s }: { s: WbSuggestion }) {
  const llmEnabled = useLlmEnabled();
  const { user } = useSession();
  return (
    <section aria-label="Document request" className="mt-3 space-y-4 rounded-lg border border-line bg-panel p-4">
      <RequestedRecords label={s.label} entries={s.tx_ids} />
      <RequestReason
        request={{ suggestion_id: s.suggestion_id, tx_ids: s.tx_ids }}
        fallback={s.purpose}
        enabled={llmEnabled}
      />
      {user.role === "admin" && (
        <Link
          className="inline-block text-sm font-medium text-accent underline"
          to={`/app/requests?review=${encodeURIComponent(s.suggestion_id)}`}
        >
          Review request
        </Link>
      )}
    </section>
  );
}

// ---- one case --------------------------------------------------------------------------------------

const CHECKS: Record<string, string> = {
  names_person: "Who acted",
  benefit: "They gained",
  concealment: "They hid it",
  independent_documents: "Independent documents",
};
const VERDICT_WORD: Record<ProofVerdict["verdict"], string> = {
  proven: "Proven",
  strong: "Strong, not proven",
  insufficient: "Not enough yet",
};

export function CaseTree({
  personId,
  proof,
  docNames,
}: {
  personId: string;
  proof: ProofVerdict;
  docNames: Record<string, string>;
}) {
  const { open, docked } = useDrawer();
  const around = useWb(`/api/wb/people/${encodeURIComponent(personId)}/around`, WbAround);
  const tests = useWb("/api/wb/tests", Tests);
  const next = useNextRequest().get(`c-${personId}`);
  const [selected, setSelected] = useState<string | null>(null);

  const root = useMemo<TreeNode>(() => {
    const source = (id: string, label: string, status: TreeStatus, key: string): TreeNode => ({
      id: key,
      label,
      status,
      onSelect: (from) => {
        launchFlight(from, { instant: docked });
        open(id);
      },
    });
    const checks: TreeNode[] = proof.checks
      .filter((c) => CHECKS[c.id])
      .map((c) => {
        const leaves: TreeNode[] = c.document_ids.map((d) =>
          source(`doc:${d}`, docNames[d] ?? "document", c.ok ? "proven" : "neutral", `${c.id}:${d}`),
        );
        if (!c.ok)
          leaves.push({
            id: `${c.id}:missing`,
            label: next ? next.label : "Missing",
            detail: next ? "View request" : "no request planned",
            status: "missing",
            title: next?.purpose ?? c.detail,
            onSelect: next
              ? () => setSelected((id) => (id === next.suggestion_id ? null : next.suggestion_id))
              : undefined,
          });
        return {
          id: c.id,
          label: CHECKS[c.id]!,
          status: c.ok ? "proven" : "missing",
          title: c.detail,
          children: leaves.length ? leaves : undefined,
        };
      });
    const kids: TreeNode[] = [...checks];
    const others = around.data?.neighbours ?? [];
    if (others.length)
      kids.push({
        id: "neighbours",
        label: "Not suspects",
        status: "cleared",
        children: others.map((o) => ({
          id: `nb:${o.person_id}`,
          label: o.name,
          detail: o.relation === "processor" ? "processed, not a suspect" : "could have acted, cleared",
          status: "cleared",
          title: o.why ?? undefined,
        })),
      });
    const flags = (tests.data ?? []).filter(
      (t) => t.unexplained > 0 && t.people.some((p) => p.person_id === personId && p.role !== "keyed"),
    );
    if (flags.length)
      kids.push({
        id: "free",
        label: "Started by free data",
        status: "free",
        children: flags.map((t) => source(t.source.source_id, t.title, "free", `flag:${t.test_id}`)),
      });
    return {
      id: "verdict",
      label: VERDICT_WORD[proof.verdict],
      status: proof.verdict === "proven" ? "proven" : "missing",
      children: kids,
    };
  }, [proof, docNames, around.data, tests.data, next, personId, open, docked]);

  return (
    <div className="mt-4">
      <Tree root={root} ariaLabel="Why this verdict" columnWidth={110} />
      <TreeLegend items={["proven", "missing", "cleared", "free"]} />
      {next && selected === next.suggestion_id && <CaseRequestDetails s={next} />}
    </div>
  );
}
