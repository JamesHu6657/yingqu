#!/usr/bin/env node
/**
 * Stamp SOURCE-COMMIT with a parseable 40-char git hash so a rebuild can be
 * traced to the tree that produced it. Human labels are rejected.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { isMainModule } from "./with-app-env.mjs";

const HASH_RE = /^[0-9a-f]{40}$/;
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

export function parseSourceCommit(text) {
  const value = String(text ?? "").trim();
  return HASH_RE.test(value) ? value : null;
}

export function readGitHead(cwd = ROOT) {
  const hash = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd,
    encoding: "utf8",
  }).trim();
  if (!HASH_RE.test(hash)) {
    throw new Error(`SOURCE-COMMIT: git rev-parse HEAD is not a 40-char hash: ${hash}`);
  }
  return hash;
}

export function writeSourceCommit(cwd = ROOT) {
  let hash;
  try {
    hash = readGitHead(cwd);
  } catch (error) {
    console.error(`[source-commit] skip: ${error instanceof Error ? error.message : error}`);
    return null;
  }
  writeFileSync(join(cwd, "SOURCE-COMMIT"), `${hash}\n`);
  try {
    mkdirSync(join(cwd, ".output"), { recursive: true });
    writeFileSync(join(cwd, ".output", "SOURCE-COMMIT"), `${hash}\n`);
  } catch (error) {
    console.error(`[source-commit] could not stamp .output: ${error instanceof Error ? error.message : error}`);
  }
  return hash;
}

if (isMainModule(import.meta.url)) {
  const hash = writeSourceCommit();
  if (hash) process.stdout.write(`${hash}\n`);
}
