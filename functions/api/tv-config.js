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

const CHUNK_SIZE = 65536;
const MAX_BODY_BYTES = 4 * 1024 * 1024;
// SVG виключено для запобігання XSS через активний XML/SVG-контент
const SAFE_DATA_IMAGE_RE = /^data:image\/(?:webp|jpeg|jpg|png);base64,[A-Za-z0-9+/=]+$/i;
const SAFE_LOCAL_ASSET_RE = /^\/tv-assets\/[a-f0-9]{16}\.(?:webp|jpg|jpeg|png)$/i;
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const UNSAFE_URI_SCHEME_RE = /^(?:javascript|vbscript|data|file|blob|about|filesystem):/i;
const HTTP_URL_RE = /^https?:\/\//i;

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

export function defaultTvConfig() {
  return {
    updatedAt: 0,
    lang: "pl",
    defaultSlideDurationSec: 8,
    slides: [],
    qrCards: [],
  };
}

function isSafeImageRef(v) {
  if (typeof v !== "string") return false;
  const s = v.trim();
  if (!s || s.length > 1_500_000) return false;
  return SAFE_DATA_IMAGE_RE.test(s) || SAFE_LOCAL_ASSET_RE.test(s);
}

const INVISIBLE_FORMAT_RE = /[\u0000-\u001f\u007f\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;
const INVISIBLE_OR_SPACE_RE = /[\s\u0000-\u0020\u007f\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;

function isSafeQrText(v) {
  if (typeof v !== "string") return false;
  const cleaned = v.replace(INVISIBLE_FORMAT_RE, "").trim().slice(0, 500);
  if (!cleaned) return true;
  // Видаляємо будь-які пробільні й невидимі Unicode-символи, щоб заблокувати "\u00A0javascript:" або "java\tscript:"
  const collapsed = v.replace(INVISIBLE_OR_SPACE_RE, "");
  if (UNSAFE_URI_SCHEME_RE.test(collapsed)) return false;
  if (/:\/\//.test(collapsed) && (!HTTP_URL_RE.test(collapsed) || !HTTP_URL_RE.test(cleaned))) {
    return false;
  }
  return true;
}

function sanitizeQrText(v) {
  if (typeof v !== "string" || !isSafeQrText(v)) return "";
  return v.replace(INVISIBLE_FORMAT_RE, "").trim().slice(0, 500);
}

function isWifiQrText(v) {
  return typeof v === "string" && /^WIFI:/i.test(v.replace(INVISIBLE_OR_SPACE_RE, ""));
}

function normalizeScope(rawScope, qrText) {
  if (rawScope === "lan" || rawScope === "public" || rawScope === "both") return rawScope;
  return isWifiQrText(qrText) ? "lan" : "both";
}

function validateTvPayload(raw) {
  for (const item of (Array.isArray(raw.slides) ? raw.slides : []).slice(0, 64)) {
    if (!item || typeof item !== "object") continue;
    if (typeof item.imageDataUrl === "string" && item.imageDataUrl.trim() && !isSafeImageRef(item.imageDataUrl)) {
      return errorJson("bad_image", "Unsupported image format", 400);
    }
  }
  for (const item of (Array.isArray(raw.qrCards) ? raw.qrCards : []).slice(0, 64)) {
    if (!item || typeof item !== "object") continue;
    for (const field of [item.qrImageDataUrl, item.bgImageDataUrl]) {
      if (typeof field === "string" && field.trim() && !isSafeImageRef(field)) {
        return errorJson("bad_image", "Unsupported image format", 400);
      }
    }
    if (typeof item.qrText === "string" && item.qrText.trim() && !isSafeQrText(item.qrText)) {
      return errorJson("bad_qr_text", "Unsafe QR text", 400);
    }
    if (typeof item.bgColor === "string" && item.bgColor.trim() && !HEX_COLOR_RE.test(item.bgColor.trim())) {
      return errorJson("bad_color", "Invalid color format", 400);
    }
  }
  return null;
}

function clampInt(v, min, max, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function normalizeLang(v) {
  if (v === "pl" || v === "ua" || v === "en") return v;
  if (v === "uk") return "ua";
  return "pl";
}

function cleanUniqueId(raw, used, prefix) {
  let id = typeof raw === "string" ? raw.trim().replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48) : "";
  if (!id || used.has(id)) {
    let n = used.size + 1;
    while (used.has(`${prefix}-${n}`)) n++;
    id = `${prefix}-${n}`;
  }
  used.add(id);
  return id;
}

export function sanitizeTvConfig(raw) {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const defaultSlideDurationSec = clampInt(src.defaultSlideDurationSec, 5, 30, 8);
  const updatedAtRaw = Number(src.updatedAt);
  const updatedAt = Number.isFinite(updatedAtRaw) && updatedAtRaw > 0 ? Math.floor(updatedAtRaw) : Date.now();

  const slideIds = new Set();
  const slides = [];
  for (const item of Array.isArray(src.slides) ? src.slides : []) {
    if (slides.length >= 8) break;
    if (!item || typeof item !== "object") continue;
    const imageDataUrl = isSafeImageRef(item.imageDataUrl) ? item.imageDataUrl.trim() : "";
    const mode = item.mode === "with_text" ? "with_text" : "image_only";
    const title = typeof item.title === "string" ? item.title.trim().slice(0, 120) : "";
    const subtitle = typeof item.subtitle === "string" ? item.subtitle.trim().slice(0, 220) : "";
    const durationSec =
      item.durationSec != null && item.durationSec !== ""
        ? clampInt(item.durationSec, 5, 30, defaultSlideDurationSec)
        : undefined;
    slides.push({
      id: cleanUniqueId(item.id, slideIds, "slide"),
      enabled: item.enabled !== false,
      imageDataUrl,
      mode,
      ...(title ? { title } : {}),
      ...(subtitle ? { subtitle } : {}),
      ...(durationSec !== undefined ? { durationSec } : {}),
    });
  }

  const cardIds = new Set();
  const qrCards = [];
  for (const item of Array.isArray(src.qrCards) ? src.qrCards : []) {
    if (qrCards.length >= 4) break;
    if (!item || typeof item !== "object") continue;
    const label = typeof item.label === "string" ? item.label.trim().slice(0, 40) : "";
    const sublabel = typeof item.sublabel === "string" ? item.sublabel.trim().slice(0, 60) : "";
    const qrSource = item.qrSource === "upload" ? "upload" : "generate";
    const qrText = sanitizeQrText(item.qrText);
    const scope = normalizeScope(item.scope, qrText);
    if (scope === "lan" || isWifiQrText(qrText)) continue;
    const qrImageDataUrl = isSafeImageRef(item.qrImageDataUrl) ? item.qrImageDataUrl.trim() : undefined;
    const bgType = item.bgType === "image" ? "image" : "color";
    const bgColorRaw = typeof item.bgColor === "string" ? item.bgColor.trim() : "";
    const bgColor = HEX_COLOR_RE.test(bgColorRaw) ? bgColorRaw.toLowerCase() : "#161b26";
    const bgImageDataUrl = isSafeImageRef(item.bgImageDataUrl) ? item.bgImageDataUrl.trim() : undefined;
    qrCards.push({
      id: cleanUniqueId(item.id, cardIds, "qr"),
      enabled: item.enabled !== false,
      label,
      ...(sublabel ? { sublabel } : {}),
      qrSource,
      ...(qrText ? { qrText } : {}),
      ...(qrImageDataUrl ? { qrImageDataUrl } : {}),
      bgType,
      bgColor,
      ...(bgImageDataUrl ? { bgImageDataUrl } : {}),
      scope,
    });
  }

  return {
    updatedAt,
    lang: normalizeLang(src.lang),
    defaultSlideDurationSec,
    slides,
    qrCards,
  };
}

export async function onRequestGet(ctx) {
  const { request, env } = ctx;
  if (!env.DB) return dbUnavailable();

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
    const clean = sanitizeTvConfig(parsed);
    if (!Number.isFinite(Number(parsed?.updatedAt))) clean.updatedAt = Number(meta.updated_at) || 0;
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
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return errorJson("bad_payload", "Invalid payload", 400);
  }

  const validationError = validateTvPayload(parsed);
  if (validationError) return validationError;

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
