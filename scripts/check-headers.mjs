#!/usr/bin/env node
// Перевірка HTTP-заголовків безпеки та CSP у vade/_headers (Phase 1 / CI)

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

/**
 * Розбирає файл формату Cloudflare Pages _headers у словник { [path]: { [headerLower]: value } }.
 */
export function parseHeadersFile(text) {
  const blocks = {};
  let currentPath = null;

  for (const rawLine of String(text || "").split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    if (/^\s+/.test(rawLine)) {
      if (!currentPath) continue;
      const colonIdx = trimmed.indexOf(":");
      if (colonIdx <= 0) continue;
      const name = trimmed.slice(0, colonIdx).trim().toLowerCase();
      const value = trimmed.slice(colonIdx + 1).trim();
      blocks[currentPath][name] = value;
    } else {
      currentPath = trimmed;
      if (!blocks[currentPath]) blocks[currentPath] = {};
    }
  }
  return blocks;
}

/**
 * Розбирає рядок Content-Security-Policy у Map<directive, tokens[]>.
 */
export function parseCsp(cspValue) {
  const directives = new Map();
  for (const part of String(cspValue || "").split(";")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const tokens = trimmed.split(/\s+/);
    const name = tokens[0].toLowerCase();
    directives.set(name, tokens.slice(1));
  }
  return directives;
}

/**
 * Перевіряє обов'язкові директиви CSP і заголовки безпеки. Повертає масив помилок.
 */
