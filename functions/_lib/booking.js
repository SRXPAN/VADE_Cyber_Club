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

// Канонічна карта станцій за vade/club-map.js (ПК 18–19 — Streamer, решта 1..29 — Standard)
export const STREAMER_PC_NUMBERS = new Set([18, 19]);
export const MAX_CLUB_PC_NUMBER = 29;
const CANONICAL_PC_RE = /^(?:(?:vade\s*:|pc\s*[-_]?)\s*)?(\d{1,2})$/i;
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;
const PHONE_RE = /^\+?[0-9][0-9\s()-]{6,22}$/;
const EMAIL_RE = /^[^\s@<>()[\]\\,;:"']+@[^\s@<>()[\]\\,;:"']+\.[A-Za-z]{2,24}$/;
const TELEGRAM_RE = /^@[A-Za-z][A-Za-z0-9_]{3,31}$/;
const FORMULA_TRIGGER_RE = /^[ \u00A0\u2000-\u200B\t\r\n]*[=+\-@\t\r\n]/;

// Перетворює "pc-18", "PC-18", "pc18", "18", "vade:18" на єдиний канонічний ключ "pc-18" та серверно визначає зону
export function resolveCanonicalPc(rawPcId) {
  if (typeof rawPcId !== "string") return null;
  const trimmed = rawPcId.trim();
  if (!trimmed || trimmed.length > 32) return null;
  const m = trimmed.match(CANONICAL_PC_RE);
  if (!m) return null;
  const num = Number.parseInt(m[1], 10);
  if (!Number.isInteger(num) || num < 1 || num > MAX_CLUB_PC_NUMBER) return null;
  const zone = STREAMER_PC_NUMBERS.has(num) ? "streamer" : "standard";
  return { pcId: `pc-${num}`, pcNum: num, zone };
}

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

// Чистий серверний розрахунок вартості з урахуванням 30-хвилинних інтервалів уздовж [startTs, endTs):
// клієнтські ціни ніколи не використовуються, а перетин межі будній/вихідний рахується пропорційно.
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
  const slots = durationMinutes / DURATION_STEP_MIN;

  if (startTs === null || startTs === undefined || !Number.isSafeInteger(startTs)) {
    const hourlyRatePln = tariff.weekdayPln;
    const totalPricePln = Math.round(((hourlyRatePln * durationMinutes) / 60) * 100) / 100;
    return {
      ok: true,
      zone: canonicalZone,
      durationMinutes,
      hourlyRatePln,
      totalPricePln,
      currency: "PLN",
      tariffPeriod: "weekday",
    };
  }

  let weekendSlots = 0;
  let totalSum = 0;
  for (let i = 0; i < slots; i += 1) {
    const sliceTs = startTs + i * DURATION_STEP_MIN * 60;
    const isWknd = isWeekendTariffEpoch(sliceTs);
    if (isWknd) weekendSlots += 1;
    totalSum += (isWknd ? tariff.weekendPln : tariff.weekdayPln) / 2;
  }

  const totalPricePln = Math.round(totalSum * 100) / 100;
  const hourlyRatePln = Math.round((totalPricePln / (durationMinutes / 60)) * 100) / 100;
  const tariffPeriod =
    weekendSlots === 0 ? "weekday" : weekendSlots === slots ? "weekend" : "mixed";

  return {
    ok: true,
    zone: canonicalZone,
    durationMinutes,
    hourlyRatePln,
    totalPricePln,
    currency: "PLN",
    tariffPeriod,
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

  const station = resolveCanonicalPc(raw.pcId);
  if (!station) {
    return { ok: false, code: "bad_pc_id", error: "Unknown or invalid PC identifier" };
  }

  // Зона визначається виключно сервером за номером ПК; розбіжність із клієнтським zone відхиляється
  if (raw.zone !== undefined && raw.zone !== null && String(raw.zone).trim() !== "") {
    const requestedZone = normalizeZone(raw.zone);
    if (!requestedZone) {
      return { ok: false, code: "bad_zone", error: "Invalid zone" };
    }
    if (requestedZone !== station.zone) {
      return { ok: false, code: "zone_mismatch", error: "Zone does not match selected PC" };
    }
  }
  const zone = station.zone;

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
      pcId: station.pcId,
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

const ZIP_EOCD_SIG = 0x06054b50;
const ZIP_CD_SIG = 0x02014b50;
const ZIP_LFH_SIG = 0x04034b50;
const DEFAULT_MAX_XLSX_UNCOMPRESSED = 50 * 1024 * 1024;
const FORBIDDEN_XLSX_ENTRY_RE = /(?:^|\/)(?:vbaproject\.bin|macrosheets\/|dialogsheets\/|activex\/|[^/]+\.(?:bin|exe|dll|ps1|vbs|js|bat|cmd|scr|hta)$)/i;
const TRAVERSAL_ENTRY_RE = /(?:^|[\\/])\.\.(?:[\\/]|$)|^[\\/]|^[A-Za-z]:|\u0000/;

function readUint16LE(bytes, offset) {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function readUint32LE(bytes, offset) {
  return (
    (bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)) >>>
    0
  );
}

function findEocdOffset(bytes) {
  const minOffset = Math.max(0, bytes.byteLength - (22 + 0xffff));
  for (let i = bytes.byteLength - 22; i >= minOffset; i -= 1) {
    if (readUint32LE(bytes, i) === ZIP_EOCD_SIG) {
      const commentLen = readUint16LE(bytes, i + 20);
      if (i + 22 + commentLen === bytes.byteLength) return i;
    }
  }
  return -1;
}

async function readZipEntryText(bytes, entry, maxBytes) {
  const off = entry.localHeaderOffset;
  if (off + 30 > bytes.byteLength || readUint32LE(bytes, off) !== ZIP_LFH_SIG) {
    return { ok: false, code: "invalid_zip", error: "Invalid ZIP local file header" };
  }
  const lNameLen = readUint16LE(bytes, off + 26);
  const lExtraLen = readUint16LE(bytes, off + 28);
  const dataStart = off + 30 + lNameLen + lExtraLen;
  const dataEnd = dataStart + entry.compSize;
  if (dataEnd > bytes.byteLength) {
    return { ok: false, code: "invalid_zip", error: "Truncated ZIP entry data" };
  }
  const compressed = bytes.subarray(dataStart, dataEnd);
  if (entry.method === 0) {
    return { ok: true, text: new TextDecoder("utf-8", { fatal: false }).decode(compressed) };
  }
  if (entry.method === 8) {
    if (typeof DecompressionStream !== "function") {
      return { ok: false, code: "deflate_unsupported", error: "DEFLATE verification unavailable" };
    }
    try {
      const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
      const reader = stream.getReader();
      const chunks = [];
      let total = 0;
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) {
          total += value.byteLength;
          if (total > maxBytes) {
            await reader.cancel();
            return { ok: false, code: "zip_bomb_rejected", error: "Decompressed entry exceeds limit" };
          }
          chunks.push(value);
        }
      }
      const merged = new Uint8Array(total);
      let pos = 0;
      for (const c of chunks) {
        merged.set(c, pos);
        pos += c.byteLength;
      }
      return { ok: true, text: new TextDecoder("utf-8", { fatal: false }).decode(merged) };
    } catch {
      return { ok: false, code: "invalid_zip", error: "Corrupted DEFLATE entry" };
    }
  }
  return { ok: false, code: "unsupported_compression", error: "Unsupported ZIP compression method" };
}

