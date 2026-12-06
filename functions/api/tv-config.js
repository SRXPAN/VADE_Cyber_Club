// GET  /api/tv-config — публічна конфігурація TV-екрана клубу (банери 16:9 + QR-картки + мова/інтервал).
// POST /api/tv-config — оновлення з адмін-панелі (Authorization: Bearer <ADMIN_TOKEN або VADE_TOKEN>).
//
// Дані зберігаються у Cloudflare D1 (нарізка чанками по 64 КБ у таблиці tv_config_chunks),
// щоб без ліміту на розмір одного рядка безпечно тримати оптимізовані WebP/PNG/JPEG-зображення до ~4 МБ.

import {
  json,
  errorJson,
  dbUnavailable,
  authErrorResponse,
  readJsonWithLimit,
  matchEdgeCache,
  putEdgeCache,
  invalidateEdgeCache,
  runBackground,
} from "../_lib/pcs.js";
import { verifyAdminAuth } from "../_lib/auth.js";
import {
  TV_SCHEMA_VERSION,
  SUPPORTED_TV_SCHEMA_VERSIONS,
  TV_PUBLIC_MAX_BODY_BYTES,
  DEFAULT_TV_SCENE_ID,
  defaultPublicTvConfig,
  validatePublicTvPayload,
  sanitizePublicTvConfig,
} from "../_lib/tv-schema.js";
import { isWifiQrText, looksLikeWifiLabel } from "../_lib/wifi.js";

const CHUNK_SIZE = 65536;
const MAX_BODY_BYTES = TV_PUBLIC_MAX_BODY_BYTES;
// Скільки сирих елементів перевіряє validatePublicTvPayload (див. згенерований tv-schema.js).
const VALIDATE_SCAN_LIMIT = 64;

export { TV_SCHEMA_VERSION, SUPPORTED_TV_SCHEMA_VERSIONS };
export const defaultTvConfig = defaultPublicTvConfig;

// ---- Поведінка лише сайту навколо згенерованої схеми (правила 02, синхронні з packages/protocol/src/tv.ts) ----
// Рішення приймаються на СИРИХ полях картки — до будь-якого очищення чи обрізання тексту.

function parseScope(raw) {
  const s = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  return s === "lan" || s === "public" || s === "both" ? s : null;
}

// Картки, які ніколи не потрапляють на публічний сайт: вимкнені, 'lan', з Wi-Fi у qrText або "WIFI:" у підписах.
function isDroppedCard(item) {
  if (!item || typeof item !== "object") return false;
  if (item.enabled === false) return true;
  const scope =
    parseScope(item.scope) ??
    (isWifiQrText(item.qrText) || looksLikeWifiLabel(item.label, item.sublabel) ? "lan" : "both");
  if (scope === "lan") return true;
  return isWifiQrText(item.qrText) || isWifiQrText(item.label) || isWifiQrText(item.sublabel);
}

// Сирий об'єкт без карток, які буде відкинуто, і без вимкнених слайдів (ліміти рахуються лише для публічних).
function withoutDroppedItems(src) {
  if (!src || typeof src !== "object" || Array.isArray(src)) return src;
  const out = { ...src };
  if (Array.isArray(src.slides)) out.slides = src.slides.filter((s) => !(s && typeof s === "object" && s.enabled === false));
  if (Array.isArray(src.qrCards)) out.qrCards = src.qrCards.filter((c) => !isDroppedCard(c));
  return out;
}

