/** Originals are shown as themselves: the kind decides the viewer (PDF page, inert HTML, ruled sheet, image). */
import { expect, test } from "bun:test";
import { originalKind } from "./sources.ts";

test("an original's kind comes from its name, or its content type", () => {
  expect(originalKind("registry_extract-REG-1.pdf")).toBe("pdf");
  expect(originalKind("wire_instruction-3322.html")).toBe("html");
  expect(originalKind("journal_voucher-3322.csv")).toBe("csv");
  expect(originalKind("receipt.JPG")).toBe("image");
  expect(originalKind("file.bin", "application/pdf")).toBe("pdf");
  expect(originalKind("notes.txt")).toBe("text");
});
