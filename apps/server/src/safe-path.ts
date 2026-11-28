/** File paths built from values we do not control (IDs and names from the Audit Clue API) stay inside their folder. */
import { realpathSync } from "node:fs";
import { basename, relative, resolve, sep } from "node:path";

/** IDs used as file names: letters, digits, dot, dash, underscore; no leading dot, no separators. */
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

export class UnsafePathError extends Error {}

export function assertSafeId(id: string, what = "id"): string {
  if (!SAFE_ID.test(id) || id.includes("..")) throw new UnsafePathError(`unsafe ${what}: ${JSON.stringify(id)}`);
  return id;
}

/** A file name reduced to its last segment with only safe characters. */
export function safeFileName(name: string): string {
  const cleaned = basename(name)
    .replace(/[^A-Za-z0-9._-]/g, "_")
    .replace(/^\.+/, "_");
  return cleaned.slice(0, 160) || "file";
}

/** `dir/name`, refusing anything that would resolve outside `dir`. */
export function inside(dir: string, name: string): string {
  const base = resolve(dir);
  const path = resolve(base, name);
  if (!path.startsWith(base + sep)) throw new UnsafePathError(`path outside ${base}`);
  return path;
}

/** Refuses a path that is not inside one of `roots`: lexically, and again after following symlinks when it exists. */
export function assertInside(roots: readonly string[], path: string): string {
  const within = (p: string, base: string) => p === base || p.startsWith(base + sep);
  const real = (p: string) => {
    try {
      return realpathSync(p);
    } catch {
      return null;
    }
  };
  const lexical = resolve(path);
  const resolved = real(lexical);
  const ok = roots.some((root) => {
    if (!within(lexical, resolve(root))) return false;
    const base = real(resolve(root));
    return !resolved || !base || within(resolved, base);
  });
  if (!ok) throw new UnsafePathError("path outside the allowed folders");
  return path;
}

/**
 * The path to read for `path`, rebuilt from the allowed folder it lies in: `inside(root, relative part)` after the
 * `assertInside` check, so the read never uses the incoming string itself.
 */
export function confinedPath(roots: readonly string[], path: string): string {
  assertInside(roots, path);
  const lexical = resolve(path);
  const root = roots.map((r) => resolve(r)).find((r) => lexical === r || lexical.startsWith(r + sep));
  if (!root) throw new UnsafePathError("path outside the allowed folders");
  return inside(root, relative(root, lexical));
}
