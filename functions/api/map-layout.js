// GET  /api/map-layout — публічна схема залу клубу (MapLayout v1: лише геометрія та номери столів).
// POST /api/map-layout — оновлення з адмін-панелі Vade Launcher (Authorization: Bearer <ADMIN_TOKEN або VADE_TOKEN>).

import {
  json,
  errorJson,
  dbUnavailable,
  authErrorResponse,
  readJsonWithLimit,
  matchEdgeCache,
  putEdgeCache,
  invalidateEdgeCache,
  runBackground,
} from "../_lib/pcs.js";
import { verifyAdminAuth } from "../_lib/auth.js";
import { stripInvisible, looksLikeWifiOrPassword } from "../_lib/wifi.js";

export const MAX_BODY_BYTES = 256 * 1024;

export const MAP_LIMITS = {
  minCols: 6,
  maxCols: 64,
  minRows: 4,
  maxRows: 64,
  maxPcs: 500,
  maxPcId: 99999,
  maxWalls: 2000,
  maxLandmarks: 200,
  maxLabels: 200,
  maxZones: 50,
  maxLabelLength: 40,
  maxZoneNameLength: 40,
};

const LANDMARK_KINDS = new Set([
  "entrance",
  "exit",
  "reception",
  "wc",
  "bar",
  "sofa",
  "console",
  "extinguisher",
]);
// 'server' (серверна/стійка) навмисно не публікується: розташування інфраструктури не для публічного сайту.
const ROTATIONS = new Set([0, 90, 180, 270]);
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

