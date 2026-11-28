/// <reference types="bun" />
import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router";
import { Evaluation } from "./Evaluation.tsx";

test("the Admin index renders its evaluation and controls on a direct visit", () => {
  const page = renderToStaticMarkup(
    <MemoryRouter initialEntries={["/admin"]}>
      <Routes>
        <Route path="/admin" element={<Evaluation />} />
      </Routes>
    </MemoryRouter>,
  );
  expect(page).toContain("Evaluation</h1>");
  expect(page).toContain("Scoring the Analyst page");
  expect(page).toContain("Refresh</button>");
  expect(page).toContain("Re-scan &amp; update</button>");
});
