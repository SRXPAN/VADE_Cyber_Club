// AUTO-GENERATED from SRXPAN/Vade_launcher (packages/protocol). DO NOT EDIT MANUALLY.
// Regenerate via: npm run schemas:generate -- <path-to-site-repo>

// packages/protocol/src/media.ts
var MEDIA_MAX_IMAGE_BYTES = 2 * 1024 * 1024;
var MEDIA_MAX_VIDEO_BYTES = 30 * 1024 * 1024;
var MEDIA_URL_RE = /^\/media\/([a-f0-9]{16,64}\.(?:webp|jpg|png|mp4|webm))$/i;
var MEDIA_IMAGE_URL_RE = /^\/media\/([a-f0-9]{16,64}\.(?:webp|jpg|png))$/i;
function isSafeMediaUrl(v) {
  return typeof v === "string" && MEDIA_URL_RE.test(v.trim());
}
function isSafeMediaImageUrl(v) {
  return typeof v === "string" && MEDIA_IMAGE_URL_RE.test(v.trim());
}

// packages/protocol/src/schedule.ts
var DAY = 1440;
function parseHHMM(value) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}
function formatHHMM(minuteOfDay) {
  const v = (Math.round(minuteOfDay) % DAY + DAY) % DAY;
  return `${String(Math.floor(v / 60)).padStart(2, "0")}:${String(v % 60).padStart(2, "0")}`;
}

// packages/protocol/src/warsawTime.ts
var WARSAW_TIMEZONE = "Europe/Warsaw";
var CTRL_RE = /[\u0000-\u001f\u007f]/g;
var CLUB_TIME_ZONE = WARSAW_TIMEZONE;
var NAIVE_DATE_TIME_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?)?$/;
var clubTzFormatter = null;
function clubTzOffsetMs(utcMs) {
  if (!clubTzFormatter) {
    clubTzFormatter = new Intl.DateTimeFormat("en-US", {
      timeZone: CLUB_TIME_ZONE,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit"
    });
  }
  const p = {};
  for (const part of clubTzFormatter.formatToParts(new Date(utcMs))) p[part.type] = part.value;
  const wallMs = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second);
  return wallMs - (utcMs - (utcMs % 1e3 + 1e3) % 1e3);
}
function parseNaiveClubDateTime(s) {
  const m = NAIVE_DATE_TIME_RE.exec(s);
  if (!m) return null;
  const [y, mo, d, h = 0, mi = 0, sec = 0] = m.slice(1, 7).map((x) => x === void 0 ? 0 : Number(x));
  const ms = m[7] ? Number(m[7].padEnd(3, "0")) : 0;
  if (h > 23 || mi > 59 || sec > 59) return null;
  const wall = Date.UTC(y, mo - 1, d, h, mi, sec, ms);
  const check = new Date(wall);
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null;
  const first = wall - clubTzOffsetMs(wall);
  return wall - clubTzOffsetMs(first);
}
function sanitizeTimestamp(v) {
  if (v === null || v === void 0 || v === "") return null;
  if (typeof v === "number") {
    return Number.isFinite(v) && v > 0 ? Math.floor(v) : null;
  }
  if (typeof v === "string") {
    const s = v.replace(CTRL_RE, "").trim().slice(0, 64);
    if (!s) return null;
    if (NAIVE_DATE_TIME_RE.test(s)) {
      const local = parseNaiveClubDateTime(s);
      return local === null ? null : new Date(local).toISOString();
    }
    const ms = Date.parse(s);
    if (!Number.isNaN(ms)) return new Date(ms).toISOString();
  }
  return null;
}
function sanitizeTimestampIso(v) {
  const ts = sanitizeTimestamp(v);
  if (ts === null) return null;
  return typeof ts === "number" ? new Date(ts).toISOString() : ts;
}

