// GET    /api/media — список файлів у R2 медіатеці (Bearer <VADE_TOKEN або ADMIN_TOKEN>).
// POST   /api/media — завантаження WebP/JPEG/PNG (до 2 МБ) або MP4/WebM (до 30 МБ) з перевіркою сигнатури й дедуплікацією за SHA-256.
// DELETE /api/media — видалення файлу (?key= або JSON { key }).

import {
  json,
  errorJson,
  authErrorResponse,
  readJsonWithLimit,
  invalidateEdgeCache,
  runBackground,
} from "../_lib/pcs.js";
import { verifyAdminAuth } from "../_lib/auth.js";
import {
  MEDIA_KEY_RE,
  MEDIA_MAX_VIDEO_BYTES,
  detectMediaSignature,
  sha256Hex,
  makeMediaKey,
  r2Unavailable,
  formatR2Item,
  readMediaUploadBytes,
} from "../_lib/media.js";

export async function onRequestGet(ctx) {
  const { request, env } = ctx;
  const auth = await verifyAdminAuth(request, env);
  if (!auth.ok) return authErrorResponse(auth);
  if (!env.MEDIA) return r2Unavailable();

  let listed;
  try {
    listed = await env.MEDIA.list({ limit: 1000 });
  } catch {
    return r2Unavailable();
  }

  const items = (listed?.objects || [])
    .filter((obj) => MEDIA_KEY_RE.test(obj.key || ""))
    .map((obj) => formatR2Item(obj, obj.key))
    .sort((a, b) => Date.parse(b.uploadedAt) - Date.parse(a.uploadedAt));

  return json({ ok: true, items }, 200, { "Cache-Control": "no-store" });
}

export async function onRequestPost(ctx) {
  const { request, env } = ctx;
  const auth = await verifyAdminAuth(request, env);
  if (!auth.ok) return authErrorResponse(auth);
  if (!env.MEDIA) return r2Unavailable();

  const bodyResult = await readMediaUploadBytes(request, MEDIA_MAX_VIDEO_BYTES);
  if (!bodyResult.ok) return bodyResult.response;

  const bytes = bodyResult.bytes;
  const sig = detectMediaSignature(bytes);
  if (!sig) {
    return errorJson("unsupported_media_type", "Unsupported or invalid media file signature", 415);
  }
  if (bytes.byteLength > sig.maxBytes) {
    return errorJson(
      "payload_too_large",
      sig.kind === "image" ? "Image exceeds 2 MB limit" : "Video exceeds 30 MB limit",
      413
    );
  }

  const sha256 = await sha256Hex(bytes);
  const key = makeMediaKey(sha256, sig.ext);

  let existing;
  try {
    existing = await env.MEDIA.head(key);
  } catch {
    return r2Unavailable();
  }

  if (existing) {
    return json(
      { ok: true, deduplicated: true, item: formatR2Item(existing, key, sig) },
      200,
      { "Cache-Control": "no-store" }
    );
  }

  let stored;
  try {
    stored = await env.MEDIA.put(key, bytes, {
      httpMetadata: {
        contentType: sig.contentType,
        cacheControl: "public, max-age=31536000, immutable",
      },
      customMetadata: {
        sha256,
        kind: sig.kind,
      },
    });
  } catch {
    return r2Unavailable();
  }

  const item = formatR2Item(
    stored || { size: bytes.byteLength, uploaded: new Date() },
    key,
    sig
  );
  if (!item.size) item.size = bytes.byteLength;

  return json({ ok: true, deduplicated: false, item }, 201, { "Cache-Control": "no-store" });
}

export async function onRequestDelete(ctx) {
  const { request, env } = ctx;
  const auth = await verifyAdminAuth(request, env);
  if (!auth.ok) return authErrorResponse(auth);
  if (!env.MEDIA) return r2Unavailable();

  const url = new URL(request.url);
  let key = (url.searchParams.get("key") || "").trim();
  if (!key) {
    const bodyResult = await readJsonWithLimit(request, 2048);
    if (!bodyResult.ok) return bodyResult.response;
    key = typeof bodyResult.data?.key === "string" ? bodyResult.data.key.trim() : "";
  }

  if (!MEDIA_KEY_RE.test(key)) {
    return errorJson("bad_key", "Invalid media key", 400);
  }
  const normalizedKey = key.toLowerCase();

  let existing;
  try {
    existing = await env.MEDIA.head(normalizedKey);
    if (!existing) {
      return errorJson("not_found", "Media file not found", 404);
    }
    await env.MEDIA.delete(normalizedKey);
  } catch {
    return r2Unavailable();
  }

  runBackground(ctx, invalidateEdgeCache(request, [`/media/${normalizedKey}`]));
  return json({ ok: true, deleted: normalizedKey }, 200, { "Cache-Control": "no-store" });
}

export function onRequest() {
  return errorJson("method_not_allowed", "Method not allowed", 405, { Allow: "GET, POST, DELETE" });
}
