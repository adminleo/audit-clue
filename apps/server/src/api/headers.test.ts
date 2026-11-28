import { expect, test } from "bun:test";
import { documentHeaders, withSecurityHeaders } from "./headers.ts";

test("API responses get a deny-all CSP, no-store and the common headers", () => {
  const res = withSecurityHeaders(Response.json({ ok: true }), { env: { AUDIT_CLUE_ENV: "local" } });
  expect(res.headers.get("Content-Security-Policy")).toBe("default-src 'none'; frame-ancestors 'none'");
  expect(res.headers.get("X-Frame-Options")).toBe("DENY");
  expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
  expect(res.headers.get("Referrer-Policy")).toBe("no-referrer");
  expect(res.headers.get("Cache-Control")).toBe("no-store");
  expect(res.headers.has("Strict-Transport-Security")).toBe(false);
});

test("pages allow only own scripts and Google Fonts", () => {
  const csp = withSecurityHeaders(new Response("<html>"), { page: true }).headers.get("Content-Security-Policy") ?? "";
  expect(csp).toContain("script-src 'self'");
  expect(csp).toContain("frame-ancestors 'none'");
  expect(csp).toContain("frame-src 'self'");
  expect(csp).not.toContain("unsafe-eval");
});

test("raw originals are frameable by the workbench and HTML stays sandboxed with its print styles", () => {
  for (const mime of ["text/html; charset=utf-8", "application/pdf"]) {
    const res = withSecurityHeaders(new Response("record", { headers: documentHeaders(mime) }));
    expect(res.headers.get("Content-Type")).toBe(mime);
    expect(res.headers.get("X-Frame-Options")).toBe("SAMEORIGIN");
    const csp = res.headers.get("Content-Security-Policy")!;
    expect(csp).toContain("frame-ancestors 'self'");
    expect(csp.includes("sandbox")).toBe(mime.startsWith("text/html"));
    expect(csp).toContain("default-src 'none'");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  }
});

test("a stricter header set by the route wins", () => {
  const figure = new Response("<svg/>", {
    headers: { "Content-Security-Policy": "default-src 'none'; img-src data:" },
  });
  expect(withSecurityHeaders(figure).headers.get("Content-Security-Policy")).toBe("default-src 'none'; img-src data:");
});

test("HSTS outside local development", () => {
  const res = withSecurityHeaders(Response.json({}), { env: { AUDIT_CLUE_ENV: "production" } });
  expect(res.headers.get("Strict-Transport-Security")).toBe("max-age=31536000");
});
