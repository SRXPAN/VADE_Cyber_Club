// Спільна бібліотека Zero-Trust бронювання ПК:
// схема D1, серверний розрахунок тарифів, валідація заявок, Cloudflare Turnstile (fail-closed),
// захист CSV/XLSX від formula injection та перевірка magic bytes .xlsx без макросів.

const MAX_BOOKING_HORIZON_SEC = 30 * 86400;
const CLOCK_SKEW_TOLERANCE_SEC = 300;
const MIN_DURATION_MIN = 60;
const MAX_DURATION_MIN = 720;
const DURATION_STEP_MIN = 30;
const TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const TURNSTILE_TIMEOUT_MS = 5000;
const DEFAULT_MAX_XLSX_BYTES = 10 * 1024 * 1024;
const MIN_XLSX_BYTES = 30;

export const BOOKING_STATUSES = ["confirmed", "pending", "cancelled"];

// Тарифи відповідають реальним зонам клубу в vade/config.js (PLN за 1 годину):
// Standard (ПК 1–17, 20–29): Пн 06:00 -> Чт 24:00 = 7 PLN/год, Пт 00:00 -> Пн 06:00 = 10 PLN/год.
// Streamer (ПК 18–19):       Пн 06:00 -> Чт 24:00 = 10 PLN/год, Пт 00:00 -> Пн 06:00 = 13 PLN/год.
export const ZONE_TARIFFS = Object.freeze({
  standard: Object.freeze({ weekdayPln: 7, weekendPln: 10 }),
  streamer: Object.freeze({ weekdayPln: 10, weekendPln: 13 }),
});

