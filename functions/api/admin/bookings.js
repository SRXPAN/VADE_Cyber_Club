// GET / DELETE /api/admin/bookings — адміністративне керування та експорт бронювань.
// Авторизація: ТІЛЬКИ ADMIN_TOKEN, VADE_TOKEN або BOOKING_ADMIN_TOKEN (ніколи AGENT_TOKEN чи per-PC токен).

import {
  json,
  errorJson,
  dbUnavailable,
  authErrorResponse,
  readJsonWithLimit,
  nowSec,
} from "../../_lib/pcs.js";
import {
  bearer,
  sameSecret,
  checkAuthRateLimit,
  failAuth,
  verifyAdminAuth,
} from "../../_lib/auth.js";
import {
  BOOKING_STATUSES,
  ensureBookingSchema,
  bookingsToCsv,
  resolveCanonicalPc,
} from "../../_lib/booking.js";

const BOOKING_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
const DEFAULT_LIMIT = 200;
const MAX_LIMIT = 500;

async function verifyBookingAdminAuth(request, env) {
  const rl = checkAuthRateLimit(request);
  if (!rl.ok) return rl;

  const token = bearer(request);
  if (!token) return failAuth(request, 401, "unauthorized", "Unauthorized");

  if (env?.BOOKING_ADMIN_TOKEN && (await sameSecret(token, env.BOOKING_ADMIN_TOKEN))) {
    return { ok: true, mode: "booking_admin" };
  }

  return verifyAdminAuth(request, env);
}

function formatBookingRow(row) {
  return {
    id: row.id,
    pcId: row.pc_id,
    zone: row.zone,
    startTs: row.start_ts,
    endTs: row.end_ts,
    durationMinutes: row.duration_min,
    totalPricePln: row.price_pln,
    status: row.status,
    customerName: row.customer_name,
    contact: row.contact,
    gdprConsent: Boolean(row.gdpr_consent),
    gdprConsentTs: row.gdpr_consent_ts,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function onRequestGet(ctx) {
  const { request, env } = ctx;
  if (!env?.DB) return dbUnavailable();

  const auth = await verifyBookingAdminAuth(request, env);
  if (!auth.ok) return authErrorResponse(auth);

  const url = new URL(request.url);
  const format = (url.searchParams.get("format") || "json").trim().toLowerCase();
  if (format !== "json" && format !== "csv") {
    return errorJson("bad_format", "Unsupported export format", 400);
  }

  const statusParam = url.searchParams.get("status");
  let statusFilter = null;
  if (statusParam !== null && statusParam !== "") {
    const normalized = statusParam.trim().toLowerCase();
    if (!BOOKING_STATUSES.includes(normalized)) {
      return errorJson("bad_status", "Invalid status filter", 400);
    }
    statusFilter = normalized;
  }

  const pcIdParam = url.searchParams.get("pcId");
  let pcIdFilter = null;
  if (pcIdParam !== null && pcIdParam !== "") {
    const station = resolveCanonicalPc(pcIdParam);
    if (!station) {
      return errorJson("bad_pc_id", "Invalid pcId filter", 400);
    }
    pcIdFilter = station.pcId;
  }

  const limitParam = url.searchParams.get("limit");
  let limit = DEFAULT_LIMIT;
  if (limitParam !== null && limitParam !== "") {
    const parsedLimit = Number(limitParam);
    if (!Number.isSafeInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > MAX_LIMIT) {
      return errorJson("bad_limit", "Invalid limit parameter", 400);
    }
    limit = parsedLimit;
  }

  const whereClauses = [];
  const params = [];
  if (statusFilter) {
    params.push(statusFilter);
    whereClauses.push(`status = ?${params.length}`);
  }
  if (pcIdFilter) {
    params.push(pcIdFilter);
    whereClauses.push(`pc_id = ?${params.length}`);
  }
  params.push(limit);
  const limitPlaceholder = `?${params.length}`;

  const whereSql = whereClauses.length ? `WHERE ${whereClauses.join(" AND ")}` : "";
  const querySql = `SELECT id, pc_id, zone, start_ts, end_ts, duration_min, price_pln,
    status, customer_name, contact, gdpr_consent, gdpr_consent_ts, created_at, updated_at
    FROM bookings ${whereSql} ORDER BY start_ts DESC, created_at DESC LIMIT ${limitPlaceholder}`;

  let rows = [];
  try {
    const db = env.DB;
    await ensureBookingSchema(db);
    const result = await db.prepare(querySql).bind(...params).all();
    rows = result?.results || [];

    if (format === "csv") {
      const now = nowSec();
      await db
        .prepare(
          `INSERT INTO booking_audit (booking_id, action, actor, meta_json, created_at)
           VALUES ('*', 'export_csv', 'admin', ?1, ?2)`
        )
        .bind(
          JSON.stringify({
            count: rows.length,
            status: statusFilter,
            pcId: pcIdFilter,
          }),
          now
        )
        .run();
    }
  } catch {
    return dbUnavailable();
  }

  if (format === "csv") {
    const csv = bookingsToCsv(rows);
    return new Response(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="vade-bookings.csv"',
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store",
      },
    });
  }

  return json(
    {
      ok: true,
      bookings: rows.map(formatBookingRow),
    },
    200,
    { "Cache-Control": "no-store" }
  );
}

export async function onRequestDelete(ctx) {
  const { request, env } = ctx;
  if (!env?.DB) return dbUnavailable();

  const auth = await verifyBookingAdminAuth(request, env);
  if (!auth.ok) return authErrorResponse(auth);

  const url = new URL(request.url);
  let id = url.searchParams.get("id");

  if (!id) {
    const parsed = await readJsonWithLimit(request, 4096);
    if (!parsed.ok) return parsed.response;
    id = parsed.data && typeof parsed.data === "object" && !Array.isArray(parsed.data) ? parsed.data.id : "";
  }

  if (typeof id !== "string" || !BOOKING_ID_RE.test(id)) {
    return errorJson("bad_id", "Invalid booking id", 400);
  }

  try {
    const db = env.DB;
    await ensureBookingSchema(db);

    const existing = await db
      .prepare("SELECT id, status FROM bookings WHERE id = ?1")
      .bind(id)
      .first();

    if (!existing) {
      return errorJson("not_found", "Booking not found", 404);
    }

    const now = nowSec();
    if (existing.status !== "cancelled") {
      await db.batch([
        db
          .prepare("UPDATE bookings SET status = 'cancelled', updated_at = ?1 WHERE id = ?2")
          .bind(now, id),
        db
          .prepare(
            `INSERT INTO booking_audit (booking_id, action, actor, meta_json, created_at)
             VALUES (?1, 'cancelled', 'admin', ?2, ?3)`
          )
          .bind(id, JSON.stringify({ previousStatus: existing.status }), now),
      ]);
    }

    return json(
      {
        ok: true,
        id,
        status: "cancelled",
      },
      200,
      { "Cache-Control": "no-store" }
    );
  } catch {
    return dbUnavailable();
  }
}

export function onRequest() {
  return errorJson("method_not_allowed", "Method not allowed", 405, {
    Allow: "GET, DELETE",
    "Cache-Control": "no-store",
  });
}
