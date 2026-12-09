/* VADE — спільний рендер інтерактивної 2D-карти залу (SVG на сітці).
   Використовується на головній сторінці (app.js) та на TV-екрані клубу (tv.js).
   Якщо з /api/map-layout завантажено актуальну схему MapLayout v1 із Vade Launcher,
   малює її динамічно; інакше використовує вбудовану запасну схему залу. */
(() => {
  "use strict";

  const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (ch) => ESC[ch]);
  const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

  const CELL = 60;
  const cx = (gx) => gx * CELL + 30;
  const cy = (gy) => gy * CELL + 46;

  /* Зони будь-якої форми (клітинки) і назва зони у вибраному місці.
     Той самий алгоритм, що в Vade Launcher (packages/protocol/src/mapLayout.ts: zoneOutlinePath, zoneTagPoint). */
  const zoneHasCells = (z) => Array.isArray(z.cells) && z.cells.length > 0;

  function zoneCells(z) {
    if (zoneHasCells(z)) return z.cells.map(([x, y]) => [x, y]);
    const out = [];
    for (let y = z.y; y < z.y + z.h; y++) for (let x = z.x; x < z.x + z.w; x++) out.push([x, y]);
    return out;
  }

  function zoneContainsCell(z, x, y) {
    if (x < z.x || x >= z.x + z.w || y < z.y || y >= z.y + z.h) return false;
    if (!zoneHasCells(z)) return true;
    return z.cells.some(([cx0, cy0]) => cx0 === x && cy0 === y);
  }

  function zoneTagPoint(z) {
    if (Number.isFinite(z.tagX) && Number.isFinite(z.tagY)) return { x: z.tagX, y: z.tagY };
    if (zoneHasCells(z)) {
      let best = z.cells[0];
      for (const c of z.cells) if (c[1] < best[1] || (c[1] === best[1] && c[0] < best[0])) best = c;
      return { x: best[0], y: best[1] };
    }
    return { x: z.x, y: z.y };
  }

  function zoneOutlinePath(z, cell, inset, radius) {
    const key = (x, y) => `${x},${y}`;
    const cells = zoneCells(z);
    const set = new Set(cells.map(([x, y]) => key(x, y)));
    const has = (x, y) => set.has(key(x, y));
    const outs = new Map();
    const add = (a, b) => {
      const k = key(a[0], a[1]);
      if (outs.has(k)) outs.get(k).push(b);
      else outs.set(k, [b]);
    };
    for (const [x, y] of cells) {
      if (!has(x, y - 1)) add([x, y], [x + 1, y]);
      if (!has(x + 1, y)) add([x + 1, y], [x + 1, y + 1]);
      if (!has(x, y + 1)) add([x + 1, y + 1], [x, y + 1]);
      if (!has(x - 1, y)) add([x, y + 1], [x, y]);
    }
    const dirOf = (a, b) => [Math.sign(b[0] - a[0]), Math.sign(b[1] - a[1])];
    const loops = [];
    for (;;) {
      let startKey = null;
      for (const [k, list] of outs) {
        if (list.length) {
          startKey = k;
          break;
        }
      }
      if (startKey === null) break;
      const start = startKey.split(",").map(Number);
      const loop = [start];
      let cur = start;
      let prev = null;
      for (let guard = 0; guard < 100000; guard++) {
        const list = outs.get(key(cur[0], cur[1]));
        if (!list || !list.length) break;
        let idx = 0;
        if (list.length > 1 && prev) {
          const right = [-prev[1], prev[0]];
          const found = list.findIndex((p) => {
            const d = dirOf(cur, p);
            return d[0] === right[0] && d[1] === right[1];
          });
          if (found >= 0) idx = found;
        }
        const next = list.splice(idx, 1)[0];
        prev = dirOf(cur, next);
        cur = next;
        if (cur[0] === start[0] && cur[1] === start[1]) break;
        loop.push(cur);
      }
      const simple = loop.filter((v, i) => {
        const p = loop[(i - 1 + loop.length) % loop.length];
        const q = loop[(i + 1) % loop.length];
        const a = dirOf(p, v);
        const b = dirOf(v, q);
        return a[0] !== b[0] || a[1] !== b[1];
      });
      if (simple.length >= 4) loops.push(simple);
    }
    const r2 = (v) => Math.round(v * 100) / 100;
    let d = "";
    for (const loop of loops) {
      const n = loop.length;
      const pts = loop.map((v, i) => {
        const din = dirOf(loop[(i - 1 + n) % n], v);
        const dout = dirOf(v, loop[(i + 1) % n]);
        return [v[0] * cell + inset * (-din[1] - dout[1]), v[1] * cell + inset * (din[0] + dout[0])];
      });
      pts.forEach((v, i) => {
        const p = pts[(i - 1 + n) % n];
        const q = pts[(i + 1) % n];
        const lin = Math.hypot(v[0] - p[0], v[1] - p[1]);
        const lout = Math.hypot(q[0] - v[0], q[1] - v[1]);
        const r = Math.max(0, Math.min(radius, lin / 2, lout / 2));
        const a = [v[0] - ((v[0] - p[0]) / (lin || 1)) * r, v[1] - ((v[1] - p[1]) / (lin || 1)) * r];
        const b = [v[0] + ((q[0] - v[0]) / (lout || 1)) * r, v[1] + ((q[1] - v[1]) / (lout || 1)) * r];
        d += `${i === 0 ? "M" : "L"}${r2(a[0])} ${r2(a[1])}Q${r2(v[0])} ${r2(v[1])} ${r2(b[0])} ${r2(b[1])}`;
      });
      d += "Z";
    }
    return d;
  }
  const VIEW_BOX = "22 0 904 636";
  const FLOOR_PATH = "M 300 8 H 614 V 182 H 914 V 510 H 614 V 626 H 34 V 200 H 300 Z";

  const SLOTS = [
    // Верхній центр — вертикальний ряд Regular (x = 9, y = 0..4)
    { num: 1, gx: 9, gy: 0, zone: "Standard" },
    { num: 2, gx: 9, gy: 1, zone: "Standard" },
    { num: 3, gx: 9, gy: 2, zone: "Standard" },
    { num: 4, gx: 9, gy: 3, zone: "Standard" },
    { num: 5, gx: 9, gy: 4, zone: "Standard" },
    // Стрім-кімнати Stream на тій самій вертикалі x = 9: 18 (y = 6), 19 (y = 9)
    { num: 18, gx: 9, gy: 6, zone: "Streamer", stream: true },
    { num: 19, gx: 9, gy: 9, zone: "Streamer", stream: true },
    // Лівий нижній зал — верхній ряд 6–9 (y = 7, x = 1..4)
    { num: 6, gx: 1, gy: 7, zone: "Standard" },
    { num: 7, gx: 2, gy: 7, zone: "Standard" },
    { num: 8, gx: 3, gy: 7, zone: "Standard" },
    { num: 9, gx: 4, gy: 7, zone: "Standard" },
    // Центр — слоти 10, 11 прямо під WC (y = 7, x = 6..7)
    { num: 10, gx: 6, gy: 7, zone: "Standard" },
    { num: 11, gx: 7, gy: 7, zone: "Standard" },
    // Лівий нижній зал — нижній ряд 12–17 (y = 9, x = 1..6)
    { num: 12, gx: 1, gy: 9, zone: "Standard" },
    { num: 13, gx: 2, gy: 9, zone: "Standard" },
    { num: 14, gx: 3, gy: 9, zone: "Standard" },
    { num: 15, gx: 4, gy: 9, zone: "Standard" },
    { num: 16, gx: 5, gy: 9, zone: "Standard" },
    { num: 17, gx: 6, gy: 9, zone: "Standard" },
    // Середня права кімната Regular: слоти 21 (11,3), 22 (12,3), 20 (11,4); активні 24 (11,6), 23 (12,6)
    { num: 21, gx: 11, gy: 3, zone: "Standard" },
    { num: 22, gx: 12, gy: 3, zone: "Standard" },
    { num: 20, gx: 11, gy: 4, zone: "Standard" },
    { num: 24, gx: 11, gy: 6, zone: "Standard" },
    { num: 23, gx: 12, gy: 6, zone: "Standard" },
    // Крайній правий вертикальний ряд Regular (x = 14, y = 3..7)
    { num: 25, gx: 14, gy: 3, zone: "Standard" },
    { num: 26, gx: 14, gy: 4, zone: "Standard" },
    { num: 27, gx: 14, gy: 5, zone: "Standard" },
    { num: 28, gx: 14, gy: 6, zone: "Standard" },
    { num: 29, gx: 14, gy: 7, zone: "Standard" },
  ];

  // Акуратні тонкі рамки зон навколо кожної групи столів (у координатах сітки)
  const ZONES = [
    { x0: 9, y0: 0, x1: 9, y1: 4, kind: "regular" },
    { x0: 1, y0: 7, x1: 4, y1: 7, kind: "regular" },
    { x0: 6, y0: 7, x1: 7, y1: 7, kind: "regular" },
    { x0: 1, y0: 9, x1: 6, y1: 9, kind: "regular" },
    { x0: 9, y0: 6, x1: 9, y1: 6, kind: "stream" },
    { x0: 9, y0: 9, x1: 9, y1: 9, kind: "stream" },
    { x0: 11, y0: 3, x1: 12, y1: 4, kind: "regular" },
    { x0: 11, y0: 6, x1: 12, y1: 6, kind: "regular" },
    { x0: 14, y0: 3, x1: 14, y1: 7, kind: "regular" },
  ];

  let remoteLayout = null;
  let lastLayoutSig = "";
  const layoutListeners = new Set();

  function normState(state) {
    const s = String(state || "").toLowerCase();
    if (s === "occupied") return "busy";
    if (s === "free" || s === "busy" || s === "reserved" || s === "maintenance" || s === "offline") return s;
    return "offline";
  }

  function extractNum(pc) {
    if (!pc) return null;
    if (Number.isInteger(pc.pos) && pc.pos > 0) return pc.pos;
    const m = String(pc.id || "").match(/(\d+)$/) || String(pc.name || "").match(/(\d+)/);
    return m ? Number(m[1]) : null;
  }

  function indexPcs(pcs) {
    const map = new Map();
    if (!Array.isArray(pcs)) return map;
    pcs.forEach((pc) => {
      const n = extractNum(pc);
      if (n != null && !map.has(n)) map.set(n, { ...pc, num: n, state: normState(pc.state) });
    });
    return map;
  }

  function isValidLayout(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
    if (raw.version !== 1) return false;
    if (!Number.isInteger(raw.cols) || raw.cols < 6 || raw.cols > 64) return false;
    if (!Number.isInteger(raw.rows) || raw.rows < 4 || raw.rows > 64) return false;
    if (!Array.isArray(raw.pcs) || raw.pcs.length > 500) return false;
    for (const p of raw.pcs) {
      if (!p || typeof p !== "object") return false;
      if (!Number.isInteger(p.id) || p.id < 1 || p.id > 99999 || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return false;
    }
    if (raw.walls !== undefined && (!Array.isArray(raw.walls) || raw.walls.length > 2000)) return false;
    if (raw.landmarks !== undefined && (!Array.isArray(raw.landmarks) || raw.landmarks.length > 200)) return false;
    if (raw.labels !== undefined && (!Array.isArray(raw.labels) || raw.labels.length > 200)) return false;
    if (raw.zones !== undefined && (!Array.isArray(raw.zones) || raw.zones.length > 50)) return false;
    return true;
  }

  // Беремо лише потрібні для малювання поля (без id стін/орієнтирів/підписів/зон — сервер їх більше не віддає).
  function normalizeRemoteLayout(raw) {
    const str = (v) => (typeof v === "string" ? v : "");
    return {
      version: 1,
      cols: raw.cols,
      rows: raw.rows,
      pcs: raw.pcs.map((p) => ({ id: p.id, x: p.x, y: p.y })),
      walls: (raw.walls || [])
        .filter((w) => w && Number.isFinite(w.x1) && Number.isFinite(w.y1) && Number.isFinite(w.x2) && Number.isFinite(w.y2))
        .map((w) => ({ x1: w.x1, y1: w.y1, x2: w.x2, y2: w.y2 })),
      landmarks: (raw.landmarks || [])
        .filter((m) => m && typeof m.kind === "string" && Number.isFinite(m.x) && Number.isFinite(m.y))
        .map((m) => ({ kind: m.kind, x: m.x, y: m.y, rot: m.rot })),
      labels: (raw.labels || [])
        .filter((l) => l && typeof l.text === "string" && l.text.trim() && Number.isFinite(l.x) && Number.isFinite(l.y))
        .map((l) => ({ text: l.text, x: l.x, y: l.y, zone: str(l.zone) })),
      zones: (raw.zones || [])
        .filter((z) => z && Number.isFinite(z.x) && Number.isFinite(z.y) && Number.isFinite(z.w) && Number.isFinite(z.h))
        .map((z) => {
          const cells = Array.isArray(z.cells)
            ? z.cells.filter((c) => Array.isArray(c) && Number.isInteger(c[0]) && Number.isInteger(c[1])).slice(0, 1024)
            : [];
          const zone = { name: str(z.name), x: z.x, y: z.y, w: z.w, h: z.h, color: str(z.color) };
          if (cells.length) zone.cells = cells;
          if (Number.isFinite(z.tagX) && Number.isFinite(z.tagY)) {
            zone.tagX = z.tagX;
            zone.tagY = z.tagY;
          }
          return zone;
        }),
    };
  }

  function notifyLayoutListeners() {
    for (const cb of layoutListeners) {
      try {
        cb(remoteLayout);
      } catch {
        // Ігноруємо помилки підписників
      }
    }
  }

  function setLayout(raw) {
    if (raw === null || raw === undefined) {
      if (remoteLayout === null) return false;
      remoteLayout = null;
      lastLayoutSig = "";
      notifyLayoutListeners();
      return true;
    }
    if (!isValidLayout(raw)) return false;
    const clean = normalizeRemoteLayout(raw);
    const sig = JSON.stringify(clean);
    if (sig === lastLayoutSig) return false;
    remoteLayout = clean;
    lastLayoutSig = sig;
    notifyLayoutListeners();
    return true;
  }

  function getLayout() {
    return remoteLayout;
  }

  function onLayoutChange(cb) {
    if (typeof cb !== "function") return () => {};
    layoutListeners.add(cb);
    return () => layoutListeners.delete(cb);
  }

  // layoutReady виконується, щойно перша спроба завантажити схему завершилась (успіхом чи ні)
  // або будь-яка спроба успішно застосувала схему. Перший рендер карти чекає на нього (whenLayoutReady),
  // щоб запасна схема не блимала й не "стрибала" під уже обраним ПК.
  let resolveLayoutReady = () => {};
  const layoutReady = new Promise((resolve) => {
    resolveLayoutReady = () => resolve(remoteLayout);
  });

  function whenLayoutReady(maxWaitMs = 1500) {
    const ms = Number.isFinite(maxWaitMs) && maxWaitMs >= 0 ? maxWaitMs : 1500;
    return Promise.race([layoutReady, new Promise((resolve) => setTimeout(() => resolve(remoteLayout), ms))]);
  }

  // Відповідь з /api/map-layout: { ok, updatedAt, layout: MapLayout | null }.
  // Повертає undefined, якщо відповідь некоректна (тоді це не "успішний" запит).
  function pickLayout(data) {
    if (!data || typeof data !== "object") return undefined;
    if (data.layout === null) return null;
    if (data.layout && typeof data.layout === "object") return isValidLayout(data.layout) ? data.layout : undefined;
    // Стара плоска форма (могла лишитись в edge-кеші до 60 с після деплою)
    if (data.version === 1 && isValidLayout(data)) return data;
    return undefined;
  }

  let loadSeq = 0;
  let appliedSeq = 0;

  async function loadRemoteLayout(force = false) {
    if (typeof fetch !== "function") {
      resolveLayoutReady();
      return false;
    }
    const seq = ++loadSeq;
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 8000) : null;
    try {
      const res = await fetch("/api/map-layout", {
        cache: force ? "no-store" : "default",
        headers: { Accept: "application/json" },
        ...(controller ? { signal: controller.signal } : {}),
      });
      if (!res || !res.ok || typeof res.json !== "function") return false;
      const candidate = pickLayout(await res.json());
      if (candidate === undefined) return false;
      // Старішу успішну відповідь відкидаємо лише тоді, коли новіший запит уже УСПІШНО застосований
      // (якщо новіший впав чи завис, хороший результат старішого не губиться).
      if (seq < appliedSeq) return false;
      appliedSeq = seq;
      const changed = setLayout(candidate);
      resolveLayoutReady();
      return changed;
    } catch {
      return false;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function renderPcStation(slotNum, x, y, pc, isStream, opts) {
    const interactive = opts.interactive !== false;
    const selectedNum = opts.selectedNum ?? null;
    const formatAria = typeof opts.formatAria === "function" ? opts.formatAria : null;
    if (!pc) {
      return `
          <g class="map-pc-inactive" transform="translate(${x}, ${y})" aria-hidden="true">
            <rect class="map-pc-inactive__screen" x="-22" y="-17" width="44" height="26" rx="5"/>
            <text class="map-pc-inactive__num" x="0" y="-4" text-anchor="middle" dominant-baseline="central">${slotNum}</text>
            <rect class="map-pc-inactive__neck" x="-4" y="9" width="8" height="3.5" rx="1"/>
            <rect class="map-pc-inactive__led" x="-13" y="13.5" width="26" height="3.2" rx="1.6"/>
          </g>`;
    }
    const state = normState(pc.state);
    const isSelected = interactive && selectedNum === slotNum && state === "free";
    const cls = `map-pc map-pc--${state}${isStream ? " map-pc--stream" : ""}${isSelected ? " is-selected" : ""}`;
    if (!interactive) {
      return `
          <g class="${cls}" data-pc-num="${slotNum}" transform="translate(${x}, ${y})">
            <rect class="map-pc__screen" x="-22" y="-17" width="44" height="26" rx="5"/>
            <line class="map-pc__glint" x1="-16" y1="-13" x2="16" y2="-13"/>
            <text class="map-pc__num" x="0" y="-3.5" text-anchor="middle" dominant-baseline="central">${slotNum}</text>
            <rect class="map-pc__neck" x="-4" y="9" width="8" height="3.5" rx="1"/>
            <rect class="map-pc__led" x="-14" y="13.5" width="28" height="3.5" rx="1.75"/>
          </g>`;
    }
    const slotInfo = { num: slotNum, zone: pc.zone || (isStream ? "Streamer" : "Standard"), stream: isStream };
    const aria = formatAria ? formatAria(pc, slotInfo, state) : `PC #${slotNum} · ${state}`;
    return `
        <g class="${cls}" data-pc-num="${slotNum}" transform="translate(${x}, ${y})" tabindex="0" role="button" aria-label="${esc(aria)}"${state === "free" ? ` aria-pressed="${isSelected}"` : ""}>
          <rect class="map-pc__hit" x="-27" y="-23" width="54" height="46" rx="7"/>
          <rect class="map-pc__ring" x="-25" y="-20" width="50" height="41" rx="7.5"/>
          <rect class="map-pc__screen" x="-22" y="-17" width="44" height="26" rx="5"/>
          <line class="map-pc__glint" x1="-16" y1="-13" x2="16" y2="-13"/>
          <text class="map-pc__num" x="0" y="-3.5" text-anchor="middle" dominant-baseline="central">${slotNum}</text>
          <rect class="map-pc__neck" x="-4" y="9" width="8" height="3.5" rx="1"/>
          <rect class="map-pc__led" x="-14" y="13.5" width="28" height="3.5" rx="1.75"/>
        </g>`;
  }

  function renderLandmark(m, labels) {
    const mx = m.x * CELL;
    const my = m.y * CELL;
    const rot = m.rot === 90 || m.rot === 180 || m.rot === 270 ? m.rot : 0;
    const rotAttr = rot ? ` transform="rotate(${rot})"` : "";
    // Підписи орієнтирів лише з opts.labels (локалізовані в config.js → ui.availability.map); без підпису — лише іконка.
    const caption = (key) => (typeof labels[key] === "string" ? labels[key] : "");

    let glyph = "";
    let textLabel = "";
    let textAccent = false;

    switch (m.kind) {
      case "entrance":
        glyph = `
          <line x1="-20" y1="-18" x2="20" y2="-18" class="map-entrance-glow"/>
          <path d="M 0 -12 V 9 M -7 2 L 0 9 L 7 2" class="map-entrance-arrow"/>`;
        textLabel = caption("entrance");
        textAccent = true;
        break;
      case "exit":
        glyph = `
          <rect x="-11" y="-13" width="14" height="20" rx="2" class="map-landmark__ico"/>
          <path d="M 3 -3 H 15 M 11 -7 L 15 -3 L 11 1" class="map-entrance-arrow"/>`;
        textLabel = caption("exit");
        break;
      case "reception":
        glyph = `
          <g class="map-landmark__ico">
            <circle cx="0" cy="-9" r="4"/>
            <path d="M -8 2 A 8 7 0 0 1 8 2"/>
            <path d="M -12 4 H 12 M -9 4 V 10 M 9 4 V 10"/>
          </g>`;
        textLabel = caption("admin");
        break;
      case "wc":
        glyph = `
          <g class="map-landmark__ico">
            <circle cx="-8" cy="-8" r="2.6"/>
            <path d="M -11.5 5 V -1 A 3.5 3.5 0 0 1 -4.5 -1 V 5"/>
            <line x1="0" y1="-10" x2="0" y2="6" stroke-opacity="0.4"/>
            <circle cx="8" cy="-8" r="2.6"/>
            <path d="M 4.5 5 L 6.3 -2.5 H 9.7 L 11.5 5"/>
          </g>`;
        textLabel = caption("wc");
        break;
      case "bar":
        glyph = `
          <g class="map-landmark__ico">
            <path d="M -7 -6 H 7 L 5 9 H -5 Z"/>
            <path d="M 0 -6 L 4 -13"/>
          </g>`;
        textLabel = caption("bar");
        break;
      case "sofa":
        glyph = `
          <g class="map-landmark__ico">
            <rect x="-13" y="-6" width="26" height="12" rx="3"/>
            <path d="M -10 -6 V -10 H 10 V -6 M -13 0 H 13"/>
          </g>`;
        textLabel = caption("lounge");
        break;
      case "console":
        glyph = `
          <g class="map-landmark__ico">
            <rect x="-12" y="-7" width="24" height="14" rx="5"/>
            <path d="M -7 -2 V 2 M -9 0 H -5"/>
            <circle cx="6" cy="-1.5" r="1"/>
            <circle cx="8.5" cy="1.5" r="1"/>
          </g>`;
        textLabel = caption("console");
        break;
      case "extinguisher":
        glyph = `
          <g class="map-extinguisher">
            <rect x="-5" y="-5" width="10" height="16" rx="3"/>
            <path d="M 0 -5 V -9 M -3 -9 H 4 M 2 -7 C 7 -7 8 -3 8 1"/>
          </g>`;
        break;
      case "stairs":
        glyph = `
          <g class="map-landmark__ico">
            <path d="M -12 12 H -6 V 6 H 0 V 0 H 6 V -6 H 12"/>
            <path d="M -12 12 V -12 H 12" stroke-opacity="0.35"/>
          </g>`;
        textLabel = caption("stairs");
        break;
      case "playstation":
        glyph = `
          <g class="map-landmark__ico">
            <rect x="-13" y="-12" width="26" height="15" rx="2.5"/>
            <path d="M -5 7 H 5"/>
            <path d="M -2 -8 L 3 -4.5 L -2 -1 Z"/>
          </g>`;
        textLabel = caption("playstation");
        break;
      case "pouf":
        glyph = `
          <g class="map-landmark__ico">
            <ellipse cx="0" cy="-5" rx="9" ry="3.5"/>
            <path d="M -9 -5 V 6 A 9 3.5 0 0 0 9 6 V -5"/>
          </g>`;
        break;
      case "fridge":
        glyph = `
          <g class="map-landmark__ico">
            <rect x="-8" y="-13" width="16" height="26" rx="2.5"/>
            <path d="M -8 -3 H 8 M -4 -9 V -6 M -4 1 V 6"/>
          </g>`;
        break;
      default:
        // Невідомі види (зокрема 'server', який сервер і так не публікує) не малюємо
        return "";
    }

    return `
      <g class="map-landmark map-landmark--${esc(m.kind)}" transform="translate(${mx}, ${my})" aria-hidden="true">
        <g${rotAttr}>${glyph}</g>
        ${textLabel ? `<text x="0" y="${rot === 180 ? -24 : 22}" text-anchor="middle" class="map-landmark__label${textAccent ? " map-landmark__label--accent" : ""}">${esc(textLabel)}</text>` : ""}
      </g>`;
  }

  function renderDynamicSvg(layout, byNum, opts = {}) {
    const interactive = opts.interactive !== false;
    const svgClass = opts.svgClass || "club-map__svg";
    const labels = opts.labels || {};
    const mapAria = labels.mapAria || "VADE hall map";

    const W = layout.cols * CELL;
    const H = layout.rows * CELL;
    const viewBox = `-16 -16 ${W + 32} ${H + 32}`;

    const zonesHtml = layout.zones
      .map((z) => {
        const rawColor = typeof z.color === "string" ? z.color.trim() : "";
        const color = HEX_COLOR_RE.test(rawColor) ? rawColor.toLowerCase() : "#4f8cff";
        const zx = z.x * CELL + 4;
        const zy = z.y * CELL + 4;
        const zw = Math.max(CELL - 8, z.w * CELL - 8);
        const zh = Math.max(CELL - 8, z.h * CELL - 8);
        const paint = `fill="${color}" fill-opacity="0.12" stroke="${color}" stroke-opacity="0.65" stroke-width="1.5"`;
        const shape = zoneHasCells(z)
          ? `<path class="map-zbox__dyn-rect" d="${zoneOutlinePath(z, CELL, 4, 10)}" fill-rule="evenodd" ${paint}/>`
          : `<rect class="map-zbox__dyn-rect" x="${zx}" y="${zy}" width="${zw}" height="${zh}" rx="10" ${paint}/>`;
        const tag = zoneTagPoint(z);
        const tx = tag.x * CELL + 4;
        const ty = tag.y * CELL + 4;
        return `
          <g class="map-zbox map-zbox--dyn" aria-hidden="true">
            ${shape}
            ${z.name ? `<text class="map-zbox__dyn-label" x="${tx + 10}" y="${ty + 16}" fill="${color}">${esc(z.name)}</text>` : ""}
          </g>`;
      })
      .join("");

    const wallsHtml = layout.walls
      .map(
        (w) =>
          `<line class="map-wall" x1="${w.x1 * CELL}" y1="${w.y1 * CELL}" x2="${w.x2 * CELL}" y2="${w.y2 * CELL}"/>`
      )
      .join("");

    const labelsHtml = layout.labels
      .map((l) => {
        const isStream = /stream/i.test(l.zone || l.text || "");
        return `<text class="map-dyn-label${isStream ? " map-dyn-label--stream" : ""}" x="${l.x * CELL}" y="${l.y * CELL}" text-anchor="middle" dominant-baseline="central">${esc(l.text)}</text>`;
      })
      .join("");

    const landmarksHtml = layout.landmarks.map((m) => renderLandmark(m, labels)).join("");

    const stationsHtml = layout.pcs
      .map((slot) => {
        const pc = byNum.get(slot.id);
        const inStreamZone = layout.zones.some((z) => /stream/i.test(z.name || "") && zoneContainsCell(z, slot.x, slot.y));
        const isStream = inStreamZone || /stream/i.test(pc?.zone || "");
        return renderPcStation(slot.id, slot.x * CELL + CELL / 2, slot.y * CELL + CELL / 2, pc, isStream, opts);
      })
      .join("");

    return `
      <svg class="${esc(svgClass)}" viewBox="${viewBox}"${!interactive ? ' preserveAspectRatio="xMidYMid meet"' : ""} role="img" aria-label="${esc(mapAria)}">
        <defs>
          <pattern id="vadeMapGrid" width="30" height="30" patternUnits="userSpaceOnUse">
            <path d="M 30 0 L 0 0 0 30" fill="none" stroke="rgba(148,163,184,0.045)" stroke-width="1"/>
          </pattern>
        </defs>
        <rect class="map-floor" x="0" y="0" width="${W}" height="${H}" rx="10"/>
        <rect x="0" y="0" width="${W}" height="${H}" rx="10" fill="url(#vadeMapGrid)"/>
        <g class="map-zones">${zonesHtml}</g>
        <g class="map-walls">${wallsHtml}</g>
        <g class="map-labels">${labelsHtml}</g>
        <g class="map-landmarks">${landmarksHtml}</g>
        <g class="map-pcs">${stationsHtml}</g>
      </svg>`;
  }

  function renderSvg(byNum, opts = {}) {
    const map = byNum instanceof Map ? byNum : new Map();
    if (remoteLayout) {
      return renderDynamicSvg(remoteLayout, map, opts);
    }

    const interactive = opts.interactive !== false;
    const svgClass = opts.svgClass || "club-map__svg";
    const labels = opts.labels || {};

    const entranceLabel = labels.entrance || "Entrance";
    const adminLabel = labels.admin || "Admin";
    const wcLabel = labels.wc || "WC";
    const regularLabel = labels.regular || "Regular";
    const streamLabel = labels.stream || "Stream";
    const mapAria = labels.mapAria || "VADE hall map";

    // Тонкі рамки зон із маленьким підписом Regular / Stream прямо на верхній лінії рамки
    const zoneFrames = ZONES.map((z) => {
      const x = cx(z.x0) - 29;
      const y = cy(z.y0) - 26;
      const w = (z.x1 - z.x0) * CELL + 58;
      const h = (z.y1 - z.y0) * CELL + 52;
      const isStream = z.kind === "stream";
      const label = isStream ? streamLabel : regularLabel;
      const tagW = Math.min(w - 10, isStream ? 44 : 48);
      const tagX = x + (w - tagW) / 2;
      return `
        <g class="map-zbox${isStream ? " map-zbox--stream" : ""}" aria-hidden="true">
          <rect class="map-zbox__rect" x="${x}" y="${y}" width="${w}" height="${h}" rx="9"/>
          <rect class="map-zbox__mask" x="${tagX}" y="${y - 6}" width="${tagW}" height="12" rx="3"/>
          <text class="map-zbox__label" x="${x + w / 2}" y="${y + 0.5}" text-anchor="middle" dominant-baseline="central">${esc(label)}</text>
        </g>`;
    }).join("");

    // Іконки комп'ютерів на сітці 16×10
    const stations = SLOTS.map((slot) =>
      renderPcStation(slot.num, cx(slot.gx), cy(slot.gy), map.get(slot.num), Boolean(slot.stream), opts)
    ).join("");

    return `
      <svg class="${esc(svgClass)}" viewBox="${VIEW_BOX}"${!interactive ? ' preserveAspectRatio="xMidYMid meet"' : ""} role="img" aria-label="${esc(mapAria)}">
        <defs>
          <clipPath id="vadeClubInterior">
            <path d="${FLOOR_PATH}"/>
          </clipPath>
          <pattern id="vadeMapGrid" width="30" height="30" patternUnits="userSpaceOnUse">
            <path d="M 30 0 L 0 0 0 30" fill="none" stroke="rgba(148,163,184,0.045)" stroke-width="1"/>
          </pattern>
          <radialGradient id="vadeMapMintGlow" cx="25%" cy="62%" r="48%">
            <stop offset="0%" stop-color="#2ef2c4" stop-opacity="0.08"/>
            <stop offset="100%" stop-color="#2ef2c4" stop-opacity="0"/>
          </radialGradient>
          <radialGradient id="vadeMapStreamGlow" cx="63%" cy="76%" r="24%">
            <stop offset="0%" stop-color="#e040fb" stop-opacity="0.12"/>
            <stop offset="100%" stop-color="#e040fb" stop-opacity="0"/>
          </radialGradient>
        </defs>

        <!-- Підлога лише всередині реального контуру стін клубу -->
        <g clip-path="url(#vadeClubInterior)">
          <rect x="22" y="0" width="904" height="636" class="map-floor"/>
          <rect x="22" y="0" width="904" height="636" fill="url(#vadeMapGrid)"/>
          <rect x="22" y="0" width="904" height="636" fill="url(#vadeMapMintGlow)"/>
          <rect x="22" y="0" width="904" height="636" fill="url(#vadeMapStreamGlow)"/>
        </g>

        <!-- Акуратні рамки зон навколо груп столів -->
        <g class="map-zones">${zoneFrames}</g>

        <!-- Архітектурні стіни клубу (товсті сегменти з чіткими проходами) -->
        <g class="map-walls">
          <!-- Г-подібний коридор біля входу (1,3) → (5,3) → (5,0) і верх над 1–5 -->
          <path class="map-wall" d="M 34 200 H 62 M 118 200 H 300 V 8 H 614"/>
          <!-- Ліва та нижня зовнішні стіни (під 12–17 і 19) -->
          <path class="map-wall" d="M 34 200 V 626 H 614"/>
          <!-- Центральна стіна за 1–5 і 18 (прохід у праве крило відкритий під 18 і над 19) -->
          <path class="map-wall" d="M 614 8 V 452"/>
          <!-- Праве крило: верх (21–22, 25), права (25–29), нижній коридор і стіна за 19 -->
          <path class="map-wall" d="M 614 182 H 914 V 510 H 614 V 626"/>
          <!-- Суцільна перегородка між 20–24 та 25–29 і горизонтальна стіна під 24–23 із входом зліва -->
          <path class="map-wall" d="M 810 182 V 452 H 668"/>
          <!-- Перегородка над рядом 6–9 (відокремлює зону адміна) -->
          <path class="map-wall" d="M 34 410 H 308"/>
          <!-- Спільна вертикальна стіна WC та кабінки 18 (без нижньої стіни під 18) -->
          <path class="map-wall map-wall--inner" d="M 408 328 V 304 H 524 V 444"/>
          <!-- Ліва стіна WC із проходом, горизонтальна стіна над 10–11 і перемичка між 5 та 18 -->
          <path class="map-wall map-wall--inner" d="M 408 372 V 410 M 360 410 H 524 M 524 352 H 614"/>
          <!-- Ліва перегородка стрім-кабінки 19 (9,9) — вхід відкритий зверху -->
          <path class="map-wall map-wall--inner" d="M 524 542 V 626"/>
        </g>

        <!-- Орієнтир: Вхід (1, 3) — компактна неонова стрілка вниз -->
        <g class="map-landmark map-landmark--entrance" transform="translate(${cx(1)}, ${cy(3)})">
          <line x1="-22" y1="-26" x2="22" y2="-26" class="map-entrance-glow"/>
          <path d="M 0 -17 V 7 M -8 -1 L 0 7 L 8 -1" class="map-entrance-arrow"/>
          <text x="0" y="23" text-anchor="middle" class="map-landmark__label map-landmark__label--accent">${esc(entranceLabel)}</text>
        </g>

        <!-- Орієнтир: Адмін / рецепція + вогнегасник (1.5, 5) — компактні іконки без великої рамки -->
        <g class="map-landmark map-landmark--admin" transform="translate(${cx(1.5)}, ${cy(5)})">
          <g transform="translate(-14, -4)" class="map-landmark__ico">
            <circle cx="0" cy="-9" r="4"/>
            <path d="M -8 2 A 8 7 0 0 1 8 2"/>
            <path d="M -12 4 H 12 M -9 4 V 10 M 9 4 V 10"/>
          </g>
          <text x="-14" y="22" text-anchor="middle" class="map-landmark__label">${esc(adminLabel)}</text>
          <g transform="translate(24, -2)" class="map-extinguisher" aria-hidden="true">
            <rect x="-5" y="-5" width="10" height="16" rx="3"/>
            <path d="M 0 -5 V -9 M -3 -9 H 4 M 2 -7 C 7 -7 8 -3 8 1"/>
          </g>
        </g>

        <!-- Орієнтир: WC (7, 5) — мінімалістична іконка чоловік/жінка без важкої рамки -->
        <g class="map-landmark map-landmark--wc" transform="translate(${cx(7)}, ${cy(5)})">
          <g transform="translate(0, -6)" class="map-landmark__ico">
            <circle cx="-8" cy="-8" r="2.6"/>
            <path d="M -11.5 5 V -1 A 3.5 3.5 0 0 1 -4.5 -1 V 5"/>
            <line x1="0" y1="-10" x2="0" y2="6" stroke-opacity="0.4"/>
            <circle cx="8" cy="-8" r="2.6"/>
            <path d="M 4.5 5 L 6.3 -2.5 H 9.7 L 11.5 5"/>
          </g>
          <text x="0" y="18" text-anchor="middle" class="map-landmark__label">${esc(wcLabel)}</text>
        </g>

        <!-- Усі 29 місць ПК -->
        <g class="map-pcs">${stations}</g>
      </svg>`;
  }

  window.VADE_CLUB_MAP = {
    CELL,
    VIEW_BOX,
    FLOOR_PATH,
    SLOTS,
    ZONES,
    cx,
    cy,
    normState,
    extractNum,
    indexPcs,
    isValidLayout,
    setLayout,
    getLayout,
    onLayoutChange,
    loadRemoteLayout,
    layoutReady,
    whenLayoutReady,
    renderSvg,
  };

  void loadRemoteLayout(false)
    .catch(() => {})
    .then(() => resolveLayoutReady());
})();
