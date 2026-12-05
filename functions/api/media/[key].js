// DELETE /api/media/<key> — видалення медіафайлу з R2 (Bearer <VADE_TOKEN або ADMIN_TOKEN>).

import { json, errorJson, authErrorResponse, invalidateEdgeCache, runBackground } from "../../_lib/pcs.js";
import { verifyAdminAuth } from "../../_lib/auth.js";
import { MEDIA_KEY_RE, r2Unavailable } from "../../_lib/media.js";

export async function onRequestDelete(ctx) {
  const { request, env, params } = ctx;
  const auth = await verifyAdminAuth(request, env);
  if (!auth.ok) return authErrorResponse(auth);
  if (!env.MEDIA) return r2Unavailable();

  const rawKey = typeof params?.key === "string" ? params.key.trim() : "";
  if (!MEDIA_KEY_RE.test(rawKey)) {
    return errorJson("bad_key", "Invalid media key", 400);
  }
  const key = rawKey.toLowerCase();

  try {
    const existing = await env.MEDIA.head(key);
    if (!existing) {
      return errorJson("not_found", "Media file not found", 404);
    }
    await env.MEDIA.delete(key);
  } catch {
    return r2Unavailable();
  }

  runBackground(ctx, invalidateEdgeCache(request, [`/media/${key}`]));
  return json({ ok: true, deleted: key }, 200, { "Cache-Control": "no-store" });
}

export function onRequest() {
  return errorJson("method_not_allowed", "Method not allowed", 405, { Allow: "DELETE" });
}
