/** Security headers on every response the server sends (API, errors, the built web app). */

/** The web app: own scripts only, Google Fonts for type, inline styles (React style props, Cytoscape). */
const APP_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: blob:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

/** JSON and files from the API are never rendered as a page. */
const API_CSP = "default-src 'none'; frame-ancestors 'none'";

const COMMON: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
  "Cross-Origin-Opener-Policy": "same-origin",
};

/** Adds the headers a response does not set itself (e.g. the stricter CSP on third-party SVG figures wins). */
export function withSecurityHeaders(res: Response, { page = false, env = Bun.env } = {}): Response {
  const headers: Record<string, string> = { ...COMMON, "Content-Security-Policy": page ? APP_CSP : API_CSP };
  if ((env.AUDIT_CLUE_ENV ?? "local") !== "local") headers["Strict-Transport-Security"] = "max-age=31536000";
  for (const [k, v] of Object.entries(headers)) if (!res.headers.has(k)) res.headers.set(k, v);
  if (!page && !res.headers.has("Cache-Control")) res.headers.set("Cache-Control", "no-store");
  return res;
}
