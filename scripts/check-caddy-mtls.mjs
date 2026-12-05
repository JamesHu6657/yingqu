#!/usr/bin/env node
/**
 * Active Caddyfiles that listen on :2053 must require client certificates.
 * Historical `.bak` / v20-predeploy snapshots are out of scope.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { isMainModule } from "./with-app-env.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

export function activeCaddyfiles(root = ROOT) {
  return [
    join(root, "..", "..", "deploy", "caddy", "Caddyfile"),
    join(root, "..", "..", "deploy", "caddy", "deploy-Caddyfile"),
    join(root, "..", "xdl-deploy", "Caddyfile.xdl.new"),
  ];
}

function stripCaddyComments(text) {
  return text.replace(/^\s*#.*$/gm, "");
}

function blockBody(text, openIndex) {
  let depth = 1;
  let i = openIndex;
  while (i < text.length && depth > 0) {
    if (text[i] === "{") depth += 1;
    else if (text[i] === "}") depth -= 1;
    i += 1;
  }
  return text.slice(openIndex, i > openIndex ? i - 1 : i);
}

function requiresVerifiedClient(body) {
  return /\bclient_auth\b/.test(body) && /\bmode\s+require_and_verify\b/.test(body);
}

/** Hostnames of `:2053` site blocks that do not require and verify client certs. */
export function public2053HostsWithoutClientAuth(text) {
  const stripped = stripCaddyComments(text);
  const findings = [];
  const re = /(?:^|\n)((?:https?:\/\/)?[^\s{]+):2053[ \t]*(\{)?/g;
  let match;
  while ((match = re.exec(stripped))) {
    const host = match[1].replace(/^https?:\/\//, "");
    let openAt = -1;
    if (match[2] === "{") {
      openAt = match.index + match[0].length;
    } else {
      const rest = stripped.slice(match.index + match[0].length);
      const brace = rest.match(/^[ \t]*\r?\n[ \t]*\{/);
      if (!brace) continue;
      openAt = match.index + match[0].length + brace[0].length;
    }
    const body = blockBody(stripped, openAt);
    if (!requiresVerifiedClient(body)) findings.push(host);
  }
  return findings;
}

/**
 * :2053 site blocks that intentionally serve browsers without client certs.
 * tangbao authenticates inside the app (session login) instead of via mTLS.
 */
export const INTENTIONALLY_PUBLIC_2053_HOSTS = new Set(["tangbao.jamesbar.top"]);

export function auditCaddyfiles(paths) {
  const violations = [];
  for (const file of paths) {
    if (!existsSync(file)) {
      violations.push({ file, hosts: ["<missing>"] });
      continue;
    }
    const hosts = public2053HostsWithoutClientAuth(readFileSync(file, "utf8"))
      .filter((host) => !INTENTIONALLY_PUBLIC_2053_HOSTS.has(host));
    if (hosts.length) violations.push({ file, hosts });
  }
  return violations;
}

if (isMainModule(import.meta.url)) {
  const violations = auditCaddyfiles(activeCaddyfiles());
  if (violations.length) {
    for (const { file, hosts } of violations) {
      console.error(`[caddy-mtls] ${file}: :2053 without client_auth: ${hosts.join(", ")}`);
    }
    process.exit(1);
  }
  console.log("[caddy-mtls] active Caddyfiles require client_auth on :2053");
}
