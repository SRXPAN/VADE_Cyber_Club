// Спільний санітайзер та D1-хелпери для /api/site-content, /api/site-content/versions і /api/site-content/rollback.

export const SITE_CONTENT_SCHEMA_VERSION = 1;
export const SUPPORTED_SITE_CONTENT_SCHEMA_VERSIONS = [1];
export const MAX_SITE_CONTENT_BYTES = 64 * 1024;
export const MAX_SITE_CONTENT_VERSIONS = 30;

export const ALLOWED_CONTENT_KEYS = [
  "hours",
  "zones",
  "packages",
  "liveStream",
  "booking",
  "games",
  "highlights",
  "reviews",
  "faq",
  "socials",
  "links",
  "promoBar",
];

const ALLOWED_LANGS = ["pl", "en", "uk", "ru"];
const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const ALLOWED_NETWORKS = new Set([
  "instagram",
  "tiktok",
  "telegram",
  "discord",
  "youtube",
  "facebook",
  "whatsapp",
  "viber",
  "x",
]);
const ALLOWED_ICONS = new Set([
  ...ALLOWED_NETWORKS,
  "phone",
  "utensils",
  "trophy",
  "handshake",
  "map-pin",
  "gamepad-2",
  "monitor",
  "link",
]);
const ALLOWED_LINK_TYPES = new Set(["link", "social", "phone"]);
const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const CSS_VAR_COLOR_RE = /^var\(--accent(?:-2)?\)$/;
const CTRL_RE = /[\u0000-\u001f\u007f]/g;
const INVISIBLE_FORMAT_RE = /[\u0000-\u001f\u007f\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;
const STRICT_TEL_RE = /^tel:\+?[0-9]{5,20}$/;

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function cleanStr(v, maxLen) {
  if (typeof v !== "string") return "";
  return v.replace(CTRL_RE, "").trim().slice(0, maxLen);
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

/** Приймає лише валідні https:// URL без пробілів і керуючих символів. */
export function sanitizeHttpsUrl(v) {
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
  const parsed = new Date(`${s}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== s) return null;
  return s;
}

// Час клубу. Рядки дати/часу без поясу ("2026-12-24T18:00") — це місцевий час клубу, а не UTC.
export const CLUB_TIME_ZONE = "Europe/Warsaw";
const NAIVE_DATE_TIME_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?)?$/;
let clubTzFormatter = null;

// Зсув поясу клубу (мс, місцевий − UTC) у момент utcMs; через Intl, тож DST береться з даних поясу.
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
      second: "2-digit",
    });
  }
  const p = {};
  for (const part of clubTzFormatter.formatToParts(new Date(utcMs))) p[part.type] = part.value;
  const wallMs = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second);
  return wallMs - (utcMs - (((utcMs % 1000) + 1000) % 1000));
}

// "YYYY-MM-DD[THH:MM[:SS[.mmm]]]" без поясу → мс UTC для цього часу в Europe/Warsaw; null, якщо дата некоректна.
export function parseNaiveClubDateTime(s) {
  const m = NAIVE_DATE_TIME_RE.exec(s);
  if (!m) return null;
  const [y, mo, d, h = 0, mi = 0, sec = 0] = m.slice(1, 7).map((x) => (x === undefined ? 0 : Number(x)));
  const ms = m[7] ? Number(m[7].padEnd(3, "0")) : 0;
  if (h > 23 || mi > 59 || sec > 59) return null;
  const wall = Date.UTC(y, mo - 1, d, h, mi, sec, ms);
  const check = new Date(wall);
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null;
  // Дві ітерації: зсув на момент, близький до шуканого, — коректно і біля переходу на літній/зимовий час.
  const first = wall - clubTzOffsetMs(wall);
  return wall - clubTzOffsetMs(first);
}

function sanitizeTimestamp(v) {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") {
    return Number.isFinite(v) && v > 0 ? Math.floor(v) : null;
  }
  if (typeof v === "string") {
    const s = cleanStr(v, 64);
    if (!s) return null;
    if (NAIVE_DATE_TIME_RE.test(s)) {
      const local = parseNaiveClubDateTime(s);
      return local === null ? null : new Date(local).toISOString();
    }
    // Явний пояс (Z або ±HH:MM) — як є.
    const ms = Date.parse(s);
    if (!Number.isNaN(ms)) return new Date(ms).toISOString();
  }
  return null;
}

function sanitizePrice(v) {
  if (v === "") return "";
  if (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 100000) {
    return Math.round(v * 100) / 100;
  }
  return "";
}

function sanitizeHours(raw) {
  if (!isPlainObject(raw)) return null;
  const out = {};
  for (const day of DAYS) {
    const cleanDay = sanitizeDayHours(raw[day]);
    if (cleanDay) out[day] = cleanDay;
  }
  const exceptions = [];
  if (Array.isArray(raw.exceptions)) {
    const seenDates = new Set();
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
        ...(hasText(note) ? { note } : {}),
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
    if (item.price !== undefined) {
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
          ...(hasText(hours) ? { hours } : {}),
          price,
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
      const specs = item.specs
        .slice(0, 12)
        .map((s) => sanitizeLocalized(s, 100))
        .filter(hasText);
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
      ...(hasText(unit) ? { unit } : {}),
      ...(hasText(details) ? { details } : {}),
      ...(hasText(hours) ? { hours } : {}),
      ...(hasText(bonus) ? { bonus } : {}),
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
    ...(hasText(text) ? { text } : {}),
    ...(hasText(subtitle) ? { subtitle } : {}),
  };
}

function sanitizeBooking(raw) {
  if (!isPlainObject(raw)) return null;
  const url = sanitizeBookingUrl(raw.url);
  const title = sanitizeLocalized(raw.title, 80);
  const subtitle = sanitizeLocalized(raw.subtitle, 120);
  return {
    url,
    ...(hasText(title) ? { title } : {}),
    ...(hasText(subtitle) ? { subtitle } : {}),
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
  const out = {};
  if (typeof raw.rating === "number" && Number.isFinite(raw.rating) && raw.rating >= 1 && raw.rating <= 5) {
    out.rating = Math.round(raw.rating * 10) / 10;
  }
  if (typeof raw.count === "number" && Number.isFinite(raw.count) && raw.count >= 0) {
    out.count = Math.min(1_000_000, Math.floor(raw.count));
  }
  if (typeof raw.showRatingFrom === "number" && Number.isFinite(raw.showRatingFrom) && raw.showRatingFrom >= 0) {
    out.showRatingFrom = Math.min(100_000, Math.floor(raw.showRatingFrom));
  }
  out.url = sanitizeHttpsUrl(raw.url);
  out.writeUrl = sanitizeHttpsUrl(raw.writeUrl);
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
      const qLang = cleanStr(q.lang, 10).toLowerCase();
      if (qLang && ALLOWED_LANGS.includes(qLang === "ua" ? "uk" : qLang)) {
        item.lang = qLang === "ua" ? "uk" : qLang;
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
    const a = sanitizeLocalized(item.a, 1000);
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
    const type = ALLOWED_LINK_TYPES.has(item.type) ? item.type : undefined;
    const icon = typeof item.icon === "string" ? cleanStr(item.icon, 32).toLowerCase() : "";
    const colorRaw = cleanStr(item.color, 32);
    const color = HEX_COLOR_RE.test(colorRaw) || CSS_VAR_COLOR_RE.test(colorRaw) ? colorRaw : "";
    const url = type === "phone" && typeof item.url === "string" && STRICT_TEL_RE.test(item.url.trim())
      ? item.url.trim()
      : sanitizeHttpsUrl(item.url);
    const title = sanitizeLocalized(item.title, 80);
    const subtitle = sanitizeLocalized(item.subtitle, 140);
    if (!hasText(title) && !url && type !== "phone") continue;
    out.push({
      ...(id ? { id } : {}),
      ...(type ? { type } : {}),
      ...(ALLOWED_ICONS.has(icon) ? { icon } : {}),
      ...(color ? { color } : {}),
      url,
      ...(hasText(title) ? { title } : {}),
      ...(hasText(subtitle) ? { subtitle } : {}),
    });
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
    endAt,
  };
}

/** Валідує базову структуру та schemaVersion вхідного payload до санітизації. */
export function validateSiteContentPayload(raw) {
  if (!isPlainObject(raw)) {
    return { code: "bad_payload", message: "Invalid payload", status: 400 };
  }
  if (
    raw.schemaVersion !== undefined &&
    (typeof raw.schemaVersion !== "number" || !SUPPORTED_SITE_CONTENT_SCHEMA_VERSIONS.includes(raw.schemaVersion))
  ) {
    return { code: "bad_schema_version", message: "Unsupported site content schema version", status: 400 };
  }
  return null;
}

/** Санітизує документ контенту сайту за білим списком ключів, типами, довжинами й https-URL. */
export function sanitizeSiteContent(raw) {
  if (validateSiteContentPayload(raw)) return null;

  const out = { schemaVersion: SITE_CONTENT_SCHEMA_VERSION };

  if (raw.hours !== undefined) {
    const clean = sanitizeHours(raw.hours);
    if (clean) out.hours = clean;
  }
  if (raw.zones !== undefined) {
    out.zones = sanitizeZones(raw.zones);
  }
  if (raw.packages !== undefined) {
    out.packages = sanitizePackages(raw.packages);
  }
  if (raw.liveStream !== undefined) {
    const clean = sanitizeLiveStream(raw.liveStream);
    if (clean) out.liveStream = clean;
  }
  if (raw.booking !== undefined) {
    const clean = sanitizeBooking(raw.booking);
    if (clean) out.booking = clean;
  }
  if (raw.games !== undefined) {
    out.games = sanitizeStringList(raw.games, 30, 60);
  }
  if (raw.highlights !== undefined) {
    out.highlights = sanitizeStringList(raw.highlights, 12, 80);
  }
  if (raw.reviews !== undefined) {
    const clean = sanitizeReviews(raw.reviews);
    if (clean) out.reviews = clean;
  }
  if (raw.faq !== undefined) {
    out.faq = sanitizeFaq(raw.faq);
  }
  if (raw.socials !== undefined) {
    out.socials = sanitizeSocials(raw.socials);
  }
  if (raw.links !== undefined) {
    out.links = sanitizeLinks(raw.links);
  }
  if (raw.promoBar !== undefined) {
    const clean = sanitizePromoBar(raw.promoBar);
    if (clean) out.promoBar = clean;
  }

  return out;
}

const schemaReadyDbs = new WeakSet();
export async function ensureSiteContentSchema(db) {
  if (schemaReadyDbs.has(db)) return;
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS site_content (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      )`
    )
    .run();
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS site_content_versions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        note TEXT NOT NULL DEFAULT ''
      )`
    )
    .run();
  schemaReadyDbs.add(db);
}

export function cleanVersionNote(rawNote) {
  return cleanStr(rawNote, 140);
}

export async function commitSiteContent(db, cleanDoc, note = "") {
  const serialized = JSON.stringify(cleanDoc);
  const totalBytes = new TextEncoder().encode(serialized).byteLength;
  if (totalBytes > MAX_SITE_CONTENT_BYTES) {
    return { ok: false, status: 413, code: "payload_too_large", message: "Payload too large" };
  }

  const now = Date.now();
  const safeNote = cleanVersionNote(note);

  await ensureSiteContentSchema(db);
  await db.batch([
    db
      .prepare(
        `INSERT INTO site_content (id, json, updated_at) VALUES (1, ?1, ?2)
         ON CONFLICT(id) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at`
      )
      .bind(serialized, now),
    db
      .prepare(`INSERT INTO site_content_versions (json, created_at, note) VALUES (?1, ?2, ?3)`)
      .bind(serialized, now, safeNote),
    db
      .prepare(
        `DELETE FROM site_content_versions
         WHERE id NOT IN (SELECT id FROM site_content_versions ORDER BY id DESC LIMIT ?1)`
      )
      .bind(MAX_SITE_CONTENT_VERSIONS),
  ]);

  return { ok: true, updatedAt: now, bytes: totalBytes };
}
