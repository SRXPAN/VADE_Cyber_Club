// Спільний код для /api/report і /api/status: таблиця ПК у базі Cloudflare D1,
// єдиний формат відповідей/помилок, безпечне читання JSON із лімітом байтів та Edge Cache.

export { sameSecret, bearer } from "./auth.js";

export const STATES = ["free", "busy", "offline"];

// Скільки секунд без звістки від агента — і ПК вважається вимкненим.
// Агент шле «я живий» раз на 60 с, тож 3 хвилини — із запасом на перезавантаження й мережу.
export const OFFLINE_AFTER_DEFAULT = 180;

const SCHEMA = `CREATE TABLE IF NOT EXISTS pcs (
  id     TEXT PRIMARY KEY,
  name   TEXT NOT NULL,
  zone   TEXT NOT NULL DEFAULT '',
  pos    INTEGER NOT NULL DEFAULT 0,
  state  TEXT NOT NULL,
  since  INTEGER NOT NULL,
  seen   INTEGER NOT NULL,
  detail TEXT NOT NULL DEFAULT ''
)`;

// Vade Launcher (адмін-панель на головному ПК) шле стани всіх ПК одним запитом на /api/club-status.
// Його ПК лежать у тій самій таблиці pcs з id "vade:<номер столу>" (двокрапки в id агентів не буває — не переплутаються),
// а в vade_source — коли Vade Launcher востаннє виходив на зв'язок і скільки секунд його дані вважаються свіжими.
export const VADE_PREFIX = "vade:";
const VADE_SCHEMA = `CREATE TABLE IF NOT EXISTS vade_source (
  k       TEXT PRIMARY KEY,
  seen    INTEGER NOT NULL,
  ttl     INTEGER NOT NULL,
  updated INTEGER NOT NULL DEFAULT 0
)`;

const schemaReadyDbs = new WeakSet();
export async function ensureSchema(db) {
  if (schemaReadyDbs.has(db)) return;
  await db.prepare(SCHEMA).run();
  await db.prepare(VADE_SCHEMA).run();
  schemaReadyDbs.add(db);
}

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
      ...headers,
    },
  });
}

// Уніфікована JSON-помилка з обов'язковим Cache-Control: no-store
export function errorJson(code, message, status = 400, headers = {}) {
  const requestId =
    typeof crypto?.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return json(
    { ok: false, error: message, code, requestId },
    status,
    { ...headers, "Cache-Control": "no-store" }
  );
}

// Нейтральна відповідь 503 без розкриття внутрішньої інфраструктури (D1)
export function dbUnavailable() {
  return errorJson("service_unavailable", "Service temporarily unavailable", 503);
}

export function authErrorResponse(auth) {
  return errorJson(
    auth.code || "unauthorized",
    auth.error || "Unauthorized",
    auth.status || 401,
    auth.headers || {}
  );
}

// Безпечне читання JSON-тіла з обмеженням розміру (перевірка Content-Length і фактичних UTF-8 байтів)
export async function readJsonWithLimit(request, maxBytes) {
  const contentLength = request.headers.get("Content-Length");
  if (contentLength !== null) {
    const parsedLength = Number(contentLength);
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      return { ok: false, response: errorJson("payload_too_large", "Payload too large", 413) };
    }
  }

  let rawText;
  try {
    if (request.body && typeof request.body.getReader === "function") {
      const reader = request.body.getReader();
      const chunks = [];
      let totalBytes = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
        totalBytes += chunk.byteLength;
        if (totalBytes > maxBytes) {
          try {
            await reader.cancel();
          } catch {
            // Ігноруємо помилку закриття потоку
          }
          return { ok: false, response: errorJson("payload_too_large", "Payload too large", 413) };
        }
        chunks.push(chunk);
      }
      const merged = new Uint8Array(totalBytes);
      let offset = 0;
      for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.byteLength;
      }
      rawText = new TextDecoder("utf-8", { fatal: true }).decode(merged);
    } else {
      rawText = await request.text();
    }
  } catch {
    return { ok: false, response: errorJson("bad_body", "Invalid request body", 400) };
  }

  const byteLength = new TextEncoder().encode(rawText).byteLength;
  if (byteLength > maxBytes) {
    return { ok: false, response: errorJson("payload_too_large", "Payload too large", 413) };
  }

  let data;
  try {
    data = JSON.parse(rawText);
  } catch {
    return { ok: false, response: errorJson("bad_json", "Invalid JSON", 400) };
  }

  return { ok: true, data, rawText, byteLength };
}

export const nowSec = () => Math.floor(Date.now() / 1000);

export function offlineAfter(env) {
  const value = Number(env.OFFLINE_AFTER);
  return Number.isFinite(value) && value >= 60 ? value : OFFLINE_AFTER_DEFAULT;
}

// Робота з Cloudflare Edge Cache (безпечна в середовищах без глобального caches, наприклад Node.js)
function getEdgeCache() {
  return typeof caches !== "undefined" && caches?.default ? caches.default : null;
}

function cacheKeyRequest(request, pathname) {
  const url = new URL(pathname, request.url);
  return new Request(url.toString(), { method: "GET" });
}

export async function matchEdgeCache(request, pathname) {
  const cache = getEdgeCache();
  if (!cache) return null;
  try {
    return (await cache.match(cacheKeyRequest(request, pathname))) || null;
  } catch {
    return null;
  }
}

export async function putEdgeCache(request, pathname, response) {
  const cache = getEdgeCache();
  if (!cache) return;
  try {
    await cache.put(cacheKeyRequest(request, pathname), response);
  } catch {
    // Ігноруємо помилки Cache API
  }
}

export async function invalidateEdgeCache(request, pathnames) {
  const cache = getEdgeCache();
  if (!cache) return;
  await Promise.all(
    pathnames.map(async (pathname) => {
      try {
        await cache.delete(cacheKeyRequest(request, pathname));
      } catch {
        // Ігноруємо помилки Cache API
      }
    })
  );
}

export function runBackground(ctx, promise) {
  if (!promise) return;
  if (typeof ctx?.waitUntil === "function") {
    ctx.waitUntil(promise);
  }
}
