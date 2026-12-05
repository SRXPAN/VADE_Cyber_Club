// POST /api/tv-heartbeat — публічний heartbeat від позаклубних TV-екранів (без токена, лише id екрана і роздільність + rate-limit).
// GET  /api/tv-heartbeat — список зареєстрованих екранів для Vade Launcher (Authorization: Bearer <ADMIN_TOKEN або VADE_TOKEN>).

import {
  json,
  errorJson,
  dbUnavailable,
  authErrorResponse,
  readJsonWithLimit,
} from "../_lib/pcs.js";
import { verifyAdminAuth } from "../_lib/auth.js";
import { isValidTvScreenId } from "../_lib/tv-schema.js";

export const MAX_BODY_BYTES = 512;
export const MAX_SCREENS = 100;
export const ONLINE_THRESHOLD_MS = 150_000;
export const IP_WINDOW_MS = 60_000;
export const IP_MAX_REQUESTS = 10;
export const SCREEN_MIN_INTERVAL_MS = 25_000;
const STALE_EVICT_MS = 24 * 60 * 60 * 1000;
const MAX_RATE_ENTRIES = 2_000;

const ipWindowCounts = new Map();
const screenCooldowns = new Map();

export function resetTvHeartbeatRateLimitForTests() {
  ipWindowCounts.clear();
  screenCooldowns.clear();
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

function pruneMap(map, isExpired) {
  if (map.size <= MAX_RATE_ENTRIES) return;
  for (const [k, v] of map.entries()) {
    if (isExpired(v)) map.delete(k);
  }
}

function checkRateLimit(ip, screenId, now) {
  pruneMap(ipWindowCounts, (e) => e.resetAt <= now);
  pruneMap(screenCooldowns, (until) => until <= now);

  const ipEntry = ipWindowCounts.get(ip);
  if (ipEntry && ipEntry.resetAt > now && ipEntry.count >= IP_MAX_REQUESTS) {
    return {
      ok: false,
      retryAfter: Math.max(1, Math.ceil((ipEntry.resetAt - now) / 1000)),
    };
  }

  const pairKey = `${ip}\n${screenId}`;
  const blockedUntil = screenCooldowns.get(pairKey) || 0;
  if (blockedUntil > now) {
    return {
      ok: false,
      retryAfter: Math.max(1, Math.ceil((blockedUntil - now) / 1000)),
    };
  }

  if (!ipEntry || ipEntry.resetAt <= now) {
    ipWindowCounts.set(ip, { count: 1, resetAt: now + IP_WINDOW_MS });
  } else {
    ipEntry.count += 1;
  }
  screenCooldowns.set(pairKey, now + SCREEN_MIN_INTERVAL_MS);
  return { ok: true, retryAfter: 0 };
}

const tvScreensReadyDbs = new WeakSet();
async function ensureTvScreensSchema(db) {
  if (tvScreensReadyDbs.has(db)) return;
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS tv_screens (
        screen_id TEXT PRIMARY KEY,
        width INTEGER NOT NULL DEFAULT 0,
        height INTEGER NOT NULL DEFAULT 0,
        last_seen INTEGER NOT NULL
      )`
    )
    .run();
  tvScreensReadyDbs.add(db);
}

function parseDimension(raw) {
  const n = raw === undefined ? 0 : Number(raw);
  if (!Number.isInteger(n) || n < 0 || n > 16_384) return null;
  return n;
}

export async function onRequestPost(ctx) {
  const { request, env } = ctx;
  if (!env.DB) return dbUnavailable();

  const bodyResult = await readJsonWithLimit(request, MAX_BODY_BYTES);
  if (!bodyResult.ok) return bodyResult.response;

  const data = bodyResult.data;
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return errorJson("bad_payload", "Invalid heartbeat payload", 400);
  }

  if (!isValidTvScreenId(data.screen)) {
    return errorJson("bad_screen_id", "Invalid screen ID", 400);
  }
  const screenId = data.screen.trim();

  const width = parseDimension(data.width);
  const height = parseDimension(data.height);
  if (width === null || height === null) {
    return errorJson("bad_resolution", "Invalid screen dimensions", 400);
  }

  const now = Date.now();
  const ip = getClientIp(request);
  const rl = checkRateLimit(ip, screenId, now);
  if (!rl.ok) {
    return errorJson("rate_limited", "Too many heartbeats", 429, {
      "Retry-After": String(rl.retryAfter),
    });
  }

  const db = env.DB;
  try {
    await ensureTvScreensSchema(db);
    const existing = await db
      .prepare("SELECT screen_id FROM tv_screens WHERE screen_id = ?1")
      .bind(screenId)
      .first();

    if (!existing) {
      const countRow = await db.prepare("SELECT COUNT(*) AS cnt FROM tv_screens").first();
      let count = Number(countRow?.cnt) || 0;
      if (count >= MAX_SCREENS) {
        await db.prepare("DELETE FROM tv_screens WHERE last_seen < ?1").bind(now - STALE_EVICT_MS).run();
        const afterRow = await db.prepare("SELECT COUNT(*) AS cnt FROM tv_screens").first();
        count = Number(afterRow?.cnt) || 0;
      }
      if (count >= MAX_SCREENS) {
        return errorJson("too_many_screens", "Screen registry limit reached", 429);
      }
    }

    await db
      .prepare(
        `INSERT OR REPLACE INTO tv_screens (screen_id, width, height, last_seen)
         VALUES (?1, ?2, ?3, ?4)`
      )
      .bind(screenId, width, height, now)
      .run();
  } catch {
    return dbUnavailable();
  }

  return json(
    { ok: true, screen: screenId, width, height, lastSeen: now },
    200,
    { "Cache-Control": "no-store" }
  );
}

export async function onRequestGet(ctx) {
  const { request, env } = ctx;
  const auth = await verifyAdminAuth(request, env);
  if (!auth.ok) return authErrorResponse(auth);
  if (!env.DB) return dbUnavailable();

  const now = Date.now();
  let result;
  try {
    await ensureTvScreensSchema(env.DB);
    result = await env.DB
      .prepare(
        `SELECT screen_id, width, height, last_seen
         FROM tv_screens
         ORDER BY last_seen DESC
         LIMIT 100`
      )
      .all();
  } catch {
    return dbUnavailable();
  }

  const rows = Array.isArray(result?.results) ? result.results : [];
  const screens = rows.map((row) => {
    const lastSeen = Number(row.last_seen) || 0;
    return {
      id: String(row.screen_id),
      width: Number(row.width) || 0,
      height: Number(row.height) || 0,
      lastSeen,
      online: lastSeen > 0 && now - lastSeen <= ONLINE_THRESHOLD_MS,
    };
  });

  return json(
    { ok: true, now, onlineThresholdMs: ONLINE_THRESHOLD_MS, screens },
    200,
    { "Cache-Control": "no-store" }
  );
}

export async function onRequest(ctx) {
  const method = ctx.request.method.toUpperCase();
  if (method === "POST") return onRequestPost(ctx);
  if (method === "GET") return onRequestGet(ctx);
  return errorJson("method_not_allowed", "Method not allowed", 405, { Allow: "GET, POST" });
}
