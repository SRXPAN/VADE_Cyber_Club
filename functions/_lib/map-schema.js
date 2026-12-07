// AUTO-GENERATED from SRXPAN/Vade_launcher (packages/protocol). DO NOT EDIT MANUALLY.
// Regenerate via: npm run schemas:generate -- <path-to-site-repo>

// packages/protocol/src/media.ts
var MEDIA_MAX_IMAGE_BYTES = 2 * 1024 * 1024;
var MEDIA_MAX_VIDEO_BYTES = 30 * 1024 * 1024;

// packages/protocol/src/tv.ts
var TV_PUBLIC_MAX_BODY_BYTES = 4 * 1024 * 1024;
var INVISIBLE_FORMAT_RE = /[\u0000-\u001f\u007f\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;
var INVISIBLE_OR_SPACE_RE = /[\s\u0000-\u0020\u007f\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;
var WIFI_LABEL_RE = /wi-?fi|wlan|has[lł]o|пароль|password/i;
function isWifiQrText(v) {
  return typeof v === "string" && /WIFI:/i.test(v.replace(INVISIBLE_OR_SPACE_RE, ""));
}
function looksLikeWifiLabel(...texts) {
  return texts.some((t) => typeof t === "string" && WIFI_LABEL_RE.test(t.replace(INVISIBLE_FORMAT_RE, "")));
}
var EDGE_INVISIBLE_OR_SPACE_RE = new RegExp(`^(?:${INVISIBLE_OR_SPACE_RE.source})+|(?:${INVISIBLE_OR_SPACE_RE.source})+$`, "g");

// packages/protocol/src/mapLayout.ts
var LANDMARK_KINDS = [
  "entrance",
  "exit",
  "reception",
  "wc",
  "stairs",
  "bar",
  "fridge",
  "sofa",
  "pouf",
  "console",
  "playstation",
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
  maxCols: 80,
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
var PUBLIC_MAP_LIMITS = {
  minCols: 6,
  maxCols: 64,
  minRows: 4,
  maxRows: 64,
  maxPcs: 500,
  maxPcId: 99999,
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
var PUBLIC_TEXT_STRIP_RE = /[\u0000-\u001f\u007f\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;
var PUBLIC_TEXT_MAX = 40;
function cleanPublicMapText(v) {
  return typeof v === "string" ? v.replace(PUBLIC_TEXT_STRIP_RE, "").trim().slice(0, PUBLIC_TEXT_MAX) : "";
}
var looksLikeWifi = (v) => looksLikeWifiLabel(v) || isWifiQrText(v);
var PUBLIC_LANDMARK_KINDS = new Set(LANDMARK_KINDS.filter((k) => k !== "server"));
var ROTATIONS = /* @__PURE__ */ new Set([0, 90, 180, 270]);
function sanitizePublicMapLayout(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const src = input;
  if (src.version !== void 0 && src.version !== 1) return null;
  const L = PUBLIC_MAP_LIMITS;
  const arr = (v) => Array.isArray(v) ? v.filter((x) => !!x && typeof x === "object" && !Array.isArray(x)) : [];
  const cols = Math.round(clamp(num(src.cols) ?? 24, L.minCols, L.maxCols));
  const rows = Math.round(clamp(num(src.rows) ?? 14, L.minRows, L.maxRows));
  const pcs = [];
  const pcIds = /* @__PURE__ */ new Set();
  const cells = /* @__PURE__ */ new Set();
  for (const p of arr(src.pcs)) {
    const id = num(p.id);
    const x = num(p.x);
    const y = num(p.y);
    if (id === null || x === null || y === null || !Number.isInteger(id) || id < 1 || id > L.maxPcId || pcIds.has(id)) continue;
    const cx = Math.round(clamp(x, 0, cols - 1));
    const cy = Math.round(clamp(y, 0, rows - 1));
    const cellKey = `${cx},${cy}`;
    if (cells.has(cellKey)) continue;
    pcIds.add(id);
    cells.add(cellKey);
    pcs.push({ id, x: cx, y: cy });
    if (pcs.length >= L.maxPcs) break;
  }
  const walls = [];
  const wallKeys = /* @__PURE__ */ new Set();
  for (const s of arr(src.walls)) {
    const c = [num(s.x1), num(s.y1), num(s.x2), num(s.y2)];
    if (c.some((v) => v === null)) continue;
    let [x1, y1, x2, y2] = c.map((v, i) => Math.round(clamp(v, 0, i % 2 ? rows : cols)));
    if (x1 !== x2 && y1 !== y2) continue;
    if (x1 === x2 && y1 === y2) continue;
    if (x1 > x2 || y1 > y2) [x1, y1, x2, y2] = [x2, y2, x1, y1];
    const key = `${x1},${y1},${x2},${y2}`;
    if (wallKeys.has(key)) continue;
    wallKeys.add(key);
    walls.push({ x1, y1, x2, y2 });
    if (walls.length >= L.maxWalls) break;
  }
  const landmarks = [];
  for (const m of arr(src.landmarks)) {
    const kind = typeof m.kind === "string" ? m.kind : "";
    const x = num(m.x);
    const y = num(m.y);
    if (!PUBLIC_LANDMARK_KINDS.has(kind) || x === null || y === null) continue;
    const rot = ROTATIONS.has(m.rot) ? m.rot : 0;
    landmarks.push({ kind, x: half(clamp(x, 0.5, cols - 0.5)), y: half(clamp(y, 0.5, rows - 0.5)), rot });
    if (landmarks.length >= L.maxLandmarks) break;
  }
  const labels = [];
  for (const t of arr(src.labels)) {
    if (looksLikeWifi(t.text) || looksLikeWifi(t.zone)) continue;
    const text = cleanPublicMapText(t.text);
    const x = num(t.x);
    const y = num(t.y);
    if (!text || x === null || y === null) continue;
    const label = { text, x: half(clamp(x, 0, cols)), y: half(clamp(y, 0, rows)) };
    const zone = cleanPublicMapText(t.zone);
    if (zone) label.zone = zone;
    labels.push(label);
    if (labels.length >= L.maxLabels) break;
  }
  const zones = [];
  for (const z of arr(src.zones)) {
    const x = num(z.x);
    const y = num(z.y);
    const w = num(z.w);
    const h = num(z.h);
    if (x === null || y === null || w === null || h === null) continue;
    const zx = Math.round(clamp(x, 0, cols - 1));
    const zy = Math.round(clamp(y, 0, rows - 1));
    const zw = Math.round(clamp(w, 1, cols - zx));
    const zh = Math.round(clamp(h, 1, rows - zy));
    const name = looksLikeWifi(z.name) ? "" : cleanPublicMapText(z.name);
    const color = typeof z.color === "string" && HEX_COLOR.test(z.color.trim()) ? z.color.trim().toLowerCase() : ZONE_COLORS[0].value;
    zones.push({ name, x: zx, y: zy, w: zw, h: zh, color });
    if (zones.length >= L.maxZones) break;
  }
  return { version: 1, cols, rows, pcs, walls, landmarks, labels, zones };
}
export {
  LANDMARK_KINDS,
  MAP_LIMITS,
  MAX_MAP_LAYOUT_BYTES,
  PUBLIC_MAP_LIMITS,
  cleanPublicMapText,
  sanitizePublicMapLayout
};