const mapSchemaReadyDbs = new WeakSet();
async function ensureMapSchema(db) {
  if (mapSchemaReadyDbs.has(db)) return;
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS map_layout (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      )`
    )
    .run();
  mapSchemaReadyDbs.add(db);
}

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const half = (v) => Math.round(v * 2) / 2;

// Публічний текст: без керівних, нульової ширини та bidi-символів, обрізаний, ≤ 40 символів.
function cleanText(v, max) {
  return typeof v === "string" ? stripInvisible(v).trim().slice(0, max) : "";
}

/**
 * Валідує та нормалізує MapLayout v1 на сервері (і під час POST, і повторно під час GET).
 * Публічний вихід містить лише геометрію та номери столів: без id у стінах/орієнтирах/підписах/зонах,
 * без IP/MAC/імен ПК, без орієнтира 'server' і без підписів, схожих на Wi-Fi/пароль.
 * Правила синхронні з packages/protocol у Vade Launcher (спільна фікстура PARITY_MAP у тестах).
 * Повертає null, якщо вхідні дані не є об'єктом або мають непідтримувану версію схеми.
 */
export function sanitizeMapLayout(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  if (input.version !== undefined && input.version !== 1) return null;

  const arr = (v) => (Array.isArray(v) ? v.filter((x) => !!x && typeof x === "object" && !Array.isArray(x)) : []);

  const cols = Math.round(clamp(num(input.cols) ?? 24, MAP_LIMITS.minCols, MAP_LIMITS.maxCols));
  const rows = Math.round(clamp(num(input.rows) ?? 14, MAP_LIMITS.minRows, MAP_LIMITS.maxRows));

  const pcs = [];
  const pcIds = new Set();
  const cells = new Set();
  for (const p of arr(input.pcs)) {
    const id = num(p.id);
    const x = num(p.x);
    const y = num(p.y);
    if (id === null || x === null || y === null || !Number.isInteger(id) || id < 1 || id > MAP_LIMITS.maxPcId || pcIds.has(id)) continue;
    const cx = Math.round(clamp(x, 0, cols - 1));
    const cy = Math.round(clamp(y, 0, rows - 1));
    const cellKey = `${cx},${cy}`;
    if (cells.has(cellKey)) continue;
    pcIds.add(id);
    cells.add(cellKey);
    pcs.push({ id, x: cx, y: cy });
    if (pcs.length >= MAP_LIMITS.maxPcs) break;
  }

  const walls = [];
  const wallKeys = new Set();
  for (const w of arr(input.walls)) {
    const c = [num(w.x1), num(w.y1), num(w.x2), num(w.y2)];
    if (c.some((v) => v === null)) continue;
    let [x1, y1, x2, y2] = c.map((v, i) => Math.round(clamp(v, 0, i % 2 ? rows : cols)));
    if (x1 !== x2 && y1 !== y2) continue;
    if (x1 === x2 && y1 === y2) continue;
    if (x1 > x2 || y1 > y2) [x1, y1, x2, y2] = [x2, y2, x1, y1];
    const key = `${x1},${y1},${x2},${y2}`;
    if (wallKeys.has(key)) continue;
    wallKeys.add(key);
    walls.push({ x1, y1, x2, y2 });
    if (walls.length >= MAP_LIMITS.maxWalls) break;
  }

  const landmarks = [];
  for (const m of arr(input.landmarks)) {
    const kind = typeof m.kind === "string" ? m.kind : "";
    const x = num(m.x);
    const y = num(m.y);
    if (!LANDMARK_KINDS.has(kind) || x === null || y === null) continue;
    const rot = ROTATIONS.has(m.rot) ? m.rot : 0;
    landmarks.push({
      kind,
      x: half(clamp(x, 0.5, cols - 0.5)),
      y: half(clamp(y, 0.5, rows - 0.5)),
      rot,
    });
    if (landmarks.length >= MAP_LIMITS.maxLandmarks) break;
  }

  const labels = [];
  for (const l of arr(input.labels)) {
    // Підпис, у тексті чи зоні якого схоже на Wi-Fi/пароль, відкидаємо повністю (перевірка на сирих рядках).
    if (looksLikeWifiOrPassword(l.text) || looksLikeWifiOrPassword(l.zone)) continue;
    const text = cleanText(l.text, MAP_LIMITS.maxLabelLength);
    const x = num(l.x);
    const y = num(l.y);
    if (!text || x === null || y === null) continue;
    const item = {
      text,
      x: half(clamp(x, 0, cols)),
      y: half(clamp(y, 0, rows)),
    };
    const zone = cleanText(l.zone, MAP_LIMITS.maxZoneNameLength);
    if (zone) item.zone = zone;
    labels.push(item);
    if (labels.length >= MAP_LIMITS.maxLabels) break;
  }

  const zones = [];
  for (const z of arr(input.zones)) {
    const x = num(z.x);
    const y = num(z.y);
    const w = num(z.w);
    const h = num(z.h);
    if (x === null || y === null || w === null || h === null) continue;
    const zx = Math.round(clamp(x, 0, cols - 1));
    const zy = Math.round(clamp(y, 0, rows - 1));
    const zw = Math.round(clamp(w, 1, cols - zx));
    const zh = Math.round(clamp(h, 1, rows - zy));
    // Назва, схожа на Wi-Fi/пароль, стає порожньою (рамка зони лишається); порожню назву сайт не підписує.
    const name = looksLikeWifiOrPassword(z.name) ? "" : cleanText(z.name, MAP_LIMITS.maxZoneNameLength);
    const color = typeof z.color === "string" && HEX_COLOR_RE.test(z.color.trim()) ? z.color.trim().toLowerCase() : "#4f8cff";
    zones.push({ name, x: zx, y: zy, w: zw, h: zh, color });
    if (zones.length >= MAP_LIMITS.maxZones) break;
  }

  return { version: 1, cols, rows, pcs, walls, landmarks, labels, zones };
}

export async function onRequestGet(ctx) {
  const { request, env } = ctx;
  if (!env.DB) return dbUnavailable();

  const cached = await matchEdgeCache(request, "/api/map-layout");
  if (cached) return cached;

  const db = env.DB;
  let row;
  try {
    await ensureMapSchema(db);
    row = await db.prepare("SELECT json, updated_at FROM map_layout WHERE id = 1").first();
  } catch {
    return dbUnavailable();
  }

  // Форма відповіді завжди однакова: { ok: true, updatedAt: <число, 0 якщо немає>, layout: <MapLayout> | null }.
  if (!row || !row.json) {
    const response = json({ ok: true, updatedAt: 0, layout: null }, 200, { "Cache-Control": "public, max-age=60" });
    runBackground(ctx, putEdgeCache(request, "/api/map-layout", response.clone()));
    return response;
  }

  try {
    const parsed = JSON.parse(row.json);
    const clean = sanitizeMapLayout(parsed);
    if (!clean) {
      return json({ ok: true, updatedAt: 0, layout: null }, 200, { "Cache-Control": "no-store" });
    }
    const updatedAt = Number(row.updated_at) || 0;
    const response = json({ ok: true, updatedAt, layout: clean }, 200, { "Cache-Control": "public, max-age=60" });
    runBackground(ctx, putEdgeCache(request, "/api/map-layout", response.clone()));
    return response;
  } catch {
    return json({ ok: true, updatedAt: 0, layout: null }, 200, { "Cache-Control": "no-store" });
  }
}

export async function onRequestPost(ctx) {
  const { request, env } = ctx;
  if (!env.DB) return dbUnavailable();

  const auth = await verifyAdminAuth(request, env);
  if (!auth.ok) return authErrorResponse(auth);

  const bodyResult = await readJsonWithLimit(request, MAX_BODY_BYTES);
  if (!bodyResult.ok) return bodyResult.response;

  const clean = sanitizeMapLayout(bodyResult.data);
  if (!clean) {
    return errorJson("bad_payload", "Invalid map layout", 400);
  }

  const serialized = JSON.stringify(clean);
  const totalBytes = new TextEncoder().encode(serialized).byteLength;
  if (totalBytes > MAX_BODY_BYTES) {
    return errorJson("payload_too_large", "Payload too large", 413);
  }

  const updatedAt = Date.now();
  const db = env.DB;
  try {
    await ensureMapSchema(db);
    await db
      .prepare(
        `INSERT OR REPLACE INTO map_layout (id, json, updated_at)
         VALUES (1, ?1, ?2)`
      )
      .bind(serialized, updatedAt)
      .run();
  } catch {
    return dbUnavailable();
  }

  // Прийнятий компроміс: GET в іншій точці присутності може ще до 60 с (max-age) віддавати попередню схему з edge-кешу.
  runBackground(ctx, invalidateEdgeCache(request, ["/api/map-layout"]));
  return json(
    {
      ok: true,
      updatedAt,
      cols: clean.cols,
      rows: clean.rows,
      pcs: clean.pcs.length,
      bytes: totalBytes,
    },
    200,
    { "Cache-Control": "no-store" }
  );
}

export function onRequest() {
  return errorJson("method_not_allowed", "Method not allowed", 405, { Allow: "GET, POST" });
}
