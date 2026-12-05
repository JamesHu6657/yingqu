/**
 * Target checks shared by the Playwright capture scripts.
 *
 * Both run Chromium with `--no-sandbox` as root and take their URL and output
 * path from argv, so unchecked they will render `file:///root/.grok/auth.json`
 * into a PNG the agent can read, and write it anywhere.
 */
import { lstatSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";

const LOOPBACK_HOSTNAMES = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

/** http/https loopback only, else exit 1. `BROWSER_ALLOW_EXTERNAL_HOST=1` opts out. */
export function checkedUrl(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    fail(`not a valid URL: ${url}`);
  }
  // Rules out file:, data:, chrome:, view-source:.
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    fail(`only http/https URLs are allowed, got ${parsed.protocol} in ${url}`);
  }
  if (!LOOPBACK_HOSTNAMES.has(parsed.hostname) && process.env.BROWSER_ALLOW_EXTERNAL_HOST !== "1") {
    fail(
      `${parsed.hostname} is not a loopback host; these scripts screenshot the ` +
        `local dev server. Set BROWSER_ALLOW_EXTERNAL_HOST=1 to override.`,
    );
  }
  return url;
}

function withTrailingSep(dir) {
  return dir.endsWith(sep) ? dir : dir + sep;
}

function isInside(abs, allowedDirs) {
  return allowedDirs.some((dir) => abs === dir || abs.startsWith(withTrailingSep(dir)));
}

/**
 * Follow existing ancestors and symlinks. Dangling links are rejected so a
 * write cannot land outside `allowedDirs` through a pointer that `resolve()`
 * would still treat as in-tree.
 */
export function resolvedOutputPath(target) {
  const abs = resolve(target);
  const missing = [];
  let cursor = abs;
  for (;;) {
    try {
      const st = lstatSync(cursor);
      if (st.isSymbolicLink()) {
        let real;
        try {
          real = realpathSync(cursor);
        } catch {
          throw new Error(`dangling symlink: ${cursor}`);
        }
        return missing.length ? resolve(join(real, ...missing)) : real;
      }
      const real = realpathSync(cursor);
      return missing.length ? resolve(join(real, ...missing)) : real;
    } catch (err) {
      if (err && err.message && String(err.message).startsWith("dangling symlink:")) {
        throw err;
      }
      if (err && err.code === "ENOENT") {
        const parent = dirname(cursor);
        if (parent === cursor) throw err;
        missing.unshift(basename(cursor));
        cursor = parent;
        continue;
      }
      throw err;
    }
  }
}

export function inspectOutputPath(target, allowedDirs) {
  let realAbs;
  try {
    realAbs = resolvedOutputPath(target);
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
  const realAllowed = allowedDirs.map((dir) => {
    try {
      return realpathSync(dir);
    } catch {
      return resolve(dir);
    }
  });
  if (!isInside(realAbs, realAllowed)) {
    return { ok: false, path: realAbs, error: `outside allowed dirs: ${realAbs}` };
  }
  return { ok: true, path: realAbs };
}

/** Absolute real path of `target` if it is strictly inside `allowedDirs`, else exit 1. */
export function checkedOutputPath(target, allowedDirs, label = "screenshot") {
  const result = inspectOutputPath(target, allowedDirs);
  if (!result.ok) {
    fail(`${label} path must be under ${allowedDirs.join(" or ")}, got ${result.path ?? result.error}`);
  }
  return result.path;
}

function fail(message) {
  console.error(JSON.stringify({ ok: false, error: message }, null, 2));
  process.exit(1);
}
