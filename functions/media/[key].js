// GET / HEAD /media/<key> — публічна віддача файлів медіатеки з R2 (Cache-Control: immutable, підтримка Range для відео).

import { errorJson, matchEdgeCache, putEdgeCache, runBackground } from "../_lib/pcs.js";
import { MEDIA_KEY_RE, inferContentTypeFromKey, r2Unavailable } from "../_lib/media.js";

function mediaHeaders(obj, key, extra = {}) {
  const contentType = obj?.httpMetadata?.contentType || inferContentTypeFromKey(key).contentType;
  const headers = {
    "Content-Type": contentType,
    "Cache-Control": "public, max-age=31536000, immutable",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Accept-Ranges": "bytes",
    ...extra,
  };
  if (obj?.httpEtag || obj?.etag) {
    headers.ETag = String(obj.httpEtag || obj.etag);
  }
  return headers;
}

function parseByteRange(rangeHeader, totalSize) {
  const m = String(rangeHeader || "").trim().match(/^bytes=(\d*)-(\d*)$/i);
  if (!m || (!m[1] && !m[2]) || totalSize <= 0) return null;

  let start;
  let end;
  if (!m[1]) {
    const suffix = Number(m[2]);
    if (!Number.isFinite(suffix) || suffix <= 0) return null;
    start = Math.max(0, totalSize - suffix);
    end = totalSize - 1;
  } else {
    start = Number(m[1]);
    end = m[2] ? Math.min(Number(m[2]), totalSize - 1) : totalSize - 1;
  }

  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= totalSize) {
    return null;
  }
  return { start, end, length: end - start + 1 };
}

export async function onRequestHead(ctx) {
  const { env, params } = ctx;
  const rawKey = typeof params?.key === "string" ? params.key.trim() : "";
  if (!MEDIA_KEY_RE.test(rawKey)) {
    return errorJson("bad_key", "Invalid media key", 400);
  }
  if (!env.MEDIA) return r2Unavailable();

  const key = rawKey.toLowerCase();
  let head;
  try {
    head = await env.MEDIA.head(key);
  } catch {
    return r2Unavailable();
  }
  if (!head) {
    return errorJson("not_found", "Media file not found", 404);
  }

  return new Response(null, {
    status: 200,
    headers: mediaHeaders(head, key, { "Content-Length": String(Number(head.size) || 0) }),
  });
}

export async function onRequestGet(ctx) {
  const { request, env, params } = ctx;
  const rawKey = typeof params?.key === "string" ? params.key.trim() : "";
  if (!MEDIA_KEY_RE.test(rawKey)) {
    return errorJson("bad_key", "Invalid media key", 400);
  }
  if (!env.MEDIA) return r2Unavailable();

  const key = rawKey.toLowerCase();
  const rangeHeader = request.headers.get("Range");

  if (rangeHeader) {
    let head;
    try {
      head = await env.MEDIA.head(key);
    } catch {
      return r2Unavailable();
    }
    if (!head) return errorJson("not_found", "Media file not found", 404);

    const parsedRange = parseByteRange(rangeHeader, Number(head.size) || 0);
    if (!parsedRange) {
      return new Response(null, {
        status: 416,
        headers: {
          "Content-Range": `bytes */${Number(head.size) || 0}`,
          "Cache-Control": "no-store",
        },
      });
    }

    let partial;
    try {
      partial = await env.MEDIA.get(key, {
        range: { offset: parsedRange.start, length: parsedRange.length },
      });
    } catch {
      return r2Unavailable();
    }
    if (!partial) return errorJson("not_found", "Media file not found", 404);

    return new Response(partial.body, {
      status: 206,
      headers: mediaHeaders(partial, key, {
        "Content-Length": String(parsedRange.length),
        "Content-Range": `bytes ${parsedRange.start}-${parsedRange.end}/${Number(head.size) || parsedRange.length}`,
      }),
    });
  }

  const cachePath = `/media/${key}`;
  const cached = await matchEdgeCache(request, cachePath);
  if (cached) return cached;

  let obj;
  try {
    obj = await env.MEDIA.get(key);
  } catch {
    return r2Unavailable();
  }
  if (!obj) {
    return errorJson("not_found", "Media file not found", 404);
  }

  const response = new Response(obj.body, {
    status: 200,
    headers: mediaHeaders(obj, key, { "Content-Length": String(Number(obj.size) || 0) }),
  });
  runBackground(ctx, putEdgeCache(request, cachePath, response.clone()));
  return response;
}

export function onRequest() {
  return errorJson("method_not_allowed", "Method not allowed", 405, { Allow: "GET, HEAD" });
}