// packages/protocol/src/tv.ts
var TV_SCHEMA_VERSION = 3;
var SUPPORTED_TV_SCHEMA_VERSIONS = [1, 2, 3];
var DEFAULT_TV_SCREEN_ID = "default";
var DEFAULT_TV_SCENE_ID = "map_promo";
var TV_SCREEN_ID_RE = /^[a-zA-Z0-9-]{1,32}$/;
var TV_SCENE_TYPES = [
  "map_promo",
  "map_only",
  "promo_full",
  "prices",
  "stream",
  "announcement",
  "night"
];
var TV_SEASONAL_THEMES = ["none", "snow", "halloween"];
var TV_LIMITS = {
  maxSlides: 8,
  maxQrCards: 4,
  maxScreens: 64,
  maxScenes: 24,
  maxScheduleRules: 24,
  minDurationSec: 5,
  maxDurationSec: 30,
  defaultDurationSec: 8,
  minFocus: 0,
  maxFocus: 100,
  minZoom: 1,
  maxZoom: 2,
  minTickerSpeed: 20,
  maxTickerSpeed: 200,
  defaultTickerSpeed: 70,
  maxTickerTextLen: 400,
  minPort: 1024,
  maxPort: 65535,
  maxDataUrlBytes: 15e5
};
var TV_PUBLIC_MAX_BODY_BYTES = 4 * 1024 * 1024;
var SAFE_PUBLIC_DATA_IMAGE_RE = /^data:image\/(?:webp|jpeg|jpg|png);base64,[A-Za-z0-9+/=]+$/i;
var SAFE_PUBLIC_LOCAL_ASSET_RE = /^\/tv-assets\/[a-f0-9]{16}\.(?:webp|jpg|jpeg|png)$/i;
var HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
var UNSAFE_URI_SCHEME_RE = /^(?:javascript|vbscript|data|file|blob|about|filesystem):/i;
var HTTP_URL_RE = /^https?:\/\//i;
var INVISIBLE_FORMAT_RE = /[\u0000-\u001f\u007f\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;
var INVISIBLE_OR_SPACE_RE = /[\s\u0000-\u0020\u007f\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;
var WIFI_LABEL_RE = /wi-?fi|wlan|has[lł]o|пароль|password/i;
function isWifiQrText(v) {
  return typeof v === "string" && /WIFI:/i.test(v.replace(INVISIBLE_OR_SPACE_RE, ""));
}
function looksLikeWifiLabel(...texts) {
  return texts.some((t) => typeof t === "string" && WIFI_LABEL_RE.test(t.replace(INVISIBLE_FORMAT_RE, "")));
}
function parseQrScope(raw) {
  const s = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  return s === "lan" || s === "public" || s === "both" ? s : null;
}
function normalizeQrScope(rawScope, rawQrText, rawLabel, rawSublabel) {
  const explicit = parseQrScope(rawScope);
  if (explicit) return explicit;
  return isWifiQrText(rawQrText) || looksLikeWifiLabel(rawLabel, rawSublabel) ? "lan" : "both";
}
function matchesSafeImageRef(v, dataRe, localRe) {
  if (typeof v !== "string") return false;
  const trimmed = v.trim();
  if (!trimmed || trimmed.length > TV_LIMITS.maxDataUrlBytes) return false;
  return dataRe.test(trimmed) || localRe.test(trimmed);
}
function isSafePublicTvImageRef(v) {
  return matchesSafeImageRef(v, SAFE_PUBLIC_DATA_IMAGE_RE, SAFE_PUBLIC_LOCAL_ASSET_RE) || isSafeMediaUrl(v);
}
function isSafePublicTvCardImageRef(v) {
  return matchesSafeImageRef(v, SAFE_PUBLIC_DATA_IMAGE_RE, SAFE_PUBLIC_LOCAL_ASSET_RE) || isSafeMediaImageUrl(v);
}
function isSafeQrText(v) {
  if (typeof v !== "string") return false;
  const cleaned = v.replace(INVISIBLE_FORMAT_RE, "").trim().slice(0, 500);
  if (!cleaned) return true;
  const collapsed = v.replace(INVISIBLE_OR_SPACE_RE, "");
  if (UNSAFE_URI_SCHEME_RE.test(collapsed)) return false;
  if (/:\/\//.test(collapsed) && (!HTTP_URL_RE.test(collapsed) || !HTTP_URL_RE.test(cleaned))) {
    return false;
  }
  return true;
}
var EDGE_INVISIBLE_OR_SPACE_RE = new RegExp(`^(?:${INVISIBLE_OR_SPACE_RE.source})+|(?:${INVISIBLE_OR_SPACE_RE.source})+$`, "g");
function sanitizeQrText(v) {
  if (typeof v !== "string" || !isSafeQrText(v)) return "";
  return v.replace(EDGE_INVISIBLE_OR_SPACE_RE, "").slice(0, 500);
}
function normalizeLang(v, fallback = "pl") {
  if (v === "pl" || v === "ua" || v === "en") return v;
  if (v === "uk") return "ua";
  return fallback;
}
function clampInt(v, min, max, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}
function cleanUniqueId(raw, used, prefix, maxLen = 48) {
  let id = typeof raw === "string" ? raw.trim().replace(/[^a-zA-Z0-9_-]/g, "").slice(0, maxLen) : "";
  if (!id || used.has(id)) {
    let n = used.size + 1;
    while (used.has(`${prefix}-${n}`.slice(0, maxLen))) n++;
    id = `${prefix}-${n}`.slice(0, maxLen);
  }
  used.add(id);
  return id;
}
var SLIDE_TAG_RE = /^[a-z0-9_-]{1,24}$/;
var TWITCH_HOSTS = /* @__PURE__ */ new Set(["twitch.tv", "www.twitch.tv", "m.twitch.tv", "player.twitch.tv"]);
var YOUTUBE_HOSTS = /* @__PURE__ */ new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be", "www.youtube-nocookie.com"]);
var TWITCH_CHANNEL_RE = /^[a-zA-Z0-9_]{1,32}$/;
var YOUTUBE_VIDEO_RE = /^[a-zA-Z0-9_-]{11}$/;
function cleanSlideTag(raw) {
  if (typeof raw !== "string") return "";
  const clean = raw.replace(INVISIBLE_FORMAT_RE, "").trim().toLowerCase();
  return SLIDE_TAG_RE.test(clean) ? clean : "";
}
function sanitizeSlideTags(raw) {
  if (!Array.isArray(raw)) return void 0;
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  for (const item of raw) {
    if (out.length >= 8) break;
    const tag = cleanSlideTag(item);
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    out.push(tag);
  }
  return out.length > 0 ? out : void 0;
}
function resolveStreamEmbedUrl(rawUrl, parentHost = "localhost", muted = true) {
  if (typeof rawUrl !== "string") return null;
  const cleaned = rawUrl.replace(INVISIBLE_FORMAT_RE, "").trim();
  if (!cleaned || cleaned.length > 300) return null;
  let parsed;
  try {
    parsed = new URL(cleaned);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) return null;
  const host = parsed.hostname.toLowerCase();
  if (TWITCH_HOSTS.has(host)) {
    let channel = "";
    if (host === "player.twitch.tv") {
      channel = (parsed.searchParams.get("channel") ?? "").trim();
    } else {
      const segs = parsed.pathname.split("/").filter(Boolean);
      if (segs.length === 1) channel = segs[0] ?? "";
    }
    if (!TWITCH_CHANNEL_RE.test(channel)) return null;
    const safeParent = /^[a-zA-Z0-9.-]{1,128}$/.test(parentHost) ? parentHost : "localhost";
    const embedUrl = `https://player.twitch.tv/?channel=${encodeURIComponent(channel)}&parent=${encodeURIComponent(safeParent)}&muted=${muted ? "true" : "false"}&autoplay=true`;
    return {
      provider: "twitch",
      embedUrl,
      label: `twitch.tv/${channel}`,
      canonicalUrl: `https://www.twitch.tv/${channel}`
    };
  }
  if (YOUTUBE_HOSTS.has(host)) {
    let videoId = "";
    if (host === "youtu.be") {
      videoId = parsed.pathname.split("/").filter(Boolean)[0] ?? "";
    } else {
      const segs = parsed.pathname.split("/").filter(Boolean);
      if (parsed.pathname === "/watch") {
        videoId = parsed.searchParams.get("v") ?? "";
      } else if ((segs[0] === "embed" || segs[0] === "live") && segs[1]) {
        videoId = segs[1];
      }
    }
    if (!YOUTUBE_VIDEO_RE.test(videoId)) return null;
    const embedUrl = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?autoplay=1&mute=${muted ? "1" : "0"}&rel=0&modestbranding=1`;
    return {
      provider: "youtube",
      embedUrl,
      label: `youtube.com/watch?v=${videoId}`,
      canonicalUrl: `https://www.youtube.com/watch?v=${videoId}`
    };
  }
  return null;
}
function sanitizeTvStreamUrl(raw) {
  if (typeof raw !== "string") return "";
  const cleaned = raw.replace(INVISIBLE_FORMAT_RE, "").trim();
  if (!cleaned || cleaned.length > 300) return "";
  const resolved = resolveStreamEmbedUrl(cleaned);
  return resolved ? resolved.canonicalUrl : "";
}
function sanitizeTimeHHMM(raw) {
  if (typeof raw !== "string") return void 0;
  const m = parseHHMM(raw);
  return m === null ? void 0 : formatHHMM(m);
}
function sanitizeDays(raw) {
  if (!Array.isArray(raw)) return void 0;
  const set = /* @__PURE__ */ new Set();
  for (const item of raw) {
    const n = Number(item);
    if (Number.isInteger(n) && n >= 0 && n <= 6) {
      set.add(n);
    }
  }
  return set.size > 0 ? [...set].sort((a, b) => a - b) : void 0;
}
function sanitizeFocus(raw) {
  if (raw === null || raw === void 0 || raw === "") return void 0;
  const n = Number(raw);
  if (!Number.isFinite(n)) return void 0;
  return Math.min(TV_LIMITS.maxFocus, Math.max(TV_LIMITS.minFocus, Math.round(n)));
}
function sanitizeZoom(raw) {
  if (raw === null || raw === void 0 || raw === "") return void 0;
  const n = Number(raw);
  if (!Number.isFinite(n)) return void 0;
  const clamped = Math.min(TV_LIMITS.maxZoom, Math.max(TV_LIMITS.minZoom, n));
  return Math.round(clamped * 100) / 100;
}
function sanitizeSeasonalTheme(raw) {
  return raw === "none" || raw === "snow" || raw === "halloween" ? raw : void 0;
}
function sanitizeTicker(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return void 0;
  const rec = raw;
  const enabled = rec.enabled === true;
  const speed = clampInt(rec.speed, TV_LIMITS.minTickerSpeed, TV_LIMITS.maxTickerSpeed, TV_LIMITS.defaultTickerSpeed);
  const rawText = rec.text && typeof rec.text === "object" && !Array.isArray(rec.text) ? rec.text : {};
  const text = {};
  const cleanText = (v) => typeof v === "string" ? v.replace(INVISIBLE_FORMAT_RE, "").trim().slice(0, TV_LIMITS.maxTickerTextLen) : "";
  const pl = cleanText(rawText.pl);
  const ua = cleanText(rawText.ua ?? rawText.uk);
  const en = cleanText(rawText.en);
  if (pl) text.pl = pl;
  if (ua) text.ua = ua;
  if (en) text.en = en;
  return { enabled, speed, text };
}
function toPublicTicker(ticker) {
  if (!ticker) return void 0;
  const text = {};
  for (const key of ["pl", "ua", "en"]) {
    const v = ticker.text[key];
    if (v && !isWifiQrText(v) && !looksLikeWifiLabel(v)) text[key] = v;
  }
  return { enabled: ticker.enabled, speed: ticker.speed, text };
}
function sanitizeScreenSchedule(raw, validSceneIds) {
  if (!Array.isArray(raw) || raw.length === 0) return void 0;
  const rules = [];
  for (const item of raw) {
    if (rules.length >= TV_LIMITS.maxScheduleRules) break;
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item;
    const from = sanitizeTimeHHMM(rec.from);
    const to = sanitizeTimeHHMM(rec.to);
    const sceneId = typeof rec.sceneId === "string" ? rec.sceneId.trim() : "";
    if (!from || !to || !validSceneIds.has(sceneId)) continue;
    const days = sanitizeDays(rec.days) ?? [];
    rules.push({ days, from, to, sceneId });
  }
  return rules.length > 0 ? rules : void 0;
}
function sanitizeSlides(rawSlides, defaultSlideDurationSec, isValidImage) {
  const slideIds = /* @__PURE__ */ new Set();
  const slides = [];
  for (const item of rawSlides) {
    if (slides.length >= TV_LIMITS.maxSlides) break;
    if (!item || typeof item !== "object") continue;
    const s = item;
    const imageDataUrl = isValidImage(s.imageDataUrl) ? s.imageDataUrl.trim() : "";
    const mode = s.mode === "with_text" ? "with_text" : "image_only";
    const title = typeof s.title === "string" ? s.title.trim().slice(0, 120) : "";
    const subtitle = typeof s.subtitle === "string" ? s.subtitle.trim().slice(0, 220) : "";
    const durationSec = s.durationSec != null && s.durationSec !== "" ? clampInt(s.durationSec, TV_LIMITS.minDurationSec, TV_LIMITS.maxDurationSec, defaultSlideDurationSec) : void 0;
    const startAt = sanitizeTimestampIso(s.startAt);
    const endAt = sanitizeTimestampIso(s.endAt);
    const days = sanitizeDays(s.days);
    const timeFrom = sanitizeTimeHHMM(s.timeFrom);
    const timeTo = sanitizeTimeHHMM(s.timeTo);
    const tags = sanitizeSlideTags(s.tags);
    const focusX = sanitizeFocus(s.focusX);
    const focusY = sanitizeFocus(s.focusY);
    const zoom = sanitizeZoom(s.zoom);
    slides.push({
      id: cleanUniqueId(s.id, slideIds, "slide"),
      enabled: s.enabled !== false,
      imageDataUrl,
      mode,
      ...title ? { title } : {},
      ...subtitle ? { subtitle } : {},
      ...durationSec !== void 0 ? { durationSec } : {},
      ...startAt !== null ? { startAt } : {},
      ...endAt !== null ? { endAt } : {},
      ...days ? { days } : {},
      ...timeFrom ? { timeFrom } : {},
      ...timeTo ? { timeTo } : {},
      ...tags ? { tags } : {},
      ...focusX !== void 0 ? { focusX } : {},
      ...focusY !== void 0 ? { focusY } : {},
      ...zoom !== void 0 ? { zoom } : {}
    });
  }
  return slides;
}
function sanitizeQrCards(rawCards, options) {
  const cardIds = /* @__PURE__ */ new Set();
  const qrCards = [];
  for (const item of rawCards) {
    if (qrCards.length >= TV_LIMITS.maxQrCards) break;
    if (!item || typeof item !== "object") continue;
    const c = item;
    const label = typeof c.label === "string" ? c.label.trim().slice(0, 40) : "";
    const sublabel = typeof c.sublabel === "string" ? c.sublabel.trim().slice(0, 60) : "";
    const qrSource = c.qrSource === "upload" ? "upload" : "generate";
    const rawQrText = typeof c.qrText === "string" ? c.qrText : "";
    const qrText = options.publicOnly ? sanitizeQrText(c.qrText) : rawQrText.trim().slice(0, 500);
    const scope = normalizeQrScope(c.scope, c.qrText, c.label, c.sublabel);
    if (options.publicOnly && (c.enabled === false || scope === "lan" || isWifiQrText(rawQrText) || isWifiQrText(label) || isWifiQrText(sublabel))) {
      continue;
    }
    const qrImageDataUrl = options.isValidImage(c.qrImageDataUrl) ? c.qrImageDataUrl.trim() : void 0;
    const bgType = c.bgType === "image" ? "image" : "color";
    const bgColorRaw = typeof c.bgColor === "string" ? c.bgColor.trim() : "";
    const bgColor = HEX_COLOR_RE.test(bgColorRaw) ? bgColorRaw.toLowerCase() : "#161b26";
    const bgImageDataUrl = options.isValidImage(c.bgImageDataUrl) ? c.bgImageDataUrl.trim() : void 0;
    qrCards.push({
      id: cleanUniqueId(c.id, cardIds, "qr"),
      enabled: c.enabled !== false,
      label,
      ...sublabel ? { sublabel } : {},
      qrSource,
      ...qrText ? { qrText } : {},
      ...qrImageDataUrl ? { qrImageDataUrl } : {},
      bgType,
      bgColor,
      ...bgImageDataUrl ? { bgImageDataUrl } : {},
      scope
    });
  }
  return qrCards;
}
function isValidTvScreenId(raw) {
  if (typeof raw !== "string") return false;
  return TV_SCREEN_ID_RE.test(raw.trim());
}
function sanitizeTvScreenId(raw, fallback = DEFAULT_TV_SCREEN_ID) {
  if (typeof raw !== "string") return fallback;
  const trimmed = raw.trim();
  return TV_SCREEN_ID_RE.test(trimmed) ? trimmed : fallback;
}
function defaultTvScenes() {
  return [{ id: DEFAULT_TV_SCENE_ID, name: "Map + Promo", type: "map_promo" }];
}
function isPublicWifiFreeText(raw) {
  return isWifiQrText(raw) || looksLikeWifiLabel(raw);
}
function sanitizeSceneOptions(type, rawOpts, publicOnly = false) {
  if (!rawOpts || typeof rawOpts !== "object" || Array.isArray(rawOpts)) return void 0;
  const src = rawOpts;
  const out = {};
  if (type === "stream") {
    const streamUrl = sanitizeTvStreamUrl(src.streamUrl);
    if (streamUrl) out.streamUrl = streamUrl;
    if (typeof src.muted === "boolean") out.muted = src.muted;
  } else if (type === "announcement") {
    const rawTitle = typeof src.title === "string" ? src.title : "";
    const rawBody = typeof src.body === "string" ? src.body : "";
    const title = publicOnly && isPublicWifiFreeText(rawTitle) ? "" : rawTitle.replace(INVISIBLE_FORMAT_RE, "").trim().slice(0, 120);
    const body = publicOnly && isPublicWifiFreeText(rawBody) ? "" : rawBody.replace(INVISIBLE_FORMAT_RE, "").trim().slice(0, 600);
    const severity = src.severity === "info" || src.severity === "warn" || src.severity === "urgent" ? src.severity : void 0;
    if (title) out.title = title;
    if (body) out.body = body;
    if (severity) out.severity = severity;
  } else if (type === "night") {
    if (src.dimOpacity != null && src.dimOpacity !== "") {
      const dim = Number(src.dimOpacity);
      if (Number.isFinite(dim)) {
        out.dimOpacity = Math.round(Math.min(0.9, Math.max(0, dim)) * 100) / 100;
      }
    }
    const slideTag = cleanSlideTag(src.slideTag);
    if (slideTag) out.slideTag = slideTag;
  } else if (type === "prices") {
    if (typeof src.showPackages === "boolean") out.showPackages = src.showPackages;
  } else if (type === "promo_full") {
    if (typeof src.showClock === "boolean") out.showClock = src.showClock;
  } else if (type === "map_promo" || type === "map_only") {
    if (typeof src.largeCounters === "boolean") out.largeCounters = src.largeCounters;
  }
  return Object.keys(out).length > 0 ? out : void 0;
}
function sanitizeScenes(rawScenes, publicOnly = false) {
  if (!Array.isArray(rawScenes) || rawScenes.length === 0) return defaultTvScenes();
  const usedIds = /* @__PURE__ */ new Set();
  const scenes = [];
  for (const item of rawScenes) {
    if (scenes.length >= TV_LIMITS.maxScenes) break;
    if (!item || typeof item !== "object") continue;
    const rec = item;
    const rawType = rec.type;
    if (typeof rawType !== "string" || !TV_SCENE_TYPES.includes(rawType)) continue;
    const type = rawType;
    const id = cleanUniqueId(rec.id, usedIds, type, 32);
    const nameRaw = typeof rec.name === "string" ? rec.name.replace(INVISIBLE_FORMAT_RE, "").trim().slice(0, 60) : "";
    const name = nameRaw || id;
    const options = sanitizeSceneOptions(type, rec.options, publicOnly);
    scenes.push({
      id,
      name,
      type,
      ...options ? { options } : {}
    });
  }
  return scenes.length > 0 ? scenes : defaultTvScenes();
}
function sanitizeScreens(rawScreens, validSceneIds, fallbackSceneId) {
  if (!Array.isArray(rawScreens)) return [];
  const used = /* @__PURE__ */ new Set();
  const screens = [];
  for (const item of rawScreens) {
    if (screens.length >= TV_LIMITS.maxScreens) break;
    if (!item || typeof item !== "object") continue;
    const rec = item;
    if (!isValidTvScreenId(rec.id)) continue;
    const id = rec.id.trim();
    if (used.has(id)) continue;
    used.add(id);
    const name = typeof rec.name === "string" ? rec.name.replace(INVISIBLE_FORMAT_RE, "").trim().slice(0, 60) : "";
    const rawSceneId = typeof rec.sceneId === "string" ? rec.sceneId.trim() : "";
    const sceneId = validSceneIds.has(rawSceneId) ? rawSceneId : fallbackSceneId;
    const schedule = sanitizeScreenSchedule(rec.schedule, validSceneIds);
    const seasonalTheme = sanitizeSeasonalTheme(rec.seasonalTheme);
    screens.push({
      id,
      name,
      sceneId,
      ...schedule ? { schedule } : {},
      ...seasonalTheme ? { seasonalTheme } : {}
    });
  }
  return screens;
}
function defaultPublicTvConfig() {
  return {
    schemaVersion: TV_SCHEMA_VERSION,
    updatedAt: 0,
    lang: "pl",
    defaultSlideDurationSec: TV_LIMITS.defaultDurationSec,
    slides: [],
    qrCards: [],
    scenes: defaultTvScenes().map(({ name: _name, ...rest }) => rest),
    screens: []
  };
}
function validatePublicTvPayload(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { code: "bad_payload", message: "Invalid payload", status: 400 };
  }
  const src = raw;
  if (src.schemaVersion !== void 0 && (typeof src.schemaVersion !== "number" || !SUPPORTED_TV_SCHEMA_VERSIONS.includes(src.schemaVersion))) {
    return { code: "bad_schema_version", message: "Unsupported TV schema version", status: 400 };
  }
  for (const item of (Array.isArray(src.slides) ? src.slides : []).slice(0, 64)) {
    if (!item || typeof item !== "object") continue;
    const s = item;
    if (typeof s.imageDataUrl === "string" && s.imageDataUrl.trim() && !isSafePublicTvImageRef(s.imageDataUrl)) {
      return { code: "bad_image", message: "Unsupported image format", status: 400 };
    }
  }
  for (const item of (Array.isArray(src.qrCards) ? src.qrCards : []).slice(0, 64)) {
    if (!item || typeof item !== "object") continue;
    const c = item;
    for (const field of [c.qrImageDataUrl, c.bgImageDataUrl]) {
      if (typeof field === "string" && field.trim() && !isSafePublicTvCardImageRef(field)) {
        return { code: "bad_image", message: "Unsupported image format", status: 400 };
      }
    }
    if (typeof c.qrText === "string" && c.qrText.trim() && !isSafeQrText(c.qrText)) {
      return { code: "bad_qr_text", message: "Unsafe QR text", status: 400 };
    }
    if (typeof c.bgColor === "string" && c.bgColor.trim() && !HEX_COLOR_RE.test(c.bgColor.trim())) {
      return { code: "bad_color", message: "Invalid color format", status: 400 };
    }
  }
  return null;
}
function sanitizePublicTvConfig(raw, fallbackUpdatedAt) {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const updatedAtRaw = Number(src.updatedAt);
  const updatedAt = Number.isFinite(updatedAtRaw) && updatedAtRaw > 0 ? Math.floor(updatedAtRaw) : fallbackUpdatedAt !== void 0 ? fallbackUpdatedAt : Date.now();
  const lang = normalizeLang(src.lang, "pl");
  const defaultSlideDurationSec = clampInt(
    src.defaultSlideDurationSec,
    TV_LIMITS.minDurationSec,
    TV_LIMITS.maxDurationSec,
    TV_LIMITS.defaultDurationSec
  );
  const slides = sanitizeSlides(
    Array.isArray(src.slides) ? src.slides : [],
    defaultSlideDurationSec,
    isSafePublicTvImageRef
  ).filter((s) => s.enabled).map(({ title, subtitle, ...rest }) => ({
    ...rest,
    ...title && !isWifiQrText(title) ? { title } : {},
    ...subtitle && !isWifiQrText(subtitle) ? { subtitle } : {}
  }));
  const qrCards = sanitizeQrCards(
    Array.isArray(src.qrCards) ? src.qrCards : [],
    { isValidImage: isSafePublicTvCardImageRef, publicOnly: true }
  );
  const scenes = sanitizeScenes(src.scenes, true);
  const validSceneIds = new Set(scenes.map((s) => s.id));
  const fallbackSceneId = scenes[0]?.id ?? DEFAULT_TV_SCENE_ID;
  const screens = sanitizeScreens(src.screens, validSceneIds, fallbackSceneId).map(
    ({ id, sceneId, schedule, seasonalTheme: screenTheme }) => ({
      id,
      sceneId,
      ...schedule ? { schedule } : {},
      ...screenTheme ? { seasonalTheme: screenTheme } : {}
    })
  );
  const referencedSceneIds = /* @__PURE__ */ new Set([fallbackSceneId]);
  for (const scr of screens) {
    referencedSceneIds.add(scr.sceneId);
    for (const rule of scr.schedule ?? []) {
      referencedSceneIds.add(rule.sceneId);
    }
  }
  const publicScenes = scenes.filter((s) => referencedSceneIds.has(s.id)).map(({ name: _name, ...rest }) => rest);
  const seasonalThemeRaw = sanitizeSeasonalTheme(src.seasonalTheme);
  const seasonalTheme = seasonalThemeRaw === "snow" || seasonalThemeRaw === "halloween" ? seasonalThemeRaw : void 0;
  const ticker = toPublicTicker(sanitizeTicker(src.ticker));
  return {
    schemaVersion: TV_SCHEMA_VERSION,
    updatedAt,
    lang,
    defaultSlideDurationSec,
    ...seasonalTheme ? { seasonalTheme } : {},
    ...ticker ? { ticker } : {},
    slides,
    qrCards,
    scenes: publicScenes,
    screens
  };
}
export {
  DEFAULT_TV_SCENE_ID,
  DEFAULT_TV_SCREEN_ID,
  SUPPORTED_TV_SCHEMA_VERSIONS,
  TV_LIMITS,
  TV_PUBLIC_MAX_BODY_BYTES,
  TV_SCENE_TYPES,
  TV_SCHEMA_VERSION,
  TV_SCREEN_ID_RE,
  TV_SEASONAL_THEMES,
  defaultPublicTvConfig,
  defaultTvScenes,
  isSafePublicTvImageRef,
  isSafeQrText,
  isValidTvScreenId,
  isWifiQrText,
  resolveStreamEmbedUrl,
  sanitizePublicTvConfig,
  sanitizeQrText,
  sanitizeScenes,
  sanitizeTvScreenId,
  sanitizeTvStreamUrl,
  validatePublicTvPayload
};