const PC_ID_RE = /^[A-Za-z0-9_-]{1,32}$/;
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;
const PHONE_RE = /^\+?[0-9][0-9\s()-]{6,22}$/;
const EMAIL_RE = /^[^\s@<>()[\]\\,;:"']+@[^\s@<>()[\]\\,;:"']+\.[A-Za-z]{2,24}$/;
const TELEGRAM_RE = /^@[A-Za-z][A-Za-z0-9_]{3,31}$/;
const FORMULA_TRIGGER_RE = /^[ \u00A0\u2000-\u200B\t\r\n]*[=+\-@\t\r\n]/;

const BOOKINGS_SCHEMA = `CREATE TABLE IF NOT EXISTS bookings (
  id              TEXT PRIMARY KEY,
  pc_id           TEXT NOT NULL,
  zone            TEXT NOT NULL,
  start_ts        INTEGER NOT NULL,
  end_ts          INTEGER NOT NULL,
  duration_min    INTEGER NOT NULL,
  price_pln       REAL NOT NULL,
  status          TEXT NOT NULL DEFAULT 'confirmed',
  customer_name   TEXT NOT NULL,
  contact         TEXT NOT NULL,
  gdpr_consent    INTEGER NOT NULL DEFAULT 1,
  gdpr_consent_ts INTEGER NOT NULL,
  client_ip_hash  TEXT NOT NULL DEFAULT '',
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL
)`;

const BOOKING_AUDIT_SCHEMA = `CREATE TABLE IF NOT EXISTS booking_audit (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id  TEXT NOT NULL,
  action      TEXT NOT NULL,
  actor       TEXT NOT NULL,
  meta_json   TEXT NOT NULL DEFAULT '{}',
  created_at  INTEGER NOT NULL
)`;

const BOOKINGS_INDEX_PC_TIME = `CREATE INDEX IF NOT EXISTS idx_bookings_pc_time
  ON bookings (pc_id, status, start_ts, end_ts)`;

const BOOKINGS_INDEX_CREATED = `CREATE INDEX IF NOT EXISTS idx_bookings_created
  ON bookings (created_at DESC)`;

const AUDIT_INDEX_BOOKING = `CREATE INDEX IF NOT EXISTS idx_booking_audit_booking
  ON booking_audit (booking_id, created_at DESC)`;

const bookingSchemaReadyDbs = new WeakSet();

export async function ensureBookingSchema(db) {
  if (bookingSchemaReadyDbs.has(db)) return;
  await db.prepare(BOOKINGS_SCHEMA).run();
  await db.prepare(BOOKING_AUDIT_SCHEMA).run();
  await db.prepare(BOOKINGS_INDEX_PC_TIME).run();
  await db.prepare(BOOKINGS_INDEX_CREATED).run();
  await db.prepare(AUDIT_INDEX_BOOKING).run();
  bookingSchemaReadyDbs.add(db);
}

const warsawWeekdayHourFmt = new Intl.DateTimeFormat("en-US", {
  timeZone: "Europe/Warsaw",
  weekday: "short",
  hour: "2-digit",
  hourCycle: "h23",
});

function isWeekendTariffEpoch(startTs) {
  if (!Number.isSafeInteger(startTs)) return false;
  const parts = warsawWeekdayHourFmt.formatToParts(new Date(startTs * 1000));
  const weekday = parts.find((p) => p.type === "weekday")?.value;
  const hour = Number(parts.find((p) => p.type === "hour")?.value);
  if (weekday === "Fri" || weekday === "Sat" || weekday === "Sun") return true;
  if (weekday === "Mon" && Number.isFinite(hour) && hour < 6) return true;
  return false;
}

export function normalizeZone(zone) {
  if (typeof zone !== "string") return "";
  const normalized = zone.trim().toLowerCase();
  return Object.hasOwn(ZONE_TARIFFS, normalized) ? normalized : "";
}

// Чистий серверний розрахунок вартості: клієнтські ціни ніколи не використовуються.
export function calculateBookingPrice(zone, durationMinutes, startTs = null) {
  const canonicalZone = normalizeZone(zone);
  if (!canonicalZone) {
    return { ok: false, code: "bad_zone", error: "Unsupported zone" };
  }
  if (
    !Number.isSafeInteger(durationMinutes) ||
    durationMinutes < MIN_DURATION_MIN ||
    durationMinutes > MAX_DURATION_MIN ||
    durationMinutes % DURATION_STEP_MIN !== 0
  ) {
    return { ok: false, code: "bad_duration", error: "Invalid booking duration" };
  }

  const tariff = ZONE_TARIFFS[canonicalZone];
  const isWeekend = startTs !== null && startTs !== undefined && isWeekendTariffEpoch(startTs);
  const hourlyRatePln = isWeekend ? tariff.weekendPln : tariff.weekdayPln;
  const totalPricePln = Math.round(((hourlyRatePln * durationMinutes) / 60) * 100) / 100;

  return {
    ok: true,
    zone: canonicalZone,
    durationMinutes,
    hourlyRatePln,
    totalPricePln,
    currency: "PLN",
    tariffPeriod: isWeekend ? "weekend" : "weekday",
  };
}

function isValidContact(contact) {
  if (typeof contact !== "string") return false;
  const trimmed = contact.trim();
  if (trimmed.length < 3 || trimmed.length > 100 || CONTROL_CHARS_RE.test(trimmed)) {
    return false;
  }
  if (EMAIL_RE.test(trimmed) || TELEGRAM_RE.test(trimmed)) {
    return true;
  }
  if (PHONE_RE.test(trimmed)) {
    const digits = trimmed.replace(/\D/g, "");
    return digits.length >= 7 && digits.length <= 15;
  }
  return false;
}

export function validateBookingPayload(raw, nowEpochSec = Math.floor(Date.now() / 1000)) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, code: "bad_payload", error: "Invalid booking payload" };
  }

  if (typeof raw.pcId !== "string" || !PC_ID_RE.test(raw.pcId)) {
    return { ok: false, code: "bad_pc_id", error: "Invalid PC identifier" };
  }

  const zone = normalizeZone(raw.zone);
  if (!zone) {
    return { ok: false, code: "bad_zone", error: "Invalid zone" };
  }

  if (
    !Number.isSafeInteger(raw.startTs) ||
    raw.startTs < nowEpochSec - CLOCK_SKEW_TOLERANCE_SEC ||
    raw.startTs > nowEpochSec + MAX_BOOKING_HORIZON_SEC
  ) {
    return { ok: false, code: "bad_start_ts", error: "Invalid booking start time" };
  }

  const priceCheck = calculateBookingPrice(zone, raw.durationMinutes, raw.startTs);
  if (!priceCheck.ok) {
    return priceCheck;
  }

  if (typeof raw.customerName !== "string") {
    return { ok: false, code: "bad_customer_name", error: "Invalid customer name" };
  }
  const customerName = raw.customerName.trim();
  if (customerName.length < 2 || customerName.length > 64 || CONTROL_CHARS_RE.test(raw.customerName)) {
    return { ok: false, code: "bad_customer_name", error: "Invalid customer name" };
  }

  if (typeof raw.contact !== "string" || !isValidContact(raw.contact)) {
    return { ok: false, code: "bad_contact", error: "Invalid contact format" };
  }
  const contact = raw.contact.trim();

  if (raw.gdprConsent !== true) {
    return { ok: false, code: "gdpr_required", error: "GDPR consent is required" };
  }

  return {
    ok: true,
    data: {
      pcId: raw.pcId,
      zone,
      startTs: raw.startTs,
      endTs: raw.startTs + raw.durationMinutes * 60,
      durationMinutes: raw.durationMinutes,
      customerName,
      contact,
      gdprConsent: true,
    },
  };
}

