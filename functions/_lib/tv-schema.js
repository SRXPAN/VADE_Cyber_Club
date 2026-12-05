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

// packages/protocol/src/warsawTime.ts
var WARSAW_TIMEZONE = "Europe/Warsaw";
var CTRL_RE = /[\u0000-\u001f\u007f]/g;
function zonedWallTimeToMs(y, m, d, hh, mm, ss, timeZone = WARSAW_TIMEZONE) {
  const utcGuess = Date.UTC(y, m - 1, d, hh, mm, ss);
  try {
    const fmtParts = (ms) => {
      const parts = new Intl.DateTimeFormat("en-GB", {
        timeZone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23"
      }).formatToParts(new Date(ms));
      const get = (type) => Number(parts.find((p) => p.type === type)?.value);
      return Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
    };
    const candidate = utcGuess - (fmtParts(utcGuess) - utcGuess);
    return utcGuess - (fmtParts(candidate) - candidate);
  } catch {
    return utcGuess;
  }
}
function sanitizeTimestamp(v) {
  if (v === null || v === void 0 || v === "") return null;
  if (typeof v === "number") {
    return Number.isFinite(v) && v > 0 ? Math.floor(v) : null;
  }
  if (typeof v === "string") {
    const s = v.replace(CTRL_RE, "").trim().slice(0, 64);
    if (!s) return null;
    if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(s)) {
      const ms2 = Date.parse(s);
      return Number.isNaN(ms2) ? null : new Date(ms2).toISOString();
    }
    const naive = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?)?$/);
    if (naive) {
      const y = Number(naive[1]);
      const m = Number(naive[2]);
      const d = Number(naive[3]);
      const hh = Number(naive[4] ?? "0");
      const mm = Number(naive[5] ?? "0");
      const ss = Number(naive[6] ?? "0");
      const msPart = Number((naive[7] ?? "0").padEnd(3, "0"));
      const calCheck = new Date(Date.UTC(y, m - 1, d));
      if (m >= 1 && m <= 12 && d >= 1 && d <= 31 && calCheck.getUTCFullYear() === y && calCheck.getUTCMonth() === m - 1 && calCheck.getUTCDate() === d && hh <= 23 && mm <= 59 && ss <= 59) {
        return new Date(zonedWallTimeToMs(y, m, d, hh, mm, ss, WARSAW_TIMEZONE) + msPart).toISOString();
      }
      return null;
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
var TV_SCHEMA_VERSION = 2;
var SUPPORTED_TV_SCHEMA_VERSIONS = [1, 2];
var DEFAULT_TV_SCREEN_ID = "default";
var DEFAULT_TV_SCENE_ID = "map_promo";
var TV_SCREEN_ID_RE = /^[a-zA-Z0-9-]{1,32}$/;
var TV_LIMITS = {
  maxSlides: 8,
  maxQrCards: 4,
  maxScreens: 64,
  minDurationSec: 5,
  maxDurationSec: 30,
  defaultDurationSec: 8,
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
function cleanUniqueId(raw, used, prefix) {
  let id = typeof raw === "string" ? raw.trim().replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48) : "";
  if (!id || used.has(id)) {
    let n = used.size + 1;
    while (used.has(`${prefix}-${n}`)) n++;
    id = `${prefix}-${n}`;
  }
  used.add(id);
  return id;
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
    slides.push({
      id: cleanUniqueId(s.id, slideIds, "slide"),
      enabled: s.enabled !== false,
      imageDataUrl,
      mode,
      ...title ? { title } : {},
      ...subtitle ? { subtitle } : {},
      ...durationSec !== void 0 ? { durationSec } : {},
      ...startAt !== null ? { startAt } : {},
      ...endAt !== null ? { endAt } : {}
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
function sanitizeScreens(rawScreens) {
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
    screens.push({
      id,
      name,
      sceneId: DEFAULT_TV_SCENE_ID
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
  const screens = sanitizeScreens(src.screens);
  return {
    schemaVersion: TV_SCHEMA_VERSION,
    updatedAt,
    lang,
    defaultSlideDurationSec,
    slides,
    qrCards,
    screens
  };
}
export {
  DEFAULT_TV_SCENE_ID,
  DEFAULT_TV_SCREEN_ID,
  SUPPORTED_TV_SCHEMA_VERSIONS,
  TV_LIMITS,
  TV_PUBLIC_MAX_BODY_BYTES,
  TV_SCHEMA_VERSION,
  TV_SCREEN_ID_RE,
  defaultPublicTvConfig,
  isSafePublicTvImageRef,
  isSafeQrText,
  isValidTvScreenId,
  isWifiQrText,
  sanitizePublicTvConfig,
  sanitizeQrText,
  sanitizeTvScreenId,
  validatePublicTvPayload
};
