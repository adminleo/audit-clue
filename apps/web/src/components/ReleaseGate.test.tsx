import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { AccuseStatus } from "@audit-clue/contracts";
import { AccuseView } from "./ReleaseGate.tsx";

const status = (over: Partial<AccuseStatus>): AccuseStatus => ({
  draft_id: "d-1",
  can_send: false,
  preview_only: true,
  gates: [
    { id: "production", ok: false, detail: "AUDIT_CLUE_ENV is local: this machine only previews the accusation" },
    { id: "proven", ok: true, detail: "latest proof check: proven" },
  ],
  payload: {
    name: "Ada Fenwick",
    employee_id: "100200",
    transaction_ids: ["GJ-2025-0000001"],
    document_ids: ["doc-1"],
    reasoning: "x".repeat(60),
  },
  needs: [],
  ...over,
});
const view = (s: AccuseStatus) =>
  renderToStaticMarkup(<AccuseView s={s} result={null} error={null} busy={false} onSend={() => {}} />);

test("on a laptop: no send button, the failed gate and the exact JSON instead", () => {
  const page = view(status({}));
  expect(page).not.toContain("Send accusation");
  expect(page).toContain("AUDIT_CLUE_ENV is local");
  expect(page).toContain("Exact JSON the challenge server would receive");
  expect(page).toContain("&quot;employee_id&quot;: &quot;100200&quot;");
  expect(page).not.toContain("latest proof check: proven");
});

test("the send button appears only when every gate passes", () => {
  const page = view(
    status({ can_send: true, preview_only: false, gates: [{ id: "proven", ok: true, detail: "proven" }] }),
  );
  expect(page).toContain("Send accusation");
  expect(page).not.toContain("Exact JSON");
});

test("Send accusation asks once more: person, entries and documents, then Send or Cancel", () => {
  const ready = status({ can_send: true, preview_only: false, gates: [{ id: "proven", ok: true, detail: "proven" }] });
  const asking = renderToStaticMarkup(
    <AccuseView s={ready} result={null} error={null} busy={false} confirming onSend={() => {}} />,
  );
  expect(asking).toContain('role="dialog"');
  expect(asking).toContain("Send this accusation to the challenge server?");
  expect(asking).toContain("Ada Fenwick");
  expect(asking).toContain("100200");
  expect(asking).toContain(">Send<");
  expect(asking).toContain(">Cancel<");
  expect(asking).not.toContain("Send accusation");
});