// Екрани на публічному сайті — лише {id, sceneId, schedule?, seasonalTheme?} (завдання 14–15): назви екранів
// (місця в клубі) не публікуються ні в D1 (POST), ні в GET, навіть якщо згенерована схема ще їх пропускає.
// schedule і seasonalTheme уже очищені згенерованою схемою (години, дні 0–6, відомі сцени, відома тема).
function publicScreens(screens) {
  if (!Array.isArray(screens)) return [];
  return screens
    .filter((s) => s && typeof s === "object" && typeof s.id === "string")
    .map((s) => ({
      id: s.id,
      sceneId: typeof s.sceneId === "string" ? s.sceneId : DEFAULT_TV_SCENE_ID,
      ...(Array.isArray(s.schedule) && s.schedule.length ? { schedule: s.schedule } : {}),
      ...(s.seasonalTheme === "snow" || s.seasonalTheme === "halloween" || s.seasonalTheme === "none"
        ? { seasonalTheme: s.seasonalTheme }
        : {}),
    }));
}

// Публічний санітайзер: згенерована схема + відкидання на сирих полях (і для POST, і для старих рядків D1 на GET).
export function sanitizeTvConfig(raw, fallbackUpdatedAt) {
  const clean = sanitizePublicTvConfig(withoutDroppedItems(raw), fallbackUpdatedAt);
  return { ...clean, screens: publicScreens(clean.screens) };
}

// Валідація POST: картки, які все одно буде відкинуто, не валідуються —
// старий лаунчер із Wi-Fi-паролем на кшталт "a://b" не має отримати 400.
function validateTvPayload(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return validatePublicTvPayload(raw);
  const qrCards = Array.isArray(raw.qrCards)
    ? raw.qrCards.slice(0, VALIDATE_SCAN_LIMIT).filter((c) => !isDroppedCard(c))
    : raw.qrCards;
  return validatePublicTvPayload({ ...raw, qrCards });
}

function isMetaRequest(request) {
  try {
    return new URL(request.url).searchParams.get("meta") === "1";
  } catch {
    return false;
  }
}

const tvSchemaReadyDbs = new WeakSet();
async function ensureTvSchema(db) {
  if (tvSchemaReadyDbs.has(db)) return;
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS tv_config_meta (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        updated_at INTEGER NOT NULL,
        total_bytes INTEGER NOT NULL,
        chunk_count INTEGER NOT NULL
      )`
    )
    .run();
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS tv_config_chunks (
        idx INTEGER PRIMARY KEY,
        data TEXT NOT NULL
      )`
    )
    .run();
  tvSchemaReadyDbs.add(db);
}

// Опублікований конфіг прямо з D1 (ті самі таблиці й санітайзер, що й GET, але без edge-кешу).
// null — якщо конфіг ще не публікувався або рядки D1 пошкоджені; помилки D1 прокидаються викликачу.
export async function readPublishedTvConfig(db) {
  await ensureTvSchema(db);
  const [metaRes, chunksRes] = await db.batch([
    db.prepare("SELECT updated_at, total_bytes, chunk_count FROM tv_config_meta WHERE id = 1"),
    db.prepare("SELECT data FROM tv_config_chunks ORDER BY idx ASC"),
  ]);
  const meta = metaRes?.results?.[0];
  const chunks = chunksRes?.results || [];
  if (!meta || !chunks.length) return null;
  try {
    return sanitizeTvConfig(JSON.parse(chunks.map((r) => r.data).join("")), Number(meta.updated_at) || 0);
  } catch {
    return null;
  }
}

// GET /api/tv-config?meta=1 — лише {"updatedAt": <число|null>} для перевірки актуальності з лаунчера
// без завантаження всього конфігу з картинками. Edge-кеш НЕ використовується (ключ кешу не враховує query),
// тож meta-відповідь ніколи не віддасться на звичайний GET і навпаки.
async function getTvConfigMeta(env) {
  const db = env.DB;
  let row;
  try {
    await ensureTvSchema(db);
    const res = await db.prepare("SELECT updated_at, total_bytes, chunk_count FROM tv_config_meta WHERE id = 1").all();
    row = res?.results?.[0];
  } catch {
    return dbUnavailable();
  }
  const updatedAt = row && typeof row.updated_at === "number" && Number.isFinite(row.updated_at) ? row.updated_at : null;
  return json({ updatedAt }, 200, { "Cache-Control": "no-store" });
}

