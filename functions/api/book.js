// POST /api/book — створення онлайн-бронювання ПК у Zero-Trust режимі.
// Захищено feature-прапором BOOKING_ENABLED === "true", Cloudflare Turnstile (fail-closed),
// серверним розрахунком вартості та атомарною перевіркою перетину слотів у Cloudflare D1.

import {
  json,
  errorJson,
  dbUnavailable,
  readJsonWithLimit,
  nowSec,
} from "../_lib/pcs.js";
import {
  ensureBookingSchema,
  calculateBookingPrice,
  validateBookingPayload,
  extractClientIp,
  hashClientIp,
  verifyTurnstile,
} from "../_lib/booking.js";

const MAX_BODY_BYTES = 16 * 1024;

function generateBookingId() {
  if (typeof crypto?.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const rnd = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
  return `bk_${rnd}`;
}

export async function onRequestPost(ctx) {
  const { request, env } = ctx;

  // За замовчуванням онлайн-бронювання вимкнене до завершення запуску
  if (env?.BOOKING_ENABLED !== "true") {
    return errorJson("booking_disabled", "Online booking is currently disabled", 503);
  }

  if (!env?.DB) {
    return dbUnavailable();
  }

  const parsed = await readJsonWithLimit(request, MAX_BODY_BYTES);
  if (!parsed.ok) return parsed.response;

  const body = parsed.data;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return errorJson("bad_payload", "Invalid booking payload", 400);
  }

  // Перевірка антибот-токена Turnstile (fail-closed) до будь-якої роботи з D1
  const clientIp = extractClientIp(request);
  const turnstileToken = body.turnstileToken ?? body["cf-turnstile-response"];
  const turnstile = await verifyTurnstile(
    turnstileToken,
    clientIp,
    env,
    typeof env?.TURNSTILE_FETCH === "function" ? env.TURNSTILE_FETCH : globalThis.fetch
  );
  if (!turnstile.ok) {
    return errorJson(turnstile.code, turnstile.error, turnstile.status || 403);
  }

  const now = nowSec();
  const validation = validateBookingPayload(body, now);
  if (!validation.ok) {
    return errorJson(validation.code, validation.error, 400);
  }

  const bookingInput = validation.data;

  // Серверний розрахунок вартості — будь-які ціни від клієнта повністю ігноруються
  const pricing = calculateBookingPrice(bookingInput.zone, bookingInput.durationMinutes, bookingInput.startTs);
  if (!pricing.ok) {
    return errorJson(pricing.code, pricing.error, 400);
  }

  const bookingId = generateBookingId();
  const ipHash = await hashClientIp(clientIp, env);

  try {
    const db = env.DB;
    await ensureBookingSchema(db);

    // Атомарна перевірка перетину [start_ts, end_ts) для активних статусів ('confirmed', 'pending')
    const insertResult = await db
      .prepare(
        `INSERT INTO bookings (
          id, pc_id, zone, start_ts, end_ts, duration_min, price_pln,
          status, customer_name, contact, gdpr_consent, gdpr_consent_ts,
          client_ip_hash, created_at, updated_at
        )
        SELECT
          ?1, ?2, ?3, ?4, ?5, ?6, ?7,
          'confirmed', ?8, ?9, 1, ?10,
          ?11, ?12, ?13
        WHERE NOT EXISTS (
          SELECT 1 FROM bookings
          WHERE pc_id = ?2
            AND status IN ('confirmed', 'pending')
            AND start_ts < ?5
            AND end_ts > ?4
        )`
      )
      .bind(
        bookingId,
        bookingInput.pcId,
        pricing.zone,
        bookingInput.startTs,
        bookingInput.endTs,
        bookingInput.durationMinutes,
        pricing.totalPricePln,
        bookingInput.customerName,
        bookingInput.contact,
        now,
        ipHash,
        now,
        now
      )
      .run();

    const changes = insertResult?.meta?.changes ?? 0;
    if (changes < 1) {
      return errorJson("slot_conflict", "Selected PC is already booked for this time slot", 409);
    }

    await db
      .prepare(
        `INSERT INTO booking_audit (booking_id, action, actor, meta_json, created_at)
         VALUES (?1, 'created', 'public', ?2, ?3)`
      )
      .bind(
        bookingId,
        JSON.stringify({
          pcId: bookingInput.pcId,
          zone: pricing.zone,
          startTs: bookingInput.startTs,
          endTs: bookingInput.endTs,
          durationMinutes: bookingInput.durationMinutes,
          totalPricePln: pricing.totalPricePln,
        }),
        now
      )
      .run();
  } catch {
    // Без витоку внутрішніх деталей D1
    return dbUnavailable();
  }

  return json(
    {
      ok: true,
      booking: {
        id: bookingId,
        pcId: bookingInput.pcId,
        zone: pricing.zone,
        startTs: bookingInput.startTs,
        endTs: bookingInput.endTs,
        durationMinutes: bookingInput.durationMinutes,
        hourlyRatePln: pricing.hourlyRatePln,
        totalPricePln: pricing.totalPricePln,
        currency: pricing.currency,
        tariffPeriod: pricing.tariffPeriod,
        status: "confirmed",
        createdAt: now,
      },
    },
    201,
    { "Cache-Control": "no-store" }
  );
}

export function onRequest() {
  return errorJson("method_not_allowed", "Method not allowed", 405, {
    Allow: "POST",
    "Cache-Control": "no-store",
  });
}
