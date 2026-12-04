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
  defaultPublicTvConfig,
  validatePublicTvPayload,
  sanitizePublicTvConfig,
} from "../_lib/tv-schema.js";

const CHUNK_SIZE = 65536;
const MAX_BODY_BYTES = TV_PUBLIC_MAX_BODY_BYTES;

export { TV_SCHEMA_VERSION, SUPPORTED_TV_SCHEMA_VERSIONS };
export const defaultTvConfig = defaultPublicTvConfig;
export const sanitizeTvConfig = sanitizePublicTvConfig;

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
  const validationError = validatePublicTvPayload(parsed);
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
