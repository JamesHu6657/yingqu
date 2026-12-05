import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { inspectOutputPath, resolvedOutputPath } from "./browser-guard.mjs";

function canSymlink() {
  try {
    const root = mkdtempSync(join(tmpdir(), "browser-guard-symlink-probe-"));
    symlinkSync(root, `${root}-link`);
    return true;
  } catch {
    return false;
  }
}

test("inspectOutputPath accepts a file under an allowed dir", () => {
  const root = mkdtempSync(join(tmpdir(), "browser-guard-ok-"));
  const target = join(root, "out.png");
  const result = inspectOutputPath(target, [root]);
  assert.equal(result.ok, true);
  assert.equal(result.path, resolvedOutputPath(target));
});

test("inspectOutputPath rejects a path outside allowed dirs", () => {
  const root = mkdtempSync(join(tmpdir(), "browser-guard-deny-"));
  const result = inspectOutputPath(join(tmpdir(), "outside.png"), [root]);
  assert.equal(result.ok, false);
});

test("inspectOutputPath rejects a symlink that points outside the allowed dir", { skip: !canSymlink() }, () => {
  const root = mkdtempSync(join(tmpdir(), "browser-guard-link-"));
  const outside = mkdtempSync(join(tmpdir(), "browser-guard-outside-"));
  const link = join(root, "escape");
  symlinkSync(outside, link);
  const result = inspectOutputPath(join(link, "out.png"), [root]);
  assert.equal(result.ok, false);
});

test("inspectOutputPath rejects a dangling symlink in the output path", { skip: !canSymlink() }, () => {
  const root = mkdtempSync(join(tmpdir(), "browser-guard-dangling-"));
  const link = join(root, "out.png");
  symlinkSync(join(root, "missing-target.png"), link);
  const result = inspectOutputPath(link, [root]);
  assert.equal(result.ok, false);
  assert.match(result.error, /dangling symlink/);
});

test("inspectOutputPath allows a not-yet-created nested path under the allowed dir", () => {
  const root = mkdtempSync(join(tmpdir(), "browser-guard-nested-"));
  mkdirSync(join(root, "shots"));
  const target = join(root, "shots", "new", "out.png");
  const result = inspectOutputPath(target, [root]);
  assert.equal(result.ok, true);
  writeFileSync(join(root, "shots", "keep.txt"), "ok");
});
