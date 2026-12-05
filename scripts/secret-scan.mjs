#!/usr/bin/env node
// Сканер секретів у робочому дереві та повній історії git (Phase 0 / CI)
// Призначення: гарантувати, що в репозиторій або коміти не потрапили реальні токени, ключі чи паролі.

import { execFileSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = process.cwd();

// Відомі безпечні плейсхолдери та тестові значення
const SAFE_PLACEHOLDERS = [
  /^CHANGE_ME$/i,
  /^ВАШ_/i,
  /^YOUR_/i,
  /^REPLACE_/i,
  /^EXAMPLE/i,
  /^PLACEHOLDER/i,
  /^DUMMY/i,
  /^TEST[-_]/i,
  /^DEV[-_]/i,
  /^MOCK[-_]/i,
  /^<.*>$/,
  /^\$\{.*\}$/,
  /^\$[A-Za-z_]/,
  /^env\./,
  /^process\.env/,
];

const TEST_FIXTURE_ALLOWLIST = new Set([
  "master-secret-key-for-tests",
  "admin-secret-token",
  "vade-launcher-token",
  "legacy-agent-token",
  // Історичні тестові фікстури tests/booking.test.mjs
  "admin-secret-token-123",
  "vade-secret-token-456",
  "booking-admin-secret-789",
  "agent-secret-token-000",
  "master-hmac-secret",
  // Історичні тестові фікстури tests/map-layout.test.mjs (коміт задачі 03; зараз TEST-*-token)
  "vade-tok",
  "admin-tok",
  "agent-tok",
  // Історичні тестові фікстури tests/media.test.mjs (коміт задачі 11; зараз TEST-*-token)
  "admin-secret",
  "vade-launcher-secret",
  "agent-secret",
  // Історичні тестові фікстури tests/tv-heartbeat.test.mjs (коміт задачі 12; зараз TEST-*-token)
  "vade-admin-secret",
  "agent-only-secret",
]);

function isPlaceholder(val, source = "") {
  const s = String(val || "").trim();
  if (!s || s.length < 6) return true;
  if (/^x+$/i.test(s) || /^\*+$/.test(s)) return true;
  if (/(?:^|\/|\\)tests\//.test(source) && TEST_FIXTURE_ALLOWLIST.has(s)) {
    return true;
  }
  return SAFE_PLACEHOLDERS.some((re) => re.test(s));
}

// Патерни пошуку потенційних секретів
const PATTERNS = [
  {
    name: "Private Key Block",
    regex: /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/g,
    check: () => true,
  },
  {
    name: "AWS Access Key ID",
    regex: /\b(AKIA[0-9A-Z]{16})\b/g,
    check: (m, src) => !isPlaceholder(m[1], src),
  },
  {
    name: "GitHub Token",
    regex: /\b(gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{22,})\b/g,
    check: (m, src) => !isPlaceholder(m[1], src),
  },
  {
    name: "Slack Token",
    regex: /\b(xox[baprs]-[A-Za-z0-9-]{10,})\b/g,
    check: (m, src) => !isPlaceholder(m[1], src),
  },
  {
    name: "Bearer Literal",
    regex: /Authorization\s*:\s*["'`]?Bearer\s+([A-Za-z0-9._-]{16,})["'`]?/gi,
    check: (m, src) => !isPlaceholder(m[1], src) && !/CHANGE_ME|TOKEN|SECRET/i.test(m[1]),
  },
  {
    name: "Hardcoded Project Secret Assignment",
    regex: /\b(?:AGENT_TOKEN|VADE_TOKEN|AGENT_MASTER|ADMIN_TOKEN|BOOKING_ADMIN_TOKEN|TURNSTILE_SECRET(?:_KEY)?|Token|MasterSecret)\s*[:=]\s*["']([^"'\r\n]{6,})["']/g,
    check: (m, src) => !isPlaceholder(m[1], src),
  },
];

function redact(str) {
  if (str.length <= 12) return "***";
  return `${str.slice(0, 6)}...${str.slice(-4)}`;
}

function scanText(text, sourceLabel, skipFilesRegex = null) {
  const findings = [];
  const lines = text.split(/\r?\n/);
  let currentSource = sourceLabel;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.startsWith("diff --git ")) {
      currentSource = `${sourceLabel} (${line.slice(11)})`;
      continue;
    }
    if (line.startsWith("commit ")) {
      currentSource = `${sourceLabel} [${line.slice(7, 15)}]`;
      continue;
    }
    if (skipFilesRegex && skipFilesRegex.test(currentSource)) continue;
    // У git log перевіряємо лише додані рядки, щоб не дублювати контекст diff
    if (sourceLabel === "git-history" && !line.startsWith("+")) continue;
    const cleanLine = sourceLabel === "git-history" ? line.slice(1) : line;

    for (const p of PATTERNS) {
      p.regex.lastIndex = 0;
      let match;
      while ((match = p.regex.exec(cleanLine)) !== null) {
        if (p.check(match, currentSource)) {
          findings.push({
            pattern: p.name,
            source: `${currentSource}:${i + 1}`,
            snippet: redact(match[1] || match[0]),
          });
        }
      }
    }
  }
  return findings;
}

