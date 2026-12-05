/* VADE — Service Worker: офлайн-кеш сторінки з явним allow-list шляхів.
   • Сторінка, config.js, app.js, styles.css — «спершу мережа»: зміни в config.js видно одразу,
     а без інтернету відкривається остання збережена версія.
   • Локальні картинки, іконки та шрифти — «спершу кеш»: відкриваються миттєво, оновлюються у фоні.
   • /api/, /admin, /book, не-GET, cross-origin запити, не-200, opaque, no-store і private не кешуються.
   Змінили список CORE нижче — збільште VERSION, щоб старий кеш видалився. */

const VERSION = "vade-v12";
const CORE = [
  "./",
  "index.html",
  "styles.css",
  "config.js",
  "content.default.json",
  "qr.js",
  "club-map.js",
  "app.js",
  "arena.js",
  "tv.html",
  "tv.css",
  "tv.js",
  "./privacy.html",
  "./privacy.css",
  "./privacy.js",
  "manifest.json",
  "assets/logo.svg",
  "assets/favicon.svg",
  "assets/favicon-32.png",
  "assets/apple-touch-icon.png",
  "assets/icon-192.png",
  "assets/icon-512.png",
];

// Явний allow-list локальних маршрутів і статичних ресурсів
const BLOCKED_PREFIXES = ["/api/", "/admin", "/book"];
const ALLOWED_PATHS = new Set([
  "/",
  "/index.html",
  "/styles.css",
  "/fonts.css",
  "/config.js",
  "/content.default.json",
  "/qr.js",
  "/club-map.js",
  "/arena-map.js",
  "/app.js",
  "/arena.js",
  "/tv",
  "/tv.html",
  "/tv.css",
  "/tv.js",
  "/privacy",
  "/privacy.html",
  "/privacy.css",
  "/privacy.js",
  "/manifest.json",
]);
const ALLOWED_ASSET_EXT_RE = /\.(?:svg|png|jpg|jpeg|webp|ico|woff2?|mp4|webm)$/i;
const NETWORK_TIMEOUT = 4000;

function isBlockedPath(pathname) {
  return BLOCKED_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(prefix) || (prefix === "/admin" && pathname.startsWith("/admin/")) || (prefix === "/book" && pathname.startsWith("/book/")));
}

function isAllowedLocalPath(pathname) {
  if (typeof pathname !== "string" || !pathname.startsWith("/")) return false;
  if (isBlockedPath(pathname)) return false;
  if (ALLOWED_PATHS.has(pathname)) return true;
  if (pathname.startsWith("/assets/") && !pathname.includes("..") && ALLOWED_ASSET_EXT_RE.test(pathname)) return true;
  return false;
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(VERSION)
      // cache: "reload" — беремо свіжі файли з сервера, а не з HTTP-кешу браузера
      .then((cache) => cache.addAll(CORE.map((path) => new Request(path, { cache: "reload" }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== VERSION).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  // Відео браузер вантажить шматками (Range → відповідь 206): такі запити не чіпаємо
  if (request.headers.has("range")) return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  // Лише same-origin запити з явного allow-list
  if (url.origin !== self.location.origin) return;
  if (!isAllowedLocalPath(url.pathname)) return;

  if (request.mode === "navigate") {
    event.respondWith(networkFirst(request, pageKey(url)));
    return;
  }
  if (/\.(?:js|css|json)$/i.test(url.pathname)) {
    event.respondWith(networkFirst(request, url.origin + url.pathname));
    return;
  }
  event.respondWith(staleWhileRevalidate(request));
});

// ?lang=, ?utm_… не множать копії сторінки в кеші: усі зберігаються під одною адресою
function pageKey(url) {
  return url.origin + url.pathname;
}

function cacheable(response) {
  if (!response) return false;
  // Лише повні відповіді 200 і без opaque/помилкових типів
  if (response.status !== 200) return false;
  if (response.type === "opaque" || response.type === "opaqueredirect" || response.type === "error") return false;
  const cacheControl = (response.headers?.get("Cache-Control") || "").toLowerCase();
  if (/\b(?:no-store|private)\b/.test(cacheControl)) return false;
  return true;
}

async function networkFirst(request, key) {
  const cache = await caches.open(VERSION);
  try {
    const response = await withTimeout(fetch(request), NETWORK_TIMEOUT);
    if (cacheable(response)) cache.put(key, response.clone());
    return response;
  } catch {
    const pathname = new URL(request.url).pathname;
    const isTv = /\/tv(?:\.html)?$/i.test(pathname);
    const isPrivacy = /\/privacy(?:\.html)?$/i.test(pathname);
    const cached =
      (await cache.match(key, { ignoreSearch: true })) ||
      (request.mode === "navigate"
        ? (isTv ? await cache.match("tv.html") : null) ||
          (isPrivacy ? await cache.match("./privacy.html") : null) ||
          (await cache.match("./")) ||
          (await cache.match("index.html"))
        : undefined);
    if (cached) return cached;
    return new Response("Offline", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
}

async function staleWhileRevalidate(request) {
  const cache = await caches.open(VERSION);
  const cached = await cache.match(request);
  const update = fetch(request)
    .then((response) => {
      if (cacheable(response)) cache.put(request, response.clone());
      return response;
    })
    .catch(() => cached || Response.error());
  return cached || update;
}

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}
