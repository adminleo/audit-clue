import type { PracticeResultsResponse } from "@audit-clue/contracts";
import { ProofScorecard } from "./ProofScorecard.tsx";
import { when } from "./format.ts";
import { ErrorLine } from "./ui.tsx";

/** Render proof from the current case evidence against the checked snapshot for this ledger. */
export function PracticeEvaluation({ result, error }: { result?: PracticeResultsResponse; error?: string }) {
  if (error) return <ErrorLine error={`Could not load Practice evaluation. ${error}`} />;
  if (result === undefined)
    return (
      <p className="mt-2 text-sm text-muted" role="status">
        Loading Practice results…
      </p>
    );
  if (!result?.people.length) {
    return <p className="mt-2 text-sm text-muted">A verified Practice reference is unavailable for this ledger.</p>;
  }
  if (!result.proof) {
    return (
      <p className="mt-2 text-sm text-muted">
        The verified reference is available. Current proof scores are unavailable.
      </p>
    );
  }
  const { proven_right, proven_total, proven_wrong, evaluated_at } = result.proof;
  const total = result.people.length;
  return (
    <>
      <p className="mt-1 text-sm text-muted">
        Current documentary proof compared with the verified Practice reference. Evaluated {when(evaluated_at, true)}.
      </p>
      <ProofScorecard
        proven={proven_right}
        total={total}
        missed={total - proven_right}
        incorrect={proven_wrong}
        precision={proven_total ? proven_right / proven_total : null}
        recall={proven_right / total}
      />
    </>
  );
}