export function validateHeaders(blocks) {
  const errors = [];

  const root = blocks["/*"];
  if (!root) {
    errors.push("Missing '/*' path block");
    return errors;
  }

  const requireHeader = (block, blockName, header, check, message) => {
    const val = block[header.toLowerCase()];
    if (!val) {
      errors.push(`${blockName}: missing header ${header}`);
      return;
    }
    if (check && !check(val)) {
      errors.push(`${blockName}: ${header} ${message} (got: ${val})`);
    }
  };

  requireHeader(root, "/*", "X-Frame-Options", (v) => v.toUpperCase() === "DENY", "must be DENY");
  requireHeader(root, "/*", "X-Content-Type-Options", (v) => v.toLowerCase() === "nosniff", "must be nosniff");
  requireHeader(root, "/*", "Referrer-Policy", (v) => v.toLowerCase() === "strict-origin-when-cross-origin", "must be strict-origin-when-cross-origin");
  requireHeader(
    root,
    "/*",
    "Strict-Transport-Security",
    (v) => /max-age=31536000/i.test(v) && /includeSubDomains/i.test(v),
    "must include max-age=31536000 and includeSubDomains"
  );
  requireHeader(root, "/*", "Permissions-Policy", (v) => /camera=\(\)/.test(v) && /microphone=\(\)/.test(v), "must restrict camera and microphone");
  requireHeader(root, "/*", "Cross-Origin-Opener-Policy", (v) => v.toLowerCase() === "same-origin", "must be same-origin");
  requireHeader(root, "/*", "Cross-Origin-Resource-Policy", (v) => v.toLowerCase() === "same-origin", "must be same-origin");
  requireHeader(root, "/*", "X-Permitted-Cross-Domain-Policies", (v) => v.toLowerCase() === "none", "must be none");
  requireHeader(
    root,
    "/*",
    "Content-Security-Policy-Report-Only",
    (v) => /require-trusted-types-for\s+'script'/i.test(v),
    "must include require-trusted-types-for 'script'"
  );

  const cspRaw = root["content-security-policy"];
  if (!cspRaw) {
    errors.push("/*: missing header Content-Security-Policy");
  } else {
    const csp = parseCsp(cspRaw);
    const has = (dir, tok) => (csp.get(dir) || []).includes(tok);
    const hasAny = (dir, toks) => toks.some((t) => has(dir, t));

    if (!has("default-src", "'self'")) errors.push("CSP: default-src must include 'self'");

    if (!has("script-src", "'self'")) errors.push("CSP: script-src must include 'self'");
    if (!has("script-src", "https://www.googletagmanager.com")) {
      errors.push("CSP: script-src must include https://www.googletagmanager.com");
    }
    if (hasAny("script-src", ["'unsafe-inline'", "'unsafe-eval'", "*"]) || (csp.get("script-src") || []).some((t) => /cdnjs\.cloudflare\.com/i.test(t))) {
      errors.push("CSP: script-src must not allow 'unsafe-inline', 'unsafe-eval', '*', or cdnjs.cloudflare.com");
    }

    if (!has("style-src", "'self'")) errors.push("CSP: style-src must include 'self'");
    if (hasAny("style-src", ["'unsafe-inline'", "*"])) {
      errors.push("CSP: style-src must not allow 'unsafe-inline' or '*'");
    }

    if ((csp.get("connect-src") || []).some((t) => /cdnjs\.cloudflare\.com/i.test(t))) {
      errors.push("CSP: connect-src must not include cdnjs.cloudflare.com");
    }

    if (!has("object-src", "'none'")) errors.push("CSP: object-src must be 'none'");
    if (!has("base-uri", "'self'")) errors.push("CSP: base-uri must be 'self'");
    if (!has("form-action", "'self'")) errors.push("CSP: form-action must be 'self'");
    if (!has("frame-ancestors", "'none'")) errors.push("CSP: frame-ancestors must be 'none'");
    if (!has("worker-src", "'self'")) errors.push("CSP: worker-src must include 'self'");
    if (!has("manifest-src", "'self'")) errors.push("CSP: manifest-src must include 'self'");
    if (!has("img-src", "'self'")) errors.push("CSP: img-src must include 'self' (covers /media/*)");
    if (!has("media-src", "'self'")) errors.push("CSP: media-src must include 'self' (covers /media/*)");
    // TV "stream" scene: only the Twitch player and privacy-enhanced YouTube embeds, nothing wider.
    for (const frameHost of ["https://player.twitch.tv", "https://www.youtube-nocookie.com"]) {
      if (!has("frame-src", frameHost)) errors.push(`CSP: frame-src must include ${frameHost} (TV stream scene)`);
    }
    if (
      (csp.get("frame-src") || []).some(
        (t) => t === "*" || /^(?:https?:|data:|blob:)$/i.test(t) || /^http:/i.test(t) || /^https:\/\/\*/.test(t)
      )
    ) {
      errors.push("CSP: frame-src must not allow *, a bare scheme, wildcard hosts or insecure http:");
    }
    if (!csp.has("upgrade-insecure-requests")) errors.push("CSP: upgrade-insecure-requests directive is required");
  }

  const apiBlock = blocks["/api/*"];
  if (!apiBlock) {
    errors.push("Missing '/api/*' path block");
  } else {
    requireHeader(apiBlock, "/api/*", "Cache-Control", (v) => /\bno-store\b/i.test(v), "must include no-store");
  }

  const mediaBlock = blocks["/media/*"];
  if (!mediaBlock) {
    errors.push("Missing '/media/*' path block");
  } else {
    requireHeader(mediaBlock, "/media/*", "Cache-Control", (v) => /\bimmutable\b/i.test(v) && /\bmax-age=\d+/i.test(v), "must include max-age and immutable");
    requireHeader(mediaBlock, "/media/*", "X-Content-Type-Options", (v) => v.toLowerCase() === "nosniff", "must be nosniff");
    requireHeader(mediaBlock, "/media/*", "Cross-Origin-Resource-Policy", (v) => v.toLowerCase() === "same-origin", "must be same-origin");
  }

  for (const path of ["/sw.js", "/config.js"]) {
    const blk = blocks[path];
    if (!blk) {
      errors.push(`Missing '${path}' path block`);
    } else {
      requireHeader(blk, path, "Cache-Control", (v) => /\bno-cache\b/i.test(v), "must include no-cache");
    }
  }

  return errors;
}

function main() {
  const targetPath = resolve(process.cwd(), process.argv[2] || "vade/_headers");
  const content = readFileSync(targetPath, "utf8");
  const blocks = parseHeadersFile(content);
  const errors = validateHeaders(blocks);

  if (errors.length > 0) {
    console.error(`[FAIL] Header security check failed (${errors.length} issue(s)):`);
    for (const err of errors) console.error(`  - ${err}`);
    process.exit(1);
  }

  console.log(`[OK] Security headers verified (${targetPath}).`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
