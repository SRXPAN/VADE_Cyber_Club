// Модуль автентифікації та захисту від перебору токенів для Cloudflare Pages Functions.
// Підтримує per-PC HMAC-SHA256 токени (AGENT_MASTER), розділення ролей (ADMIN_TOKEN / VADE_TOKEN / AGENT_TOKEN)
// та constant-time порівняння секретів без витоку їхньої довжини.

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_FAILURES = 10;
const RATE_LIMIT_MAX_ENTRIES = 2_000;

// Лічильник невдалих спроб автентифікації в межах поточного worker isolate (ключ — IP клієнта)
const authFailures = new Map();

export function resetAuthRateLimitForTests() {
  authFailures.clear();
}

export function bearer(request) {
  const header = request.headers.get("Authorization") || "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : "";
}

function getClientIp(request) {
  const cfIp = request.headers.get("CF-Connecting-IP");
  if (cfIp && cfIp.trim()) return cfIp.trim();

  const xff = request.headers.get("X-Forwarded-For");
  if (xff) {
    const first = xff.split(",")[0]?.trim();
    if (first) return first;
  }
  return "unknown";
}

function pruneExpiredFailures(now) {
  if (authFailures.size <= RATE_LIMIT_MAX_ENTRIES) return;
  for (const [ip, entry] of authFailures.entries()) {
    if (entry.resetAt <= now) authFailures.delete(ip);
  }
}

function getRateLimitStatus(request, now = Date.now()) {
  const ip = getClientIp(request);
  const entry = authFailures.get(ip);
  if (!entry) return { limited: false, retryAfter: 0, ip };
  if (entry.resetAt <= now) {
    authFailures.delete(ip);
    return { limited: false, retryAfter: 0, ip };
  }
  if (entry.count >= RATE_LIMIT_MAX_FAILURES) {
    const retryAfter = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
    return { limited: true, retryAfter, ip };
  }
  return { limited: false, retryAfter: 0, ip };
}

function recordAuthFailure(ip, now = Date.now()) {
  pruneExpiredFailures(now);
  const existing = authFailures.get(ip);
  if (!existing || existing.resetAt <= now) {
    authFailures.set(ip, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return 1;
  }
  existing.count += 1;
  return existing.count;
}

// Constant-time порівняння без витоку довжини: спершу SHA-256 обох значень, потім порівняння 32 байтів.
export async function sameSecret(given, expected) {
  if (typeof given !== "string" || typeof expected !== "string" || !given || !expected) {
    return false;
  }
  const encoder = new TextEncoder();
  const [digestA, digestB] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(given)),
    crypto.subtle.digest("SHA-256", encoder.encode(expected)),
  ]);
  const a = new Uint8Array(digestA);
  const b = new Uint8Array(digestB);

  if (typeof crypto.subtle?.timingSafeEqual === "function") {
    return crypto.subtle.timingSafeEqual(a, b);
  }

  let diff = 0;
  for (let i = 0; i < 32; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

// Похідний токен конкретного ПК: lowercase hex HMAC-SHA256("vade-pc-v1:" + pcId, masterSecret)
export async function derivePcToken(masterSecret, pcId) {
  if (typeof masterSecret !== "string" || !masterSecret || typeof pcId !== "string" || !pcId) {
    return "";
  }
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(masterSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(`vade-pc-v1:${pcId}`));
  return Array.from(new Uint8Array(signature), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function matchesAnySecret(token, candidates) {
  if (!token) return false;
  let matched = false;
  for (const candidate of candidates) {
    if (await sameSecret(token, candidate)) {
      matched = true;
    }
  }
  return matched;
}

function legacyTokensEnabled(env) {
  return env?.LEGACY_TOKENS === "true";
}

function rateLimitFailure(retryAfter) {
  return {
    ok: false,
    status: 429,
    code: "rate_limited",
    error: "Too many authentication failures",
    headers: { "Retry-After": String(retryAfter) },
  };
}

export function checkAuthRateLimit(request) {
  const status = getRateLimitStatus(request);
  if (status.limited) return rateLimitFailure(status.retryAfter);
  return { ok: true, ip: status.ip };
}

export function failAuth(request, status = 401, code = "unauthorized", error = "Unauthorized") {
  const rl = getRateLimitStatus(request);
  if (rl.limited) return rateLimitFailure(rl.retryAfter);
  recordAuthFailure(rl.ip);
  return { ok: false, status, code, error, headers: {} };
}

// Перевірка токена ПК для POST /api/report:
// 1) per-PC HMAC токен через AGENT_MASTER;
// 2) якщо не підійшов або AGENT_MASTER не задано — legacy fallback (AGENT_TOKEN / VADE_TOKEN), лише коли LEGACY_TOKENS === "true".
export async function verifyPcAuth(request, env, pcId) {
  const rl = checkAuthRateLimit(request);
  if (!rl.ok) return rl;

  const token = bearer(request);
  if (!token) return failAuth(request, 401, "unauthorized", "Unauthorized");

  if (env?.AGENT_MASTER && pcId) {
    const derived = await derivePcToken(env.AGENT_MASTER, pcId);
    if (await sameSecret(token, derived)) {
      return { ok: true, mode: "hmac" };
    }
  }

  if (legacyTokensEnabled(env)) {
    if (await matchesAnySecret(token, [env?.AGENT_TOKEN, env?.VADE_TOKEN])) {
      return { ok: true, mode: "legacy" };
    }
  }

  return failAuth(request, 401, "unauthorized", "Unauthorized");
}

// Перевірка адміністративних ендпоінтів: ТІЛЬКИ ADMIN_TOKEN або VADE_TOKEN.
// Ніколи не приймає AGENT_TOKEN або per-PC HMAC токени.
export async function verifyAdminAuth(request, env) {
  const rl = checkAuthRateLimit(request);
  if (!rl.ok) return rl;

  const token = bearer(request);
  if (!token) return failAuth(request, 401, "unauthorized", "Unauthorized");

  if (await matchesAnySecret(token, [env?.ADMIN_TOKEN, env?.VADE_TOKEN])) {
    return { ok: true };
  }

  if (await sameSecret(token, env?.AGENT_TOKEN)) {
    return failAuth(request, 403, "forbidden", "Forbidden");
  }

  return failAuth(request, 401, "unauthorized", "Unauthorized");
}

// Опційне розкриття seen/detail у GET /api/status:
// приймає ADMIN_TOKEN, VADE_TOKEN, а коли LEGACY_TOKENS === "true" також AGENT_TOKEN.
export async function verifyStatusDetailAuth(request, env) {
  const rl = checkAuthRateLimit(request);
  if (!rl.ok) return rl;

  const token = bearer(request);
  if (!token) return failAuth(request, 401, "unauthorized", "Unauthorized");

  const candidates = [env?.ADMIN_TOKEN, env?.VADE_TOKEN];
  if (legacyTokensEnabled(env)) {
    candidates.push(env?.AGENT_TOKEN);
  }

  if (await matchesAnySecret(token, candidates)) {
    return { ok: true };
  }

  return failAuth(request, 401, "unauthorized", "Unauthorized");
}