// Перевірка буфера .xlsx: magic bytes, розбір ZIP Central Directory, захист від path traversal/ZIP-бомб
// та декомпресія [Content_Types].xml для виявлення стиснутих .xlsm / XLM-макросів / ActiveX.
export async function validateXlsxBuffer(input, options = {}) {
  const bytes = toUint8Array(input);
  if (!bytes) {
    return { ok: false, code: "invalid_type", error: "Expected binary buffer" };
  }

  const maxBytes =
    Number.isSafeInteger(options.maxBytes) && options.maxBytes > MIN_XLSX_BYTES
      ? options.maxBytes
      : DEFAULT_MAX_XLSX_BYTES;
  const maxUncompressed =
    Number.isSafeInteger(options.maxUncompressedBytes) && options.maxUncompressedBytes > 1024
      ? options.maxUncompressedBytes
      : DEFAULT_MAX_XLSX_UNCOMPRESSED;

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

  const eocdOffset = findEocdOffset(bytes);
  if (eocdOffset < 0) {
    return { ok: false, code: "invalid_zip", error: "Missing ZIP Central Directory" };
  }

  const totalEntries = readUint16LE(bytes, eocdOffset + 10);
  const cdSize = readUint32LE(bytes, eocdOffset + 12);
  const cdOffset = readUint32LE(bytes, eocdOffset + 16);
  if (totalEntries < 2 || cdOffset + cdSize > eocdOffset) {
    return { ok: false, code: "invalid_zip", error: "Invalid ZIP Central Directory bounds" };
  }

  const utf8 = new TextDecoder("utf-8", { fatal: false });
  const entries = new Map();
  let cursor = cdOffset;
  let totalUncompressed = 0;

  for (let i = 0; i < totalEntries; i += 1) {
    if (cursor + 46 > cdOffset + cdSize || readUint32LE(bytes, cursor) !== ZIP_CD_SIG) {
      return { ok: false, code: "invalid_zip", error: "Malformed ZIP Central Directory entry" };
    }
    const method = readUint16LE(bytes, cursor + 10);
    const compSize = readUint32LE(bytes, cursor + 20);
    const uncompSize = readUint32LE(bytes, cursor + 24);
    const nameLen = readUint16LE(bytes, cursor + 28);
    const extraLen = readUint16LE(bytes, cursor + 30);
    const commentLen = readUint16LE(bytes, cursor + 32);
    const localHeaderOffset = readUint32LE(bytes, cursor + 42);

    const nameEnd = cursor + 46 + nameLen;
    if (nameEnd + extraLen + commentLen > cdOffset + cdSize) {
      return { ok: false, code: "invalid_zip", error: "Truncated ZIP entry header" };
    }

    const name = utf8.decode(bytes.subarray(cursor + 46, nameEnd));
    if (!name || TRAVERSAL_ENTRY_RE.test(name)) {
      return { ok: false, code: "path_traversal", error: "Unsafe entry path in archive" };
    }

    const normalizedName = name.replace(/\\/g, "/");
    if (FORBIDDEN_XLSX_ENTRY_RE.test(normalizedName) || /^xl\/(?:macrosheets|activex)\//i.test(normalizedName)) {
      return { ok: false, code: "macros_rejected", error: "Macro-enabled or active entries are not allowed" };
    }

    totalUncompressed += uncompSize;
    if (
      totalUncompressed > maxUncompressed ||
      (compSize === 0 && uncompSize > 0) ||
      (uncompSize > 1024 * 1024 && compSize > 0 && uncompSize / compSize > 100)
    ) {
      return { ok: false, code: "zip_bomb_rejected", error: "Archive exceeds decompression safety limits" };
    }

    entries.set(normalizedName, { method, compSize, uncompSize, localHeaderOffset });
    cursor = nameEnd + extraLen + commentLen;
  }

  const contentTypesEntry = entries.get("[Content_Types].xml");
  const workbookEntry = entries.get("xl/workbook.xml");
  if (!contentTypesEntry || !workbookEntry) {
    return { ok: false, code: "missing_xlsx_entries", error: "Missing required OpenXML workbook entries" };
  }

  const ctResult = await readZipEntryText(bytes, contentTypesEntry, 2 * 1024 * 1024);
  if (!ctResult.ok) return ctResult;
  const ctLower = ctResult.text.toLowerCase();
  if (
    ctLower.includes("macroenabled") ||
    ctLower.includes("vbaproject") ||
    ctLower.includes("macrosheet")
  ) {
    return { ok: false, code: "macros_rejected", error: "Macro-enabled workbooks (.xlsm / XLM) are not allowed" };
  }

  return { ok: true, sizeBytes: bytes.byteLength, entriesCount: entries.size };
}
