/// <reference types="bun" />
import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { RequestedRecords, RequestReason } from "./RequestReason.tsx";

test("request review names the expected record and every selected entry before any model response", () => {
  const entries = ["GJ-2025-0000001", "GJ-2025-0000002"];
  const html = renderToStaticMarkup(<RequestedRecords label="Request receipts" entries={entries} />);
  expect(html).toContain("What is requested?");
  expect(html).toContain("Look for receipts.");
  for (const entry of entries) expect(html).toContain(entry);
  expect(html).not.toContain("unit");
});

test("an offline review shows the original reason and identifies its source", () => {
  const reason = "Compare the receipts with the employee’s claim to check the amount.";
  const html = renderToStaticMarkup(
    <RequestReason request={{ suggestion_id: "receipt" }} fallback={reason} enabled={false} />,
  );
  expect(html).toContain("Why is this document requested?");
  expect(html).toContain(reason);
  expect(html).toContain("Gemini unavailable");
  expect(html).not.toContain("Gemini explanation");
  expect(html).not.toContain("<button");
});
