/// <reference types="bun" />
import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { CRITERIA } from "@audit-clue/contracts";
import { CriterionTag, ExplanationTag } from "./tags.tsx";

test("Admin and Analyst use the same colors for every shared criterion", () => {
  for (const criterion of Object.values(CRITERIA)) {
    const flag = { criterion: criterion.id, tag: criterion.tag, counts: criterion.counts, titles: ["Test finding"] };
    const analyst = renderToStaticMarkup(<CriterionTag flag={flag} />);
    const admin = renderToStaticMarkup(<ExplanationTag label={criterion.tag} />);
    const classes = analyst.match(/class="([^"]+)"/)?.[1];
    expect(classes).toBeDefined();
    expect(admin).toContain(`class="${classes}"`);
    expect(admin).not.toContain("Uncategorized");
    expect(admin.includes("border-dashed")).toBe(!criterion.counts);
  }
});

test("result descriptions use distinct warning categories and preserve unfamiliar labels", () => {
  for (const [label, background] of [
    ["Three-way match bypass", "bg-blue-100"],
    ["Duplicate payment", "bg-violet-100"],
    ["Inflated expenses", "bg-cyan-100"],
    ["Premature revenue", "bg-fuchsia-100"],
    ["A new explanation", "bg-panel"],
  ] as const) {
    const markup = renderToStaticMarkup(<ExplanationTag label={label} />);
    expect(markup).toContain(background);
    expect(markup).toContain(`>${label}</span>`);
  }
});
