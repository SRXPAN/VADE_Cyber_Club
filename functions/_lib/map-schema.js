// AUTO-GENERATED from SRXPAN/Vade_launcher (packages/protocol). DO NOT EDIT MANUALLY.
// Regenerate via: npm run schemas:generate -- <path-to-site-repo>

// packages/protocol/src/mapLayout.ts
var LANDMARK_KINDS = [
  "entrance",
  "exit",
  "reception",
  "wc",
  "bar",
  "sofa",
  "console",
  "server",
  "extinguisher"
];
var ZONE_COLORS = [
  { label: "\u0421\u0438\u043D\u0456\u0439", value: "#4f8cff" },
  { label: "\u0424\u0456\u043E\u043B\u0435\u0442\u043E\u0432\u0438\u0439", value: "#9a8bff" },
  { label: "\u0417\u043E\u043B\u043E\u0442\u0438\u0439 (VIP)", value: "#eab308" },
  { label: "\u0421\u043C\u0430\u0440\u0430\u0433\u0434\u043E\u0432\u0438\u0439", value: "#10b981" },
  { label: "\u041F\u043E\u043C\u0430\u0440\u0430\u043D\u0447\u0435\u0432\u0438\u0439", value: "#f97316" },
  { label: "\u0427\u0435\u0440\u0432\u043E\u043D\u0438\u0439", value: "#ef4444" },
  { label: "\u0411\u0456\u0440\u044E\u0437\u043E\u0432\u0438\u0439", value: "#06b6d4" },
  { label: "\u0421\u0456\u0440\u0438\u0439", value: "#64748b" }
];
var MAX_MAP_LAYOUT_BYTES = 256 * 1024;
var MAP_LIMITS = {
  minCols: 6,
  maxCols: 64,
  minRows: 4,
  maxRows: 64,
  maxPcs: 500,
  maxWalls: 2e3,
  maxLandmarks: 200,
  maxLabels: 200,
  maxZones: 50,
  maxLabelLength: 40,
  maxZoneNameLength: 40
};
var num = (v) => typeof v === "number" && Number.isFinite(v) ? v : null;
var clamp = (v, min, max) => Math.min(max, Math.max(min, v));
var half = (v) => Math.round(v * 2) / 2;
var HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
function cleanId(v, used, prefix) {
  let id = typeof v === "string" ? v.trim().slice(0, 40) : "";
  if (!id || used.has(id)) {
    let n = used.size + 1;
    while (used.has(`${prefix}-${n}`)) n++;
    id = `${prefix}-${n}`;
  }
  used.add(id);
  return id;
}
function sanitizeMapLayout(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("\u041D\u0435\u043A\u043E\u0440\u0435\u043A\u0442\u043D\u0430 \u043A\u0430\u0440\u0442\u0430 \u043A\u043B\u0443\u0431\u0443");
  const src = input;
  const arr = (v) => Array.isArray(v) ? v.filter((x) => !!x && typeof x === "object") : [];
  const cols = Math.round(clamp(num(src.cols) ?? 24, MAP_LIMITS.minCols, MAP_LIMITS.maxCols));
  const rows = Math.round(clamp(num(src.rows) ?? 14, MAP_LIMITS.minRows, MAP_LIMITS.maxRows));
  const pcs = [];
  const ids = /* @__PURE__ */ new Set();
  const cells = /* @__PURE__ */ new Set();
  for (const p of arr(src.pcs)) {
    const id = num(p.id);
    const x = num(p.x);
    const y = num(p.y);
    if (id == null || x == null || y == null || !Number.isInteger(id) || id <= 0 || ids.has(id)) continue;
    const cx = Math.round(clamp(x, 0, cols - 1));
    const cy = Math.round(clamp(y, 0, rows - 1));
    if (cells.has(`${cx},${cy}`)) continue;
    ids.add(id);
    cells.add(`${cx},${cy}`);
    pcs.push({ id, x: cx, y: cy });
    if (pcs.length >= MAP_LIMITS.maxPcs) break;
  }
  const walls = [];
  const seen = /* @__PURE__ */ new Set();
  for (const s of arr(src.walls)) {
    const c = [s.x1, s.y1, s.x2, s.y2].map(num);
    if (c.some((v) => v == null)) continue;
    let [x1, y1, x2, y2] = c.map((v, i) => Math.round(clamp(v, 0, i % 2 ? rows : cols)));
    if (x1 !== x2 && y1 !== y2) continue;
    if (x1 === x2 && y1 === y2) continue;
    if (x1 > x2 || y1 > y2) [x1, y1, x2, y2] = [x2, y2, x1, y1];
    const key = `${x1},${y1},${x2},${y2}`;
    if (seen.has(key)) continue;
    seen.add(key);
    walls.push({ x1, y1, x2, y2 });
    if (walls.length >= MAP_LIMITS.maxWalls) break;
  }
  const landmarkIds = /* @__PURE__ */ new Set();
  const landmarks = [];
  for (const m of arr(src.landmarks)) {
    const kind = m.kind;
    const x = num(m.x);
    const y = num(m.y);
    if (!LANDMARK_KINDS.includes(kind) || x == null || y == null) continue;
    const rot = [0, 90, 180, 270].find((r) => r === m.rot) ?? 0;
    landmarks.push({ id: cleanId(m.id, landmarkIds, kind), kind, x: half(clamp(x, 0.5, cols - 0.5)), y: half(clamp(y, 0.5, rows - 0.5)), rot });
    if (landmarks.length >= MAP_LIMITS.maxLandmarks) break;
  }
  const labelIds = /* @__PURE__ */ new Set();
  const labels = [];
  for (const t of arr(src.labels)) {
    const text = typeof t.text === "string" ? t.text.trim().slice(0, MAP_LIMITS.maxLabelLength) : "";
    const x = num(t.x);
    const y = num(t.y);
    if (!text || x == null || y == null) continue;
    const label = { id: cleanId(t.id, labelIds, "label"), text, x: half(clamp(x, 0, cols)), y: half(clamp(y, 0, rows)) };
    if (typeof t.zone === "string" && t.zone.trim()) label.zone = t.zone.trim().slice(0, MAP_LIMITS.maxZoneNameLength);
    labels.push(label);
    if (labels.length >= MAP_LIMITS.maxLabels) break;
  }
  const zoneIds = /* @__PURE__ */ new Set();
  const zones = [];
  for (const z of arr(src.zones)) {
    const x = num(z.x);
    const y = num(z.y);
    const w = num(z.w);
    const h = num(z.h);
    if (x == null || y == null || w == null || h == null) continue;
    const zx = Math.round(clamp(x, 0, cols - 1));
    const zy = Math.round(clamp(y, 0, rows - 1));
    const zw = Math.round(clamp(w, 1, cols - zx));
    const zh = Math.round(clamp(h, 1, rows - zy));
    const name = typeof z.name === "string" && z.name.trim() ? z.name.trim().slice(0, MAP_LIMITS.maxZoneNameLength) : "\u0417\u043E\u043D\u0430";
    const color = typeof z.color === "string" && HEX_COLOR.test(z.color.trim()) ? z.color.trim().toLowerCase() : ZONE_COLORS[0].value;
    zones.push({ id: cleanId(z.id, zoneIds, "zone"), name, x: zx, y: zy, w: zw, h: zh, color });
    if (zones.length >= MAP_LIMITS.maxZones) break;
  }
  return { version: 1, cols, rows, pcs, walls, landmarks, labels, zones };
}
function toPublicMapLayout(input) {
  const { cols, rows, pcs, walls, landmarks, labels, zones } = sanitizeMapLayout(input);
  return { version: 1, cols, rows, pcs, walls, landmarks, labels, zones };
}
function sanitizePublicMapLayout(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const version = input.version;
  if (version !== void 0 && version !== 1) return null;
  return toPublicMapLayout(input);
}
export {
  LANDMARK_KINDS,
  MAP_LIMITS,
  MAX_MAP_LAYOUT_BYTES,
  sanitizePublicMapLayout
};
