// AUTO-GENERATED from SRXPAN/Vade_launcher (packages/protocol). DO NOT EDIT MANUALLY.
// Regenerate via: npm run schemas:generate -- <path-to-site-repo>

// packages/protocol/src/media.ts
var MEDIA_MAX_IMAGE_BYTES = 2 * 1024 * 1024;
var MEDIA_MAX_VIDEO_BYTES = 30 * 1024 * 1024;
var MEDIA_URL_RE = /^\/media\/([a-f0-9]{16,64}\.(?:webp|jpg|png|mp4|webm))$/i;
function isSafeMediaUrl(v) {
  return typeof v === "string" && MEDIA_URL_RE.test(v.trim());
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

// packages/protocol/src/siteContent.ts
var SITE_CONTENT_SCHEMA_VERSION = 1;
var SUPPORTED_SITE_CONTENT_SCHEMA_VERSIONS = [1];
var MAX_SITE_CONTENT_BYTES = 64 * 1024;
var MAX_SITE_CONTENT_VERSIONS = 30;
var ALLOWED_CONTENT_KEYS = [
  "hours",
  "zones",
  "packages",
  "liveStream",
  "booking",
  "games",
  "highlights",
  "gallery",
  "reviews",
  "faq",
  "socials",
  "links",
  "promoBar"
];
var ALLOWED_LANGS = ["pl", "en", "uk", "ru"];
var DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
var ALLOWED_NETWORKS = /* @__PURE__ */ new Set([
  "instagram",
  "tiktok",
  "telegram",
  "discord",
  "youtube",
  "facebook",
  "whatsapp",
  "viber",
  "x"
]);
var ALLOWED_ICONS = /* @__PURE__ */ new Set([
  ...ALLOWED_NETWORKS,
  "phone",
  "utensils",
  "trophy",
  "handshake",
  "map-pin",
  "gamepad-2",
  "monitor",
  "link"
]);
var ALLOWED_LINK_TYPES = /* @__PURE__ */ new Set(["link", "social", "phone"]);
var HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
var CSS_VAR_COLOR_RE = /^var\(--accent(?:-2)?\)$/;
var CTRL_RE2 = /[\u0000-\u001f\u007f]/g;
var INVISIBLE_FORMAT_RE = /[\u0000-\u001f\u007f\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;
var STRICT_TEL_RE = /^tel:\+?[0-9]{5,20}$/;
function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}
function cleanStr(v, maxLen) {
  if (typeof v !== "string") return "";
  return v.replace(CTRL_RE2, "").trim().slice(0, maxLen);
}
function sanitizeLocalized(v, maxLen) {
  if (typeof v === "string") return cleanStr(v, maxLen);
  if (!isPlainObject(v)) return "";
  const out = {};
  for (const [rawKey, rawVal] of Object.entries(v)) {
    const key = rawKey === "ua" ? "uk" : rawKey;
    if (!ALLOWED_LANGS.includes(key) || typeof rawVal !== "string") continue;
    out[key] = cleanStr(rawVal, maxLen);
  }
  return Object.keys(out).length ? out : "";
}
function hasText(v) {
  if (typeof v === "string") return v.length > 0;
  if (isPlainObject(v)) return Object.values(v).some((s) => typeof s === "string" && s.length > 0);
  return false;
}
function sanitizeHttpsUrl(v) {
  if (typeof v !== "string") return "";
  const cleaned = v.replace(INVISIBLE_FORMAT_RE, "").trim().slice(0, 500);
  if (!cleaned || /\s/.test(cleaned)) return "";
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== "https:" || !parsed.hostname) return "";
    return cleaned;
  } catch {
    return "";
  }
}
function sanitizeBookingUrl(v) {
  if (typeof v !== "string") return "";
  const cleaned = v.replace(INVISIBLE_FORMAT_RE, "").trim().slice(0, 500);
  if (!cleaned) return "";
  if (STRICT_TEL_RE.test(cleaned)) return cleaned;
  return sanitizeHttpsUrl(cleaned);
}
function sanitizeDayHours(v) {
  const s = cleanStr(v, 32).toLowerCase();
  if (s === "closed" || s === "24h") return s;
  const m = s.match(/^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const [, h1s, m1s, h2s, m2s] = m;
  const h1 = Number(h1s);
  const m1 = Number(m1s);
  const h2 = Number(h2s);
  const m2 = Number(m2s);
  const validPair = (h, min) => h >= 0 && h <= 24 && min >= 0 && min <= 59 && (h < 24 || min === 0);
  if (!validPair(h1, m1) || !validPair(h2, m2)) return null;
  return `${String(h1).padStart(2, "0")}:${String(m1).padStart(2, "0")}-${String(h2).padStart(2, "0")}:${String(m2).padStart(2, "0")}`;
}
function sanitizeDateYmd(v) {
  const s = cleanStr(v, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const parsed = /* @__PURE__ */ new Date(`${s}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== s) return null;
  return s;
}
function sanitizePrice(v) {
  if (v === "") return "";
  if (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1e5) {
    return Math.round(v * 100) / 100;
  }
  return "";
}
function sanitizeHours(raw) {
  if (!isPlainObject(raw)) return null;
  const out = { exceptions: [] };
  for (const day of DAYS) {
    const cleanDay = sanitizeDayHours(raw[day]);
    if (cleanDay) out[day] = cleanDay;
  }
  const exceptions = [];
  if (Array.isArray(raw.exceptions)) {
    const seenDates = /* @__PURE__ */ new Set();
    for (const item of raw.exceptions) {
      if (exceptions.length >= 31) break;
      if (!isPlainObject(item)) continue;
      const date = sanitizeDateYmd(item.date);
      const hours = sanitizeDayHours(item.hours);
      if (!date || !hours || seenDates.has(date)) continue;
      seenDates.add(date);
      const note = sanitizeLocalized(item.note, 120);
      exceptions.push({
        date,
        hours,
        ...hasText(note) ? { note } : {}
      });
    }
  }
  out.exceptions = exceptions;
  return out;
}
function sanitizeZones(raw) {
  if (!Array.isArray(raw)) return [];
  const zones = [];
  for (const item of raw) {
    if (zones.length >= 16) break;
    if (!isPlainObject(item)) continue;
    const name = sanitizeLocalized(item.name, 80);
    if (!hasText(name)) continue;
    const zone = { name };
    if (item.price !== void 0) {
      zone.price = sanitizePrice(item.price);
    }
    if (Array.isArray(item.rates)) {
      const rates = [];
      for (const r of item.rates) {
        if (rates.length >= 14) break;
        if (!isPlainObject(r)) continue;
        const price = sanitizePrice(r.price);
        if (price === "") continue;
        const days = sanitizeLocalized(r.days, 60);
        const hours = sanitizeLocalized(r.hours, 80);
        if (!hasText(days)) continue;
        rates.push({
          days,
          ...hasText(hours) ? { hours } : {},
          price
        });
      }
      if (rates.length) zone.rates = rates;
    }
    const unit = sanitizeLocalized(item.unit, 20);
    if (hasText(unit)) zone.unit = unit;
    if (item.featured === true) zone.featured = true;
    const badge = sanitizeLocalized(item.badge, 40);
    if (hasText(badge)) zone.badge = badge;
    if (Array.isArray(item.specs)) {
      const specs = item.specs.slice(0, 12).map((s) => sanitizeLocalized(s, 100)).filter(hasText);
      if (specs.length) zone.specs = specs;
    }
    zones.push(zone);
  }
  return zones;
}
function sanitizePackages(raw) {
  if (!Array.isArray(raw)) return [];
  const packs = [];
  for (const item of raw) {
    if (packs.length >= 16) break;
    if (!isPlainObject(item)) continue;
    const name = sanitizeLocalized(item.name, 80);
    if (!hasText(name)) continue;
    const price = sanitizePrice(item.price);
    const unit = sanitizeLocalized(item.unit, 20);
    const details = sanitizeLocalized(item.details, 120);
    const hours = sanitizeLocalized(item.hours, 80);
    const bonus = sanitizeLocalized(item.bonus, 120);
    packs.push({
      name,
      price,
      ...hasText(unit) ? { unit } : {},
      ...hasText(details) ? { details } : {},
      ...hasText(hours) ? { hours } : {},
      ...hasText(bonus) ? { bonus } : {}
    });
  }
  return packs;
}
function sanitizeLiveStream(raw) {
  if (!isPlainObject(raw)) return null;
  const url = sanitizeHttpsUrl(raw.url);
  const active = raw.active === true && Boolean(url);
  const autoOffAt = sanitizeTimestamp(raw.autoOffAt);
  const text = sanitizeLocalized(raw.text, 100);
  const subtitle = sanitizeLocalized(raw.subtitle, 120);
  return {
    active,
    url,
    autoOffAt,
    ...hasText(text) ? { text } : {},
    ...hasText(subtitle) ? { subtitle } : {}
  };
}
function sanitizeBooking(raw) {
  if (!isPlainObject(raw)) return null;
  const url = sanitizeBookingUrl(raw.url);
  const title = sanitizeLocalized(raw.title, 80);
  const subtitle = sanitizeLocalized(raw.subtitle, 120);
  return {
    url,
    ...hasText(title) ? { title } : {},
    ...hasText(subtitle) ? { subtitle } : {}
  };
}
function sanitizeStringList(raw, maxItems, maxLen) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw) {
    if (out.length >= maxItems) break;
    const val = sanitizeLocalized(item, maxLen);
    if (hasText(val)) out.push(val);
  }
  return out;
}
function sanitizeReviews(raw) {
  if (!isPlainObject(raw)) return null;
  const out = {
    url: sanitizeHttpsUrl(raw.url),
    writeUrl: sanitizeHttpsUrl(raw.writeUrl),
    quotes: []
  };
  if (typeof raw.rating === "number" && Number.isFinite(raw.rating) && raw.rating >= 1 && raw.rating <= 5) {
    out.rating = Math.round(raw.rating * 10) / 10;
  }
  if (typeof raw.count === "number" && Number.isFinite(raw.count) && raw.count >= 0) {
    out.count = Math.min(1e6, Math.floor(raw.count));
  }
  if (typeof raw.showRatingFrom === "number" && Number.isFinite(raw.showRatingFrom) && raw.showRatingFrom >= 0) {
    out.showRatingFrom = Math.min(1e5, Math.floor(raw.showRatingFrom));
  }
  const quotes = [];
  if (Array.isArray(raw.quotes)) {
    for (const q of raw.quotes) {
      if (quotes.length >= 20) break;
      if (!isPlainObject(q)) continue;
      const author = cleanStr(q.author, 80);
      const text = sanitizeLocalized(q.text, 800);
      if (!author || !hasText(text)) continue;
      const item = { author, text };
      if (typeof q.stars === "number" && Number.isFinite(q.stars)) {
        item.stars = Math.min(5, Math.max(1, Math.round(q.stars)));
      }
      const qLangRaw = cleanStr(q.lang, 10).toLowerCase();
      const qLang = qLangRaw === "ua" ? "uk" : qLangRaw;
      if (qLang && ALLOWED_LANGS.includes(qLang)) {
        item.lang = qLang;
      }
      const translated = sanitizeLocalized(q.translated, 100);
      if (hasText(translated)) item.translated = translated;
      quotes.push(item);
    }
  }
  out.quotes = quotes;
  return out;
}
function sanitizeFaq(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw) {
    if (out.length >= 30) break;
    if (!isPlainObject(item)) continue;
    const q = sanitizeLocalized(item.q, 200);
    if (!hasText(q)) continue;
    const a = sanitizeLocalized(item.a, 1e3);
    out.push({ q, a });
  }
  return out;
}
function sanitizeSocials(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw) {
    if (out.length >= 16) break;
    if (!isPlainObject(item)) continue;
    const network = cleanStr(item.network, 32).toLowerCase();
    const url = sanitizeHttpsUrl(item.url);
    if (!ALLOWED_NETWORKS.has(network) || !url) continue;
    out.push({ network, url });
  }
  return out;
}
function sanitizeLinks(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw) {
    if (out.length >= 30) break;
    if (!isPlainObject(item)) continue;
    const id = cleanStr(item.id, 48).replace(/[^a-zA-Z0-9_-]/g, "");
    const type = typeof item.type === "string" && ALLOWED_LINK_TYPES.has(item.type) ? item.type : void 0;
    const icon = typeof item.icon === "string" ? cleanStr(item.icon, 32).toLowerCase() : "";
    const colorRaw = cleanStr(item.color, 32);
    const color = HEX_COLOR_RE.test(colorRaw) || CSS_VAR_COLOR_RE.test(colorRaw) ? colorRaw : "";
    const cleanedTel = typeof item.url === "string" ? item.url.replace(INVISIBLE_FORMAT_RE, "").trim() : "";
    const url = type === "phone" && STRICT_TEL_RE.test(cleanedTel) ? cleanedTel : sanitizeHttpsUrl(item.url);
    const title = sanitizeLocalized(item.title, 80);
    const subtitle = sanitizeLocalized(item.subtitle, 140);
    if (!hasText(title) && !url && type !== "phone") continue;
    out.push({
      ...id ? { id } : {},
      ...type ? { type } : {},
      ...ALLOWED_ICONS.has(icon) ? { icon } : {},
      ...color ? { color } : {},
      url,
      ...hasText(title) ? { title } : {},
      ...hasText(subtitle) ? { subtitle } : {}
    });
  }
  return out;
}
function sanitizeMediaOrHttpsUrl(v) {
  if (typeof v !== "string") return "";
  const trimmed = v.replace(INVISIBLE_FORMAT_RE, "").trim();
  if (!trimmed) return "";
  if (isSafeMediaUrl(trimmed)) return trimmed;
  if (/^assets\/[a-zA-Z0-9._/-]+\.(?:webp|jpg|jpeg|png|mp4|webm)$/i.test(trimmed) && !trimmed.includes("..")) {
    return trimmed;
  }
  return sanitizeHttpsUrl(trimmed);
}
function sanitizeGallery(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw) {
    if (out.length >= 30) break;
    if (!isPlainObject(item)) continue;
    const src = sanitizeMediaOrHttpsUrl(item.src);
    const caption = sanitizeLocalized(item.caption, 140);
    const icon = cleanStr(item.icon, 24);
    if (!src) continue;
    const next = { src };
    if (icon && ALLOWED_ICONS.has(icon)) next.icon = icon;
    if (hasText(caption)) next.caption = caption;
    if (typeof item.isVideo === "boolean") next.isVideo = item.isVideo;
    else if (/\.(?:mp4|webm)$/i.test(src)) next.isVideo = true;
    out.push(next);
  }
  return out;
}
function sanitizePromoBar(raw) {
  if (!isPlainObject(raw)) return null;
  const text = sanitizeLocalized(raw.text, 200);
  const url = sanitizeHttpsUrl(raw.url);
  const startAt = sanitizeTimestamp(raw.startAt);
  const endAt = sanitizeTimestamp(raw.endAt);
  return {
    enabled: raw.enabled === true && hasText(text),
    text,
    url,
    startAt,
    endAt
  };
}
function cleanVersionNote(rawNote) {
  return cleanStr(rawNote, 140);
}
function validateSiteContentPayload(raw) {
  if (!isPlainObject(raw)) {
    return { code: "bad_payload", message: "Invalid payload", status: 400 };
  }
  if (raw.schemaVersion !== void 0 && (typeof raw.schemaVersion !== "number" || !SUPPORTED_SITE_CONTENT_SCHEMA_VERSIONS.includes(raw.schemaVersion))) {
    return { code: "bad_schema_version", message: "Unsupported site content schema version", status: 400 };
  }
  return null;
}
function sanitizeSiteContent(raw) {
  if (validateSiteContentPayload(raw)) return null;
  const src = raw;
  const out = { schemaVersion: SITE_CONTENT_SCHEMA_VERSION };
  if (src.hours !== void 0) {
    const clean = sanitizeHours(src.hours);
    if (clean) out.hours = clean;
  }
  if (src.zones !== void 0) {
    out.zones = sanitizeZones(src.zones);
  }
  if (src.packages !== void 0) {
    out.packages = sanitizePackages(src.packages);
  }
  if (src.liveStream !== void 0) {
    const clean = sanitizeLiveStream(src.liveStream);
    if (clean) out.liveStream = clean;
  }
  if (src.booking !== void 0) {
    const clean = sanitizeBooking(src.booking);
    if (clean) out.booking = clean;
  }
  if (src.games !== void 0) {
    out.games = sanitizeStringList(src.games, 30, 60);
  }
  if (src.highlights !== void 0) {
    out.highlights = sanitizeStringList(src.highlights, 12, 80);
  }
  if (src.gallery !== void 0) {
    out.gallery = sanitizeGallery(src.gallery);
  }
  if (src.reviews !== void 0) {
    const clean = sanitizeReviews(src.reviews);
    if (clean) out.reviews = clean;
  }
  if (src.faq !== void 0) {
    out.faq = sanitizeFaq(src.faq);
  }
  if (src.socials !== void 0) {
    out.socials = sanitizeSocials(src.socials);
  }
  if (src.links !== void 0) {
    out.links = sanitizeLinks(src.links);
  }
  if (src.promoBar !== void 0) {
    const clean = sanitizePromoBar(src.promoBar);
    if (clean) out.promoBar = clean;
  }
  return out;
}
export {
  ALLOWED_CONTENT_KEYS,
  MAX_SITE_CONTENT_BYTES,
  MAX_SITE_CONTENT_VERSIONS,
  SITE_CONTENT_SCHEMA_VERSION,
  SUPPORTED_SITE_CONTENT_SCHEMA_VERSIONS,
  cleanVersionNote,
  sanitizeHttpsUrl,
  sanitizeSiteContent,
  validateSiteContentPayload
};