export async function onRequestGet(ctx) {
  const { request, env } = ctx;
  if (!env.DB) return dbUnavailable();

  if (isMetaRequest(request)) return getTvConfigMeta(env);

  const cached = await matchEdgeCache(request, "/api/tv-config");
  if (cached) return cached;

  const db = env.DB;
  let metaRes;
  let chunksRes;
  try {
    await ensureTvSchema(db);
    [metaRes, chunksRes] = await db.batch([
      db.prepare("SELECT updated_at, total_bytes, chunk_count FROM tv_config_meta WHERE id = 1"),
      db.prepare("SELECT data FROM tv_config_chunks ORDER BY idx ASC"),
    ]);
  } catch {
    return dbUnavailable();
  }

  const meta = metaRes.results?.[0];
  const chunks = chunksRes.results || [];
  if (!meta || !chunks.length) {
    const response = json(defaultTvConfig(), 200, { "Cache-Control": "public, max-age=15" });
    runBackground(ctx, putEdgeCache(request, "/api/tv-config", response.clone()));
    return response;
  }

  try {
    const raw = chunks.map((r) => r.data).join("");
    const parsed = JSON.parse(raw);
    const clean = sanitizeTvConfig(parsed, Number(meta.updated_at) || 0);
    const response = json(clean, 200, { "Cache-Control": "public, max-age=15" });
    runBackground(ctx, putEdgeCache(request, "/api/tv-config", response.clone()));
    return response;
  } catch {
    return json(defaultTvConfig(), 200, { "Cache-Control": "no-store" });
  }
}

export async function onRequestPost(ctx) {
  const { request, env } = ctx;
  if (!env.DB) return dbUnavailable();

  const auth = await verifyAdminAuth(request, env);
  if (!auth.ok) return authErrorResponse(auth);

  const bodyResult = await readJsonWithLimit(request, MAX_BODY_BYTES);
  if (!bodyResult.ok) return bodyResult.response;

  const parsed = bodyResult.data;
  const validationError = validateTvPayload(parsed);
  if (validationError) {
    return errorJson(validationError.code, validationError.message, validationError.status);
  }

  const clean = sanitizeTvConfig(parsed);
  if (!clean.updatedAt) clean.updatedAt = Date.now();
  const serialized = JSON.stringify(clean);
  const totalBytes = new TextEncoder().encode(serialized).byteLength;
  if (totalBytes > MAX_BODY_BYTES) return errorJson("payload_too_large", "Payload too large", 413);

  const chunks = [];
  for (let i = 0; i < serialized.length; i += CHUNK_SIZE) {
    chunks.push(serialized.slice(i, i + CHUNK_SIZE));
  }

  const db = env.DB;
  try {
    await ensureTvSchema(db);
    const stmts = [db.prepare("DELETE FROM tv_config_chunks")];
    chunks.forEach((chunk, idx) => {
      stmts.push(db.prepare("INSERT INTO tv_config_chunks (idx, data) VALUES (?1, ?2)").bind(idx, chunk));
    });
    stmts.push(
      db
        .prepare(
          `INSERT OR REPLACE INTO tv_config_meta (id, updated_at, total_bytes, chunk_count)
           VALUES (1, ?1, ?2, ?3)`
        )
        .bind(clean.updatedAt, totalBytes, chunks.length)
    );
    await db.batch(stmts);
  } catch {
    return dbUnavailable();
  }

  runBackground(ctx, invalidateEdgeCache(request, ["/api/tv-config"]));
  return json(
    {
      ok: true,
      updatedAt: clean.updatedAt,
      slides: clean.slides.length,
      qrCards: clean.qrCards.length,
      bytes: totalBytes,
    },
    200,
    { "Cache-Control": "no-store" }
  );
}

export function onRequest() {
  return errorJson("method_not_allowed", "Method not allowed", 405, { Allow: "GET, POST" });
}
