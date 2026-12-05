// POST /api/tv-heartbeat — публічний heartbeat від позаклубних TV-екранів (без токена, лише id екрана і роздільність + rate-limit).
//   Приймаються лише id з опублікованого TV-конфігу (screens); невідомий id → 202 {ok:true, accepted:false} без запису.
//   Запис умовний (не частіше ніж раз на 50 с на екран); при повній таблиці витісняється найстаріший екран.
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
import { readPublishedTvConfig } from "./tv-config.js";

export const MAX_BODY_BYTES = 512;
export const MAX_SCREENS = 100;
export const ONLINE_THRESHOLD_MS = 150_000;
export const IP_WINDOW_MS = 60_000;
export const IP_MAX_REQUESTS = 10;
export const SCREEN_MIN_INTERVAL_MS = 25_000;
// Рядок екрана в D1 оновлюється не частіше, ніж раз на 50 с (heartbeat кіоску — раз на 60 с).
export const HEARTBEAT_WRITE_INTERVAL_MS = 50_000;
// Скільки ізолят тримає набір id з опублікованого TV-конфігу.
export const KNOWN_IDS_TTL_MS = 60_000;
const MAX_RATE_ENTRIES = 2_000;

const ipWindowCounts = new Map();
const screenCooldowns = new Map();
let knownIdsCache = new WeakMap();

export function resetTvHeartbeatRateLimitForTests() {
  ipWindowCounts.clear();
  screenCooldowns.clear();
  knownIdsCache = new WeakMap();
}

// Набір id екранів з опублікованого TV-конфігу (читається з D1 так само, як GET /api/tv-config), кеш ≤ 60 с.
async function getKnownScreenIds(db, now) {
  const cached = knownIdsCache.get(db);
  if (cached && cached.expiresAt > now) return cached.ids;
  const cfg = await readPublishedTvConfig(db);
  const ids = new Set(
    (Array.isArray(cfg?.screens) ? cfg.screens : [])
      .map((s) => (s && typeof s.id === "string" ? s.id : ""))
      .filter((id) => isValidTvScreenId(id))
  );
  knownIdsCache.set(db, { ids, expiresAt: now + KNOWN_IDS_TTL_MS });
  return ids;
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
  let written = false;
  try {
    // Приймаємо лише id екранів з опублікованого TV-конфігу; невідомий id — 202 без жодного запису в D1.
    const knownIds = await getKnownScreenIds(db, now);
    if (!knownIds.has(screenId)) {
      return json({ ok: true, accepted: false }, 202, { "Cache-Control": "no-store" });
    }

    await ensureTvScreensSchema(db);
    // Умовний запис: рядок оновлюється не частіше ніж раз на HEARTBEAT_WRITE_INTERVAL_MS.
    const updated = await db
      .prepare(
        `UPDATE tv_screens SET width = ?1, height = ?2, last_seen = ?3
         WHERE screen_id = ?4 AND last_seen < ?5`
      )
      .bind(width, height, now, screenId, now - HEARTBEAT_WRITE_INTERVAL_MS)
      .run();
    written = Number(updated?.meta?.changes) > 0;

    if (!written) {
      const existing = await db
        .prepare("SELECT screen_id FROM tv_screens WHERE screen_id = ?1")
        .bind(screenId)
        .first();
      if (!existing) {
        // Новий рядок. Таблиця повна — витісняємо екрани, які найдовше не виходили на зв'язок.
        const countRow = await db.prepare("SELECT COUNT(*) AS cnt FROM tv_screens").first();
        const count = Number(countRow?.cnt) || 0;
        if (count >= MAX_SCREENS) {
          await db
            .prepare(
              `DELETE FROM tv_screens WHERE screen_id IN
                 (SELECT screen_id FROM tv_screens ORDER BY last_seen ASC LIMIT ?1)`
            )
            .bind(count - MAX_SCREENS + 1)
            .run();
        }
        const inserted = await db
          .prepare(
            `INSERT INTO tv_screens (screen_id, width, height, last_seen)
             VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(screen_id) DO NOTHING`
          )
          .bind(screenId, width, height, now)
          .run();
        written = Number(inserted?.meta?.changes) > 0;
      }
    }
  } catch {
    return dbUnavailable();
  }

  return json(
    { ok: true, accepted: true, written, screen: screenId, width, height, lastSeen: now },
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
