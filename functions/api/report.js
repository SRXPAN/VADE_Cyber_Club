// POST /api/report — агент кожного ПК надсилає свій стан.
// Заголовок: Authorization: Bearer <per-PC HMAC токен або legacy AGENT_TOKEN/VADE_TOKEN>
// DELETE /api/report?id=pc07 — адмінська операція (лише ADMIN_TOKEN або VADE_TOKEN).

import {
  ensureSchema,
  json,
  errorJson,
  dbUnavailable,
  authErrorResponse,
  readJsonWithLimit,
  nowSec,
  STATES,
  invalidateEdgeCache,
  runBackground,
} from "../_lib/pcs.js";
import {
  bearer,
  checkAuthRateLimit,
  failAuth,
  verifyPcAuth,
  verifyAdminAuth,
} from "../_lib/auth.js";

const ID_RE = /^[A-Za-z0-9_-]{1,32}$/;
const MAX_BODY_BYTES = 8192;
const clip = (value, max) => String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max);

export async function onRequestPost(ctx) {
  const { request, env } = ctx;
  if (!env.DB) return dbUnavailable();

  const rl = checkAuthRateLimit(request);
  if (!rl.ok) return authErrorResponse(rl);

  if (!bearer(request)) {
    return authErrorResponse(failAuth(request));
  }

  const parsed = await readJsonWithLimit(request, MAX_BODY_BYTES);
  if (!parsed.ok) return parsed.response;

  const body = parsed.data;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return errorJson("bad_payload", "Invalid payload", 400);
  }

  const id = typeof body.id === "string" ? body.id.trim() : "";
  if (!ID_RE.test(id)) return errorJson("bad_id", "Invalid id", 400);

  const auth = await verifyPcAuth(request, env, id);
  if (!auth.ok) return authErrorResponse(auth);

  const state = typeof body.state === "string" ? body.state.trim() : "";
  if (!STATES.includes(state)) return errorJson("bad_state", "Invalid state", 400);

  const name = clip(body.name, 40) || id;
  const zone = clip(body.zone, 40);
  const pos = Number.isFinite(Number(body.pos)) ? Math.trunc(Number(body.pos)) : 0;
  const detail = clip(body.detail, 200);
  const now = nowSec();

  try {
    await ensureSchema(env.DB);
    // since — коли ПК перейшов у поточний стан. Не змінюється, поки стан той самий.
    await env.DB.prepare(
      `INSERT INTO pcs (id, name, zone, pos, state, since, seen, detail)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, ?7)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         zone = excluded.zone,
         pos = excluded.pos,
         since = CASE WHEN pcs.state = excluded.state AND pcs.seen > ?6 - ?8 THEN pcs.since ELSE excluded.since END,
         state = excluded.state,
         seen = excluded.seen,
         detail = excluded.detail`
    )
      .bind(id, name, zone, pos, state, now, detail, 600)
      .run();
  } catch {
    return dbUnavailable();
  }

  runBackground(ctx, invalidateEdgeCache(request, ["/api/status"]));
  return json({ ok: true, now }, 200, { "Cache-Control": "no-store" });
}

// Видалити ПК зі списку (лише для адміністратора): DELETE /api/report?id=pc07
export async function onRequestDelete(ctx) {
  const { request, env } = ctx;
  if (!env.DB) return dbUnavailable();

  const auth = await verifyAdminAuth(request, env);
  if (!auth.ok) return authErrorResponse(auth);

  const id = new URL(request.url).searchParams.get("id") || "";
  if (!ID_RE.test(id)) return errorJson("bad_id", "Invalid id", 400);

  let result;
  try {
    await ensureSchema(env.DB);
    result = await env.DB.prepare("DELETE FROM pcs WHERE id = ?1").bind(id).run();
  } catch {
    return dbUnavailable();
  }

  runBackground(ctx, invalidateEdgeCache(request, ["/api/status"]));
  return json({ ok: true, deleted: result.meta?.changes ?? 0 }, 200, { "Cache-Control": "no-store" });
}

export function onRequest() {
  return errorJson("method_not_allowed", "Method not allowed", 405, { Allow: "POST, DELETE" });
}
