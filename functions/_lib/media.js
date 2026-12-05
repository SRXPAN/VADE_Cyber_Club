// Спільні хелпери для медіатеки R2 (/api/media, /api/media/:key, /media/:key).
import { errorJson } from "./pcs.js";

export const MEDIA_MAX_IMAGE_BYTES = 2 * 1024 * 1024;
export const MEDIA_MAX_VIDEO_BYTES = 30 * 1024 * 1024;
export const MEDIA_KEY_RE = /^[a-f0-9]{16,64}\.(?:webp|jpg|png|mp4|webm)$/i;

const MP4_BRANDS = new Set([
  "isom",
  "iso2",
  "iso3",
  "iso4",
  "iso5",
  "iso6",
  "avc1",
  "mp41",
  "mp42",
  "M4V ",
  "dash",
  "msnv",
  "qt  ",
]);

function asciiSlice(bytes, start, end) {
  let out = "";
  for (let i = start; i < end && i < bytes.length; i++) {
    out += String.fromCharCode(bytes[i]);
  }
  return out;
}

export function detectMediaSignature(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 12) return null;

  // PNG
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return { ext: "png", contentType: "image/png", kind: "image", maxBytes: MEDIA_MAX_IMAGE_BYTES };
  }

  // JPEG
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { ext: "jpg", contentType: "image/jpeg", kind: "image", maxBytes: MEDIA_MAX_IMAGE_BYTES };
  }

  // WebP
  if (asciiSlice(bytes, 0, 4) === "RIFF" && asciiSlice(bytes, 8, 12) === "WEBP") {
    return { ext: "webp", contentType: "image/webp", kind: "image", maxBytes: MEDIA_MAX_IMAGE_BYTES };
  }

  // WebM (EBML header + webm doctype)
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    const header = asciiSlice(bytes, 0, Math.min(bytes.length, 64)).toLowerCase();
    if (header.includes("webm")) {
      return { ext: "webm", contentType: "video/webm", kind: "video", maxBytes: MEDIA_MAX_VIDEO_BYTES };
    }
    return null;
  }

  // MP4 (ftyp box)
  if (asciiSlice(bytes, 4, 8) === "ftyp") {
    const boxSize = ((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0;
    const brand = asciiSlice(bytes, 8, 12);
    if (boxSize >= 12 && boxSize <= bytes.length && MP4_BRANDS.has(brand)) {
      return { ext: "mp4", contentType: "video/mp4", kind: "video", maxBytes: MEDIA_MAX_VIDEO_BYTES };
    }
  }

  return null;
}

export async function sha256Hex(bytes) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export function makeMediaKey(sha256, ext) {
  return `${sha256.slice(0, 24).toLowerCase()}.${ext.toLowerCase()}`;
}

export function r2Unavailable() {
  return errorJson("service_unavailable", "Media storage unavailable", 503);
}

export function inferContentTypeFromKey(key) {
  const ext = String(key || "").split(".").pop()?.toLowerCase();
  if (ext === "webp") return { contentType: "image/webp", kind: "image" };
  if (ext === "jpg") return { contentType: "image/jpeg", kind: "image" };
  if (ext === "png") return { contentType: "image/png", kind: "image" };
  if (ext === "mp4") return { contentType: "video/mp4", kind: "video" };
  if (ext === "webm") return { contentType: "video/webm", kind: "video" };
  return { contentType: "application/octet-stream", kind: "image" };
}

export function formatR2Item(obj, key, sig) {
  const fallback = inferContentTypeFromKey(key);
  const contentType = sig?.contentType || obj?.httpMetadata?.contentType || fallback.contentType;
  const kind = sig?.kind || (contentType.startsWith("video/") ? "video" : "image");
  const uploaded = obj?.uploaded instanceof Date ? obj.uploaded.toISOString() : new Date().toISOString();
  return {
    key,
    url: `/media/${key}`,
    contentType,
    kind,
    size: Number(obj?.size) || 0,
    uploadedAt: uploaded,
    ...(obj?.httpEtag || obj?.etag ? { etag: String(obj.httpEtag || obj.etag) } : {}),
  };
}

// Скільки байтів початку файлу потрібно для визначення типу за сигнатурою (ftyp-бокс MP4, EBML-заголовок WebM).
export const MEDIA_SNIFF_BYTES = 512;

function mergeChunks(chunks, total) {
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

function tooLarge(sig) {
  const message = !sig
    ? "Payload too large"
    : sig.kind === "image"
      ? "Image exceeds 2 MB limit"
      : "Video exceeds 30 MB limit";
  return errorJson("payload_too_large", message, 413);
}

function unsupportedMedia() {
  return errorJson("unsupported_media_type", "Unsupported or invalid media file signature", 415);
}

// Читає сире тіло запиту потоком. Тип визначається за сигнатурою з перших байтів (до MEDIA_SNIFF_BYTES),
// і одразу після цього діє ліміт саме цього типу (2 МБ зображення / 30 МБ відео): зайвого не буферизуємо.
// Повертає { ok: true, bytes, sig } або { ok: false, response }.
export async function readMediaUploadBytes(request) {
  const contentType = (request.headers.get("Content-Type") || "").toLowerCase();
  // Лаунчер шле файл сирим тілом; multipart не підтримується.
  if (contentType.includes("multipart/")) {
    return {
      ok: false,
      response: errorJson("unsupported_media_type", "Send the file as a raw request body, not multipart/form-data", 415),
    };
  }

  let declaredLength = null;
  const contentLength = request.headers.get("Content-Length");
  if (contentLength !== null) {
    const parsed = Number(contentLength);
    if (Number.isFinite(parsed) && parsed >= 0) declaredLength = parsed;
  }
  if (declaredLength !== null && declaredLength > MEDIA_MAX_VIDEO_BYTES) {
    return { ok: false, response: tooLarge(null) };
  }
  if (!request.body || typeof request.body.getReader !== "function") {
    return { ok: false, response: unsupportedMedia() };
  }

  const reader = request.body.getReader();
  const cancel = async () => {
    try {
      await reader.cancel();
    } catch {
      // ignore cancel error
    }
  };

  const chunks = [];
  let total = 0;
  let sig = null;
  let limit = MEDIA_MAX_VIDEO_BYTES;

  const settleSignature = () => {
    sig = detectMediaSignature(mergeChunks(chunks, total));
    if (!sig) return unsupportedMedia();
    limit = sig.maxBytes;
    if (total > limit || (declaredLength !== null && declaredLength > limit)) return tooLarge(sig);
    return null;
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
      if (!chunk.byteLength) continue;
      total += chunk.byteLength;
      if (total > limit) {
        // Сигнатуру ще не встигли визначити лише якщо перший фрагмент сам більший за 30 МБ.
        if (!sig) chunks.push(chunk);
        const failure = sig ? tooLarge(sig) : settleSignature() || tooLarge(sig);
        await cancel();
        return { ok: false, response: failure };
      }
      chunks.push(chunk);
      if (!sig && total >= MEDIA_SNIFF_BYTES) {
        const failure = settleSignature();
        if (failure) {
          await cancel();
          return { ok: false, response: failure };
        }
      }
    }
    if (!sig) {
      const failure = settleSignature();
      if (failure) return { ok: false, response: failure };
    }
    return { ok: true, bytes: mergeChunks(chunks, total), sig };
  } catch {
    await cancel();
    return { ok: false, response: errorJson("bad_body", "Invalid request body", 400) };
  }
}
