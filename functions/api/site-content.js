// GET  /api/site-content — публічний контент сайту (збережені зміни з D1, Edge Cache 15 с).
// POST /api/site-content — оновлення повного документа контенту (Authorization: Bearer <VADE_TOKEN або ADMIN_TOKEN>).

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
  SITE_CONTENT_SCHEMA_VERSION,
  MAX_SITE_CONTENT_BYTES,
  validateSiteContentPayload,
  sanitizeSiteContent,
  ensureSiteContentSchema,
  commitSiteContent,
} from "../_lib/site-content.js";

export { sanitizeSiteContent, MAX_SITE_CONTENT_BYTES };

export async function onRequestGet(ctx) {
  const { request, env } = ctx;
  if (!env.DB) return dbUnavailable();

  const cached = await matchEdgeCache(request, "/api/site-content");
  if (cached) return cached;

  const db = env.DB;
  let row;
  try {
    await ensureSiteContentSchema(db);
    row = await db.prepare("SELECT json, updated_at FROM site_content WHERE id = 1").first();
  } catch {
    return dbUnavailable();
  }

  if (!row || !row.json) {
    const response = json({ schemaVersion: SITE_CONTENT_SCHEMA_VERSION, updatedAt: 0 }, 200, {
      "Cache-Control": "public, max-age=15",
    });
    runBackground(ctx, putEdgeCache(request, "/api/site-content", response.clone()));
    return response;
  }

  try {
    const parsed = JSON.parse(row.json);
    const clean = sanitizeSiteContent(parsed);
    if (!clean) {
      return json({ schemaVersion: SITE_CONTENT_SCHEMA_VERSION, updatedAt: 0 }, 200, {
        "Cache-Control": "no-store",
      });
    }
    const updatedAt = Number(row.updated_at) || 0;
    const response = json({ ...clean, updatedAt }, 200, { "Cache-Control": "public, max-age=15" });
    runBackground(ctx, putEdgeCache(request, "/api/site-content", response.clone()));
    return response;
  } catch {
    return json({ schemaVersion: SITE_CONTENT_SCHEMA_VERSION, updatedAt: 0 }, 200, {
      "Cache-Control": "no-store",
    });
  }
}

export async function onRequestPost(ctx) {
  const { request, env } = ctx;
  if (!env.DB) return dbUnavailable();

  const auth = await verifyAdminAuth(request, env);
  if (!auth.ok) return authErrorResponse(auth);

  const bodyResult = await readJsonWithLimit(request, MAX_SITE_CONTENT_BYTES);
  if (!bodyResult.ok) return bodyResult.response;

  const parsed = bodyResult.data;
  const validationError = validateSiteContentPayload(parsed);
  if (validationError) {
    return errorJson(validationError.code, validationError.message, validationError.status);
  }

  const clean = sanitizeSiteContent(parsed);
  if (!clean) {
    return errorJson("bad_payload", "Invalid payload", 400);
  }

  const note =
    typeof parsed.note === "string"
      ? parsed.note
      : request.headers.get("X-Site-Content-Note") || "";

  let saved;
  try {
    saved = await commitSiteContent(env.DB, clean, note);
  } catch {
    return dbUnavailable();
  }

  if (!saved.ok) {
    return errorJson(saved.code, saved.message, saved.status);
  }

  runBackground(ctx, invalidateEdgeCache(request, ["/api/site-content"]));
  return json(
    {
      ok: true,
      schemaVersion: clean.schemaVersion,
      updatedAt: saved.updatedAt,
      bytes: saved.bytes,
    },
    200,
    { "Cache-Control": "no-store" }
  );
}

export function onRequest() {
  return errorJson("method_not_allowed", "Method not allowed", 405, { Allow: "GET, POST" });
}
