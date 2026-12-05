#!/usr/bin/env node
/**
 * Compare file-based API routes in this source tree with a deployed x-app
 * TanStack manifest so a rebuild cannot silently drop live endpoints.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { isMainModule } from "./with-app-env.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

export function sourceApiRoutes(root = ROOT) {
  const dir = join(root, "src/routes/api");
  return readdirSync(dir)
    .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))
    .map((name) => `/api/${name.replace(/\.ts$/, "")}`)
    .sort();
}

export function liveApiRoutes(liveDir) {
  const serverDir = join(liveDir, "server");
  const manifest = readdirSync(serverDir).find((name) =>
    name.startsWith("_tanstack-start-manifest"),
  );
  if (!manifest) throw new Error(`no tanstack manifest in ${serverDir}`);
  const text = readFileSync(join(serverDir, manifest), "utf8");
  return [...new Set([...text.matchAll(/"(\/api\/[^"]+)"/g)].map((match) => match[1]))].sort();
}

export function compareLiveRoutes({ source, live }) {
  const missing = live.filter((route) => !source.includes(route));
  if (missing.length) {
    return {
      status: "missing",
      message: `[live-routes] source is missing live endpoints: ${missing.join(", ")}`,
      missing,
    };
  }
  return {
    status: "ok",
    message: `[live-routes] source covers live API routes: ${live.join(", ") || "(none)"}`,
    missing: [],
  };
}

export function defaultLiveDir(root = ROOT) {
  return join(root, "..", "..", "live", "x-app");
}

if (isMainModule(import.meta.url)) {
  const liveDir = process.argv[2] || defaultLiveDir();
  if (!existsSync(liveDir)) {
    console.error(`[live-routes] live dir not found: ${liveDir}`);
    process.exit(2);
  }
  const result = compareLiveRoutes({
    source: sourceApiRoutes(),
    live: liveApiRoutes(liveDir),
  });
  console.log(result.message);
  process.exit(result.status === "ok" ? 0 : 1);
}
