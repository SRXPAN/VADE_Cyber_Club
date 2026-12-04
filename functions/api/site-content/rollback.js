// POST /api/site-content/rollback — відкат контенту сайту до збереженої версії { id } (Authorization: Bearer <VADE_TOKEN або ADMIN_TOKEN>).

import {
  json,
  errorJson,
  dbUnavailable,
  authErrorResponse,
  readJsonWithLimit,
  invalidateEdgeCache,
  runBackground,
} from "../../_lib/pcs.js";
import { verifyAdminAuth } from "../../_lib/auth.js";
import {
  sanitizeSiteContent,
  ensureSiteContentSchema,
  commitSiteContent,
} from "../../_lib/site-content.js";

export async function onRequestPost(ctx) {
  const { request, env } = ctx;
  if (!env.DB) return dbUnavailable();

  const auth = await verifyAdminAuth(request, env);
  if (!auth.ok) return authErrorResponse(auth);

  const bodyResult = await readJsonWithLimit(request, 4096);
  if (!bodyResult.ok) return bodyResult.response;

  const id = bodyResult.data?.id;
  if (!Number.isInteger(id) || id <= 0) {
    return errorJson("bad_payload", "Invalid version id", 400);
  }

  const db = env.DB;
  let row;
  try {
    await ensureSiteContentSchema(db);
    row = await db
      .prepare("SELECT id, json, created_at, note FROM site_content_versions WHERE id = ?1")
      .bind(id)
      .first();
  } catch {
    return dbUnavailable();
  }

  if (!row || !row.json) {
    return errorJson("not_found", "Version not found", 404);
  }

  let parsed;
  try {
    parsed = JSON.parse(row.json);
  } catch {
    return errorJson("bad_version_data", "Stored version is invalid", 500);
  }

  const clean = sanitizeSiteContent(parsed);
  if (!clean) {
    return errorJson("bad_version_data", "Stored version is invalid", 500);
  }

  let saved;
  try {
    saved = await commitSiteContent(db, clean, `rollback:${id}`);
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
      rolledBackTo: id,
      updatedAt: saved.updatedAt,
      bytes: saved.bytes,
    },
    200,
    { "Cache-Control": "no-store" }
  );
}

export function onRequest() {
  return errorJson("method_not_allowed", "Method not allowed", 405, { Allow: "POST" });
}
