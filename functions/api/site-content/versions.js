// GET /api/site-content/versions — останні 30 версій контенту сайту (Authorization: Bearer <VADE_TOKEN або ADMIN_TOKEN>).

import { json, errorJson, dbUnavailable, authErrorResponse } from "../../_lib/pcs.js";
import { verifyAdminAuth } from "../../_lib/auth.js";
import { MAX_SITE_CONTENT_VERSIONS, ensureSiteContentSchema } from "../../_lib/site-content.js";

export async function onRequestGet(ctx) {
  const { request, env } = ctx;
  if (!env.DB) return dbUnavailable();

  const auth = await verifyAdminAuth(request, env);
  if (!auth.ok) return authErrorResponse(auth);

  const db = env.DB;
  let res;
  try {
    await ensureSiteContentSchema(db);
    res = await db
      .prepare(
        `SELECT id, created_at, note, length(json) AS bytes
         FROM site_content_versions
         ORDER BY id DESC
         LIMIT ?1`
      )
      .bind(MAX_SITE_CONTENT_VERSIONS)
      .all();
  } catch {
    return dbUnavailable();
  }

  const versions = (res.results || []).map((row) => ({
    id: row.id,
    createdAt: Number(row.created_at) || 0,
    note: typeof row.note === "string" ? row.note : "",
    bytes: Number(row.bytes) || 0,
  }));

  return json({ ok: true, versions }, 200, { "Cache-Control": "no-store" });
}

export function onRequest() {
  return errorJson("method_not_allowed", "Method not allowed", 405, { Allow: "GET" });
}
