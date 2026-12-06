// POST /api/club-status — стани всіх ПК від Vade Launcher (адмін-панель на головному ПК клубу).
// Авторизація: ТІЛЬКИ адмін (ADMIN_TOKEN або VADE_TOKEN).

import {
  ensureSchema,
  json,
  errorJson,
  dbUnavailable,
  authErrorResponse,
  readJsonWithLimit,
  nowSec,
  VADE_PREFIX,
  invalidateEdgeCache,
  runBackground,
} from "../_lib/pcs.js";
import { verifyAdminAuth } from "../_lib/auth.js";

// Стан Vade Launcher → стан на сайті
const STATE = {
  free: "free",
  occupied: "busy",
  reserved: "reserved",
  maintenance: "maintenance",
  offline: "offline",
};

// Зони Vade Launcher → назви зон у vade/config.js
const ZONE = { regular: "Standard", stream: "Streamer" };

const MAX_PCS = 100;
const MAX_BODY_BYTES = 65536;
const DEFAULT_HEARTBEAT = 600;

const clip = (value, max) => String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max);
const zoneName = (zone) => {
  const z = clip(zone, 40);
  return ZONE[z.toLowerCase()] || z;
};

// Через скільки секунд без звістки від Vade Launcher усі його ПК показуються як вимкнені:
// два пропущені heartbeat + 2 хвилини на повтори після помилки мережі.
function ttlFor(request) {
  const hb = Number(request.headers.get("X-Vade-Heartbeat"));
  const beat = Number.isFinite(hb) && hb >= 15 && hb <= 86400 ? hb : DEFAULT_HEARTBEAT;
  return Math.min(2 * 86400, Math.max(300, 2 * beat + 120));
}

export async function onRequestPost(ctx) {
  const { request, env } = ctx;
  if (!env.DB) return dbUnavailable();

  const auth = await verifyAdminAuth(request, env);
  if (!auth.ok) return authErrorResponse(auth);

  const parsed = await readJsonWithLimit(request, MAX_BODY_BYTES);
  if (!parsed.ok) return parsed.response;

  const body = parsed.data;
  const updatedMs = Date.parse(body?.updatedAt);
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    !Array.isArray(body.pcs) ||
    body.pcs.length > MAX_PCS ||
    Number.isNaN(updatedMs)
  ) {
    return errorJson("bad_payload", "Invalid payload", 400);
  }

  // Лише очікувані поля, навіть якщо прийде щось зайве; повтор номера — перший перемагає
  const pcs = new Map();
  for (const p of body.pcs) {
    const n = p?.id;
    if (!Number.isInteger(n) || n <= 0 || n > 99999 || pcs.has(n) || !Object.hasOwn(STATE, p?.status)) continue;
    const state = STATE[p.status];
    let reservedSince = null;
    if (state === "reserved" && typeof p.reservedFrom === "string") {
      const ms = Date.parse(p.reservedFrom);
      if (Number.isFinite(ms) && ms > 0) reservedSince = Math.floor(ms / 1000);
    }
    pcs.set(n, {
      id: `${VADE_PREFIX}${n}`,
      name: `PC ${n}`,
      zone: zoneName(p.zone),
      pos: n,
      state,
      since: reservedSince,
    });
  }

  const event = request.headers.get("X-Vade-Event") || "";
  if (event === "test") {
    return json({ ok: true, test: true, pcs: pcs.size }, 200, { "Cache-Control": "no-store" });
  }

  const db = env.DB;
  const now = nowSec();
  const ttl = ttlFor(request);
  let writes;
  try {
    await ensureSchema(db);
    const [source, existing] = await db.batch([
      db.prepare("SELECT seen, ttl FROM vade_source WHERE k = 'vade'"),
      db.prepare("SELECT id, name, zone, pos, state, since FROM pcs WHERE substr(id, 1, 5) = ?1").bind(VADE_PREFIX),
    ]);
    const src = source.results?.[0];
    const wasStale = !src || now - src.seen > src.ttl;

    const old = new Map((existing.results || []).map((row) => [row.id, row]));
    writes = [];
    for (const pc of pcs.values()) {
      const prev = old.get(pc.id);
      old.delete(pc.id);
      const sameState = !!prev && !wasStale && prev.state === pc.state && (pc.since == null || prev.since === pc.since);
      if (sameState && prev.name === pc.name && prev.zone === pc.zone && prev.pos === pc.pos) continue;
      const nextSince = pc.since != null ? pc.since : sameState ? prev.since : now;
      writes.push(
        db
          .prepare(
            `INSERT INTO pcs (id, name, zone, pos, state, since, seen, detail)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'Vade Launcher')
             ON CONFLICT(id) DO UPDATE SET
               name = excluded.name, zone = excluded.zone, pos = excluded.pos, state = excluded.state,
               since = excluded.since, seen = excluded.seen, detail = excluded.detail`
          )
          .bind(pc.id, pc.name, pc.zone, pc.pos, pc.state, nextSince, now)
      );
    }
    for (const id of old.keys()) writes.push(db.prepare("DELETE FROM pcs WHERE id = ?1").bind(id));
    writes.push(
      db
        .prepare(
          `INSERT INTO vade_source (k, seen, ttl, updated) VALUES ('vade', ?1, ?2, ?3)
           ON CONFLICT(k) DO UPDATE SET seen = excluded.seen, ttl = excluded.ttl, updated = excluded.updated`
        )
        .bind(now, ttl, updatedMs)
    );
    await db.batch(writes);
  } catch {
    return dbUnavailable();
  }

  runBackground(ctx, invalidateEdgeCache(request, ["/api/status", "/api/club-status"]));
  return json({ ok: true, pcs: pcs.size, written: writes.length - 1 }, 200, { "Cache-Control": "no-store" });
}

export function onRequest() {
  return errorJson("method_not_allowed", "Method not allowed", 405, { Allow: "POST" });
}