export function extractClientIp(request) {
  const cfIp = request.headers.get("CF-Connecting-IP");
  if (cfIp && cfIp.trim()) return cfIp.trim();
  const xff = request.headers.get("X-Forwarded-For");
  if (xff) {
    const first = xff.split(",")[0]?.trim();
    if (first) return first;
  }
  return "unknown";
}

export async function hashClientIp(clientIp, env) {
  const salt = typeof env?.IP_HASH_SALT === "string" && env.IP_HASH_SALT ? env.IP_HASH_SALT : "vade-booking-ip-v1";
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${salt}:${clientIp || "unknown"}`));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 32);
}

// Fail-closed перевірка Cloudflare Turnstile: будь-яка помилка, відсутність секрету або токена => { ok: false }.
export async function verifyTurnstile(token, clientIp, env, fetchImpl = globalThis.fetch) {
  const secret = env?.TURNSTILE_SECRET_KEY;
  if (typeof secret !== "string" || !secret.trim()) {
    return { ok: false, status: 503, code: "turnstile_unconfigured", error: "Verification service unavailable" };
  }

  if (typeof token !== "string" || !token.trim() || token.length > 4096 || CONTROL_CHARS_RE.test(token)) {
    return { ok: false, status: 400, code: "turnstile_missing", error: "Verification token is required" };
  }

  if (typeof fetchImpl !== "function") {
    return { ok: false, status: 503, code: "turnstile_unavailable", error: "Verification service unavailable" };
  }

  const form = new URLSearchParams();
  form.set("secret", secret.trim());
  form.set("response", token.trim());
  if (clientIp && clientIp !== "unknown") {
    form.set("remoteip", clientIp);
  }

  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), TURNSTILE_TIMEOUT_MS) : null;

  try {
    const response = await fetchImpl(TURNSTILE_VERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
      signal: controller ? controller.signal : undefined,
    });
    if (!response?.ok) {
      return { ok: false, status: 403, code: "turnstile_failed", error: "Bot verification failed" };
    }
    const result = await response.json();
    if (!result || result.success !== true) {
      return { ok: false, status: 403, code: "turnstile_failed", error: "Bot verification failed" };
    }
    return { ok: true };
  } catch {
    return { ok: false, status: 403, code: "turnstile_failed", error: "Bot verification failed" };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// Нейтралізація CSV/XLSX formula injection (=, +, -, @, \t, \r, \n, включно з провідними пробілами)
export function escapeSpreadsheetCell(value) {
  if (value === null || value === undefined) return "";
  const str = String(value);
  if (FORMULA_TRIGGER_RE.test(str)) {
    return `'${str}`;
  }
  return str;
}

