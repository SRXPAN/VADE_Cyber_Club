// GET  /api/map-layout — публічна схема залу клубу (MapLayout v1: лише геометрія та номери столів).
// POST /api/map-layout — оновлення з адмін-панелі Vade Launcher (Authorization: Bearer <ADMIN_TOKEN або VADE_TOKEN>).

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
import { MAP_LIMITS, MAX_MAP_LAYOUT_BYTES, sanitizePublicMapLayout } from "../_lib/map-schema.js";

export { MAP_LIMITS };
export const MAX_BODY_BYTES = MAX_MAP_LAYOUT_BYTES;
export const sanitizeMapLayout = sanitizePublicMapLayout;

const mapSchemaReadyDbs = new WeakSet();
async function ensureMapSchema(db) {
  if (mapSchemaReadyDbs.has(db)) return;
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS map_layout (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      )`
    )
    .run();
  mapSchemaReadyDbs.add(db);
}

export async function onRequestGet(ctx) {
  const { request, env } = ctx;
  if (!env.DB) return dbUnavailable();

  const cached = await matchEdgeCache(request, "/api/map-layout");
  if (cached) return cached;

  const db = env.DB;
  let row;
  try {
    await ensureMapSchema(db);
    row = await db.prepare("SELECT json, updated_at FROM map_layout WHERE id = 1").first();
  } catch {
    return dbUnavailable();
  }

  if (!row || !row.json) {
    const response = json({ ok: true, layout: null, updatedAt: 0 }, 200, { "Cache-Control": "public, max-age=60" });
    runBackground(ctx, putEdgeCache(request, "/api/map-layout", response.clone()));
    return response;
  }

  try {
    const parsed = JSON.parse(row.json);
    const clean = sanitizeMapLayout(parsed);
    if (!clean) {
      return json({ ok: true, layout: null, updatedAt: 0 }, 200, { "Cache-Control": "no-store" });
    }
    const updatedAt = Number(row.updated_at) || 0;
    const response = json({ ...clean, updatedAt }, 200, { "Cache-Control": "public, max-age=60" });
    runBackground(ctx, putEdgeCache(request, "/api/map-layout", response.clone()));
    return response;
  } catch {
    return json({ ok: true, layout: null, updatedAt: 0 }, 200, { "Cache-Control": "no-store" });
  }
}

export async function onRequestPost(ctx) {
  const { request, env } = ctx;
  if (!env.DB) return dbUnavailable();

  const auth = await verifyAdminAuth(request, env);
  if (!auth.ok) return authErrorResponse(auth);

  const bodyResult = await readJsonWithLimit(request, MAX_BODY_BYTES);
  if (!bodyResult.ok) return bodyResult.response;

  const clean = sanitizeMapLayout(bodyResult.data);
  if (!clean) {
    return errorJson("bad_payload", "Invalid map layout", 400);
  }

  const serialized = JSON.stringify(clean);
  const totalBytes = new TextEncoder().encode(serialized).byteLength;
  if (totalBytes > MAX_BODY_BYTES) {
    return errorJson("payload_too_large", "Payload too large", 413);
  }

  const updatedAt = Date.now();
  const db = env.DB;
  try {
    await ensureMapSchema(db);
    await db
      .prepare(
        `INSERT OR REPLACE INTO map_layout (id, json, updated_at)
         VALUES (1, ?1, ?2)`
      )
      .bind(serialized, updatedAt)
      .run();
  } catch {
    return dbUnavailable();
  }

  runBackground(ctx, invalidateEdgeCache(request, ["/api/map-layout"]));
  return json(
    {
      ok: true,
      updatedAt,
      cols: clean.cols,
      rows: clean.rows,
      pcs: clean.pcs.length,
      bytes: totalBytes,
    },
    200,
    { "Cache-Control": "no-store" }
  );
}

export function onRequest() {
  return errorJson("method_not_allowed", "Method not allowed", 405, { Allow: "GET, POST" });
}