function scanWranglerToml(text, sourceLabel) {
  const findings = [];
  const forbiddenKeysRe = /^\s*(?:AGENT_TOKEN|VADE_TOKEN|AGENT_MASTER|ADMIN_TOKEN|BOOKING_ADMIN_TOKEN|TURNSTILE_SECRET(?:_KEY)?)\s*=/i;
  const longHexRe = /\b[0-9a-fA-F]{32,}\b/g;
  const lines = text.split(/\r?\n/);

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    const withoutComment = raw.replace(/#.*$/, "");
    if (!withoutComment.trim()) continue;

    if (forbiddenKeysRe.test(withoutComment)) {
      findings.push({
        pattern: "Secret Key Defined In wrangler.toml",
        source: `${sourceLabel}:${i + 1}`,
        snippet: withoutComment.trim().split("=")[0].trim(),
      });
    }

    // Не-UUID довгі hex-рядки (>= 32 символи підряд) у wrangler.toml заборонені
    longHexRe.lastIndex = 0;
    let m;
    while ((m = longHexRe.exec(withoutComment)) !== null) {
      findings.push({
        pattern: "Token-Like Long Hex In wrangler.toml",
        source: `${sourceLabel}:${i + 1}`,
        snippet: redact(m[0]),
      });
    }
  }
  return findings;
}

function main() {
  const findings = [];

  // 1. Сканування поточних відстежуваних файлів (плюс .dev.vars якщо існує локально)
  const tracked = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" })
    .split("\0")
    .filter(Boolean);

  for (const rel of tracked) {
    if (/\.(png|jpg|jpeg|webp|ico|woff2?|mp4|zip)$/i.test(rel)) continue;
    // Сам сканер та тести на сканер пропускаємо за патернами оголошень
    if (rel === "scripts/secret-scan.mjs") continue;
    const full = resolve(ROOT, rel);
    if (!existsSync(full)) continue;
    const content = readFileSync(full, "utf8");
    findings.push(...scanText(content, rel));
    if (rel === "wrangler.toml") {
      findings.push(...scanWranglerToml(content, rel));
    }
  }

  // 2. Сканування повної історії git
  const gitLog = execFileSync("git", ["log", "--all", "-p", "--no-color"], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  findings.push(...scanText(gitLog, "git-history", /scripts\/secret-scan\.mjs/));

  if (findings.length > 0) {
    console.error(`[FAIL] Found ${findings.length} potential secret(s):`);
    for (const f of findings) {
      console.error(`  - ${f.pattern} at ${f.source} (${f.snippet})`);
    }
    process.exit(1);
  }

  console.log(`[OK] Secret scan passed (${tracked.length} tracked files + full git history clean).`);
}

main();