function csvQuote(cellValue) {
  const safe = escapeSpreadsheetCell(cellValue);
  if (/[",\r\n']/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

const CSV_COLUMNS = [
  "id",
  "pc_id",
  "zone",
  "start_ts",
  "end_ts",
  "duration_min",
  "price_pln",
  "status",
  "customer_name",
  "contact",
  "gdpr_consent",
  "created_at",
];

// Формує RFC 4180 CSV із захистом кожної комірки від formula injection
export function bookingsToCsv(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const lines = [CSV_COLUMNS.map(csvQuote).join(",")];
  for (const row of list) {
    const record = row && typeof row === "object" ? row : {};
    const values = [
      record.id ?? "",
      record.pc_id ?? record.pcId ?? "",
      record.zone ?? "",
      record.start_ts ?? record.startTs ?? "",
      record.end_ts ?? record.endTs ?? "",
      record.duration_min ?? record.durationMinutes ?? "",
      record.price_pln ?? record.totalPricePln ?? "",
      record.status ?? "",
      record.customer_name ?? record.customerName ?? "",
      record.contact ?? "",
      record.gdpr_consent ?? record.gdprConsent ?? "",
      record.created_at ?? record.createdAt ?? "",
    ];
    lines.push(values.map(csvQuote).join(","));
  }
  return `${lines.join("\r\n")}\r\n`;
}

function toUint8Array(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  return null;
}

function decodeLatin1(bytes) {
  let out = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    out += String.fromCharCode(...slice);
  }
  return out;
}

// Перевірка буфера .xlsx: розмір, ZIP magic bytes (50 4B 03 04), відхилення OLE2 (.xls) / HTML / EXE
// та заборона макросів (.xlsm / vbaProject.bin) із перевіркою OpenXML-маркерів у сирому буфері.
export function validateXlsxBuffer(input, options = {}) {
  const bytes = toUint8Array(input);
  if (!bytes) {
    return { ok: false, code: "invalid_type", error: "Expected binary buffer" };
  }

  const maxBytes =
    Number.isSafeInteger(options.maxBytes) && options.maxBytes > MIN_XLSX_BYTES
      ? options.maxBytes
      : DEFAULT_MAX_XLSX_BYTES;

  if (bytes.byteLength < MIN_XLSX_BYTES) {
    return { ok: false, code: "file_too_small", error: "File is too small to be a valid .xlsx archive" };
  }
  if (bytes.byteLength > maxBytes) {
    return { ok: false, code: "file_too_large", error: "File exceeds maximum allowed size" };
  }

  // Відхиляємо OLE2 Compound Binary (.xls / legacy макроси): D0 CF 11 E0
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) {
    return { ok: false, code: "ole2_rejected", error: "Legacy OLE2 (.xls) format is not allowed" };
  }

  // Відхиляємо PE/EXE (MZ) та ELF
  if ((bytes[0] === 0x4d && bytes[1] === 0x5a) || (bytes[0] === 0x7f && bytes[1] === 0x45 && bytes[2] === 0x4c && bytes[3] === 0x46)) {
    return { ok: false, code: "executable_rejected", error: "Executable payloads are not allowed" };
  }

  // Вимагаємо ZIP Local File Header: PK\x03\x04 (50 4B 03 04)
  if (!(bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04)) {
    return { ok: false, code: "invalid_magic", error: "Invalid .xlsx ZIP signature" };
  }

  const raw = decodeLatin1(bytes);
  const lower = raw.toLowerCase();

  // Відхиляємо макросні файли (.xlsm) та VBA-проєкти
  if (lower.includes("vbaproject.bin") || lower.includes("sheet.macroenabled")) {
    return { ok: false, code: "macros_rejected", error: "Macro-enabled workbooks (.xlsm) are not allowed" };
  }

  if (!raw.includes("[Content_Types].xml") || !raw.includes("xl/workbook.xml")) {
    return { ok: false, code: "missing_xlsx_entries", error: "Missing required OpenXML workbook entries" };
  }

  return { ok: true, sizeBytes: bytes.byteLength };
}
