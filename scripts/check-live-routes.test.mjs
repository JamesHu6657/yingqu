import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import {
  compareLiveRoutes,
  defaultLiveDir,
  liveApiRoutes,
  sourceApiRoutes,
} from "./check-live-routes.mjs";

const SOURCE_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

test("source includes download and drive-upload", () => {
  const routes = sourceApiRoutes();
  assert.ok(routes.includes("/api/download"));
  assert.ok(routes.includes("/api/drive-upload"));
});

test("download route uses idle-body fetch, not a single AbortSignal.timeout", () => {
  const src = readFileSync(join(SOURCE_ROOT, "src/routes/api/download.ts"), "utf8");
  assert.match(src, /fetchAllowedMedia/);
  assert.doesNotMatch(src, /AbortSignal\.timeout/);
});

test("compareLiveRoutes fails when source dropped a live endpoint", () => {
  const result = compareLiveRoutes({
    source: ["/api/download"],
    live: ["/api/download", "/api/drive-upload"],
  });
  assert.equal(result.status, "missing");
  assert.deepEqual(result.missing, ["/api/drive-upload"]);
});

test("live x-app routes are covered by source when the snapshot is present", () => {
  const liveDir = defaultLiveDir();
  if (!existsSync(liveDir)) {
    return;
  }
  const result = compareLiveRoutes({
    source: sourceApiRoutes(),
    live: liveApiRoutes(liveDir),
  });
  assert.equal(result.status, "ok", result.message);
});
