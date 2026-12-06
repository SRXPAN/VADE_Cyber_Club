"use strict";
(() => {
  // src/config.ts
  var KIOSK_VERSION = "0.1.0";
  var DEFAULT_SCREEN_ID = "default";
  var SCREEN_ID_RE = /^[a-zA-Z0-9-]{1,32}$/;
  function sanitizeScreenId(raw) {
    if (typeof raw !== "string") return DEFAULT_SCREEN_ID;
    const trimmed = raw.trim();
    return SCREEN_ID_RE.test(trimmed) ? trimmed : DEFAULT_SCREEN_ID;
  }
  function resolveScreenId(search) {
    if (!search) return DEFAULT_SCREEN_ID;
    try {
      const params = new URLSearchParams(search);
      return sanitizeScreenId(params.get("screen"));
    } catch {
      return DEFAULT_SCREEN_ID;
    }
  }
  function explicitScreenId(search) {
    if (!search) return null;
    try {
      const raw = new URLSearchParams(search).get("screen");
      if (typeof raw !== "string") return null;
      const trimmed = raw.trim();
      return SCREEN_ID_RE.test(trimmed) ? trimmed : null;
    } catch {
      return null;
    }
  }
  function nonEmptyUrl(value, fallback) {
    return typeof value === "string" && value.trim() ? value.trim() : fallback;
  }
  function positiveMs(value, fallback) {
    return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback;
  }
  function resolveKioskConfig(win = window) {
    const raw = win.VADE_KIOSK_CONFIG ?? {};
    const siteCfg = win.VADE_CONFIG ?? {};
    const mode = raw.mode === "lan" ? "lan" : "site";
    const statusUrl = nonEmptyUrl(raw.statusUrl, nonEmptyUrl(siteCfg.availability?.endpoint, "/api/status"));
    const configUrl = nonEmptyUrl(raw.configUrl, "/api/tv-config");
    const layoutUrl = nonEmptyUrl(raw.layoutUrl, "/api/map-layout");
    const eventsUrl = nonEmptyUrl(raw.eventsUrl, "/api/events");
    const helloUrl = nonEmptyUrl(raw.helloUrl, "/api/tv-hello");
    const heartbeatUrl = nonEmptyUrl(raw.heartbeatUrl, "/api/tv-heartbeat");
    const qrUrl = nonEmptyUrl(raw.qrUrl, "/api/qr");
    const pollIntervalMs = positiveMs(raw.pollIntervalMs, mode === "lan" ? 15e3 : 3e4);
    const configPollIntervalMs = positiveMs(raw.configPollIntervalMs, 3e4);
    const heartbeatIntervalMs = positiveMs(raw.heartbeatIntervalMs, 6e4);
    return {
      mode,
      statusUrl,
      configUrl,
      layoutUrl,
      eventsUrl,
      helloUrl,
      heartbeatUrl,
      qrUrl,
      pollIntervalMs,
      configPollIntervalMs,
      heartbeatIntervalMs
    };
  }

  // src/i18n.ts
  var ESC = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  };
  var LANG_ALIASES = { ua: "uk" };
  var DEFAULT_LANGS = [
    { code: "pl", label: "PL", name: "Polski", locale: "pl-PL" },
    { code: "uk", label: "UA", name: "\u0423\u043A\u0440\u0430\u0457\u043D\u0441\u044C\u043A\u0430", locale: "uk-UA" },
    { code: "en", label: "EN", name: "English", locale: "en-GB" },
    { code: "ru", label: "RU", name: "\u0420\u0443\u0441\u0441\u043A\u0438\u0439", locale: "ru-RU" }
  ];
  var DEFAULT_UI = {
    availability: {
      state: {
        free: { pl: "Wolny", uk: "\u0412\u0456\u043B\u044C\u043D\u0438\u0439", en: "Free", ru: "\u0421\u0432\u043E\u0431\u043E\u0434\u0435\u043D" },
        busy: { pl: "Zaj\u0119ty", uk: "\u0417\u0430\u0439\u043D\u044F\u0442\u0438\u0439", en: "Busy", ru: "\u0417\u0430\u043D\u044F\u0442" },
        maintenance: { pl: "Serwis", uk: "\u0421\u0435\u0440\u0432\u0456\u0441", en: "Maintenance", ru: "\u0421\u0435\u0440\u0432\u0438\u0441" },
        offline: { pl: "Wy\u0142\u0105czony", uk: "\u0412\u0438\u043C\u043A\u043D\u0435\u043D\u043E", en: "Off", ru: "\u0412\u044B\u043A\u043B\u044E\u0447\u0435\u043D" }
      },
      updated: {
        pl: "Stan na {time}",
        uk: "\u0421\u0442\u0430\u043D\u043E\u043C \u043D\u0430 {time}",
        en: "As of {time}",
        ru: "\u041F\u043E \u0441\u043E\u0441\u0442\u043E\u044F\u043D\u0438\u044E \u043D\u0430 {time}"
      },
      otherZone: {
        pl: "Pozosta\u0142e",
        uk: "\u0406\u043D\u0448\u0456",
        en: "Other",
        ru: "\u0414\u0440\u0443\u0433\u0438\u0435"
      },
      map: {
        label: {
          pl: "Mapa sali VADE",
          uk: "\u041A\u0430\u0440\u0442\u0430 \u0437\u0430\u043B\u0443 VADE",
          en: "VADE hall map",
          ru: "\u041A\u0430\u0440\u0442\u0430 \u0437\u0430\u043B\u0430 VADE"
        },
        entrance: { pl: "Wej\u015Bcie", en: "Entrance", uk: "\u0412\u0445\u0456\u0434", ru: "\u0412\u0445\u043E\u0434" },
        admin: { pl: "Admin", en: "Admin", uk: "\u0410\u0434\u043C\u0456\u043D", ru: "\u0410\u0434\u043C\u0438\u043D" },
        wc: "WC",
        exit: { pl: "Wyj\u015Bcie", en: "Exit", uk: "\u0412\u0438\u0445\u0456\u0434", ru: "\u0412\u044B\u0445\u043E\u0434" },
        bar: { pl: "Bar", en: "Bar", uk: "\u0411\u0430\u0440", ru: "\u0411\u0430\u0440" },
        lounge: { pl: "Strefa relaksu", en: "Lounge", uk: "\u0417\u043E\u043D\u0430 \u0432\u0456\u0434\u043F\u043E\u0447\u0438\u043D\u043A\u0443", ru: "\u0417\u043E\u043D\u0430 \u043E\u0442\u0434\u044B\u0445\u0430" },
        console: { pl: "Konsola", en: "Console", uk: "\u041A\u043E\u043D\u0441\u043E\u043B\u044C", ru: "\u041A\u043E\u043D\u0441\u043E\u043B\u044C" },
        regular: "Regular",
        stream: "Stream"
      },
      tv: {
        title: {
          pl: "WOLNE KOMPUTERY",
          uk: "\u0412\u0406\u041B\u042C\u041D\u0406 \u041A\u041E\u041C\u041F'\u042E\u0422\u0415\u0420\u0418",
          en: "FREE PCS",
          ru: "\u0421\u0412\u041E\u0411\u041E\u0414\u041D\u042B\u0415 \u041F\u041A"
        },
        reconnecting: {
          pl: "Ponowne \u0142\u0105czenie\u2026",
          uk: "\u041F\u0435\u0440\u0435\u043F\u0456\u0434\u043A\u043B\u044E\u0447\u0435\u043D\u043D\u044F\u2026",
          en: "Reconnecting\u2026",
          ru: "\u041F\u0435\u0440\u0435\u043F\u043E\u0434\u043A\u043B\u044E\u0447\u0435\u043D\u0438\u0435\u2026"
        },
        loading: {
          pl: "\u0141\u0105czenie\u2026",
          uk: "\u041F\u0456\u0434\u043A\u043B\u044E\u0447\u0435\u043D\u043D\u044F\u2026",
          en: "Connecting\u2026",
          ru: "\u041F\u043E\u0434\u043A\u043B\u044E\u0447\u0435\u043D\u0438\u0435\u2026"
        }
      }
    }
  };
  function esc(v) {
    return String(v ?? "").replace(/[&<>"']/g, (ch) => ESC[ch] ?? ch);
  }
  function isDict(v) {
    return v !== null && typeof v === "object" && !Array.isArray(v);
  }
  function lookupPath(root, path) {
    return path.split(".").reduce((node, key) => isDict(node) ? node[key] : void 0, root);
  }
  function fill(text, vars) {
    return String(text ?? "").replace(/\{(\w+)\}/g, (m, k) => String(vars?.[k] ?? m));
  }
  function createI18n(siteCfg, search) {
    const configuredLangs = (siteCfg.languages?.list ?? []).filter((l) => Boolean(l && l.code));
    const langs = configuredLangs.length ? configuredLangs : DEFAULT_LANGS;
    const codes = langs.map((l) => l.code);
    const normalizeLangCode = (raw) => {
      if (typeof raw !== "string" || !raw.trim()) return null;
      const base = raw.trim().toLowerCase().split(/[-_]/)[0] ?? "";
      const code = LANG_ALIASES[base] ?? base;
      return codes.includes(code) ? code : null;
    };
    const defaultLang = normalizeLangCode(siteCfg.languages?.default) ?? (codes.includes("pl") ? "pl" : codes[0] ?? "pl");
    const urlForcedLang = normalizeLangCode(new URLSearchParams(search).get("lang"));
    let lang = urlForcedLang ?? defaultLang;
    const timeZone = siteCfg.site?.timeZone || "Europe/Warsaw";
    const getLangInfo = () => langs.find((l) => l.code === lang) ?? { code: lang, locale: "pl-PL" };
    const tr = (value) => {
      if (!isDict(value)) return value ?? "";
      return value[lang] ?? value[defaultLang] ?? Object.values(value).find((v) => v != null) ?? "";
    };
    const ui = (path, vars) => {
      const fromSite = siteCfg.ui ? lookupPath(siteCfg.ui, path) : void 0;
      const raw = fromSite !== void 0 ? fromSite : lookupPath(DEFAULT_UI, path);
      return fill(tr(raw ?? path), vars);
    };
    const t = (val, vars) => fill(tr(val), vars);
    const zoneTitle = (zone) => {
      if (!zone) return "";
      const key = zone.trim().toLowerCase();
      const match = (siteCfg.zones ?? []).find(
        (z) => [tr(z.name), z.id].some((v) => v && String(v).trim().toLowerCase() === key)
      );
      return match ? t(match.name) : zone;
    };
    const formatClubTime = (date) => {
      const info = getLangInfo();
      try {
        return new Intl.DateTimeFormat(info.locale || lang, {
          hour: "2-digit",
          minute: "2-digit",
          hourCycle: "h23",
          timeZone
        }).format(date);
      } catch {
        return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
      }
    };
    const clubHourMinute = () => {
      try {
        const parts = new Intl.DateTimeFormat("en-GB", {
          hour: "2-digit",
          minute: "2-digit",
          hourCycle: "h23",
          timeZone
        }).formatToParts(/* @__PURE__ */ new Date());
        return {
          hour: Number(parts.find((p) => p.type === "hour")?.value),
          minute: Number(parts.find((p) => p.type === "minute")?.value)
        };
      } catch {
        const d = /* @__PURE__ */ new Date();
        return { hour: d.getHours(), minute: d.getMinutes() };
      }
    };
    const setLangFromConfig = (raw) => {
      if (urlForcedLang || !raw) return false;
      const nextLang = normalizeLangCode(raw);
      if (!nextLang || nextLang === lang) return false;
      lang = nextLang;
      return true;
    };
    return {
      getLang: () => lang,
      setLangFromConfig,
      ui,
      t,
      zoneTitle,
      formatClubTime,
      clubHourMinute
    };
  }

  // src/mapRenderer.ts
  var CELL = 60;
  var HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
  var MAX_LAYOUT_COLS = 80;
  var MAX_LAYOUT_ROWS = 64;
  var MAX_PC_ID = 99999;
  function normState(state) {
    const s = String(state || "").toLowerCase();
    if (s === "occupied") return "busy";
    if (s === "free" || s === "busy" || s === "maintenance" || s === "offline") return s;
    return "offline";
  }
  function extractNum(pc) {
    if (!pc) return null;
    if (typeof pc.pos === "number" && Number.isInteger(pc.pos) && pc.pos > 0) return pc.pos;
    if (typeof pc.id === "number" && Number.isInteger(pc.id) && pc.id > 0) return pc.id;
    const m = String(pc.id ?? "").match(/(\d+)$/) || String(pc.name ?? "").match(/(\d+)/);
    return m ? Number(m[1]) : null;
  }
  function defaultIndexPcs(pcs) {
    const map = /* @__PURE__ */ new Map();
    if (!Array.isArray(pcs)) return map;
    for (const pc of pcs) {
      const n = extractNum(pc);
      if (n != null && !map.has(n)) {
        map.set(n, { ...pc, num: n, state: normState(pc.state) });
      }
    }
    return map;
  }
  function isValidLayout(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
    const obj = raw;
    if (obj.version !== 1) return false;
    if (typeof obj.cols !== "number" || !Number.isInteger(obj.cols) || obj.cols < 6 || obj.cols > MAX_LAYOUT_COLS) return false;
    if (typeof obj.rows !== "number" || !Number.isInteger(obj.rows) || obj.rows < 4 || obj.rows > MAX_LAYOUT_ROWS) return false;
    if (!Array.isArray(obj.pcs) || obj.pcs.length > 500) return false;
    for (const p of obj.pcs) {
      if (!p || typeof p !== "object") return false;
      const slot = p;
      if (typeof slot.id !== "number" || !Number.isInteger(slot.id) || slot.id <= 0 || slot.id > MAX_PC_ID || typeof slot.x !== "number" || !Number.isFinite(slot.x) || typeof slot.y !== "number" || !Number.isFinite(slot.y)) {
        return false;
      }
    }
    if (obj.walls !== void 0 && (!Array.isArray(obj.walls) || obj.walls.length > 2e3)) return false;
    if (obj.landmarks !== void 0 && (!Array.isArray(obj.landmarks) || obj.landmarks.length > 200)) return false;
    if (obj.labels !== void 0 && (!Array.isArray(obj.labels) || obj.labels.length > 200)) return false;
    if (obj.zones !== void 0 && (!Array.isArray(obj.zones) || obj.zones.length > 50)) return false;
    return true;
  }
  function normalizeLayout(raw) {
    const str = (v) => typeof v === "string" ? v : "";
    return {
      version: 1,
      cols: raw.cols,
      rows: raw.rows,
      pcs: raw.pcs.map((p) => ({ id: p.id, x: p.x, y: p.y })),
      walls: (raw.walls || []).filter((w) => w && Number.isFinite(w.x1) && Number.isFinite(w.y1) && Number.isFinite(w.x2) && Number.isFinite(w.y2)).map((w) => ({ x1: w.x1, y1: w.y1, x2: w.x2, y2: w.y2 })),
      landmarks: (raw.landmarks || []).filter((m) => m && typeof m.kind === "string" && Number.isFinite(m.x) && Number.isFinite(m.y)).map((m) => ({ kind: m.kind, x: m.x, y: m.y, rot: m.rot })),
      labels: (raw.labels || []).filter((l) => l && typeof l.text === "string" && l.text.trim() && Number.isFinite(l.x) && Number.isFinite(l.y)).map((l) => ({ text: l.text, x: l.x, y: l.y, zone: str(l.zone) })),
      zones: (raw.zones || []).filter((z) => z && Number.isFinite(z.x) && Number.isFinite(z.y) && Number.isFinite(z.w) && Number.isFinite(z.h)).map((z) => ({ name: str(z.name), x: z.x, y: z.y, w: z.w, h: z.h, color: str(z.color) }))
    };
  }
  function pickLayout(data) {
    if (!data || typeof data !== "object" || Array.isArray(data)) return void 0;
    const obj = data;
    if (obj.layout === null) return null;
    if (obj.layout && typeof obj.layout === "object") return isValidLayout(obj.layout) ? obj.layout : void 0;
    if (obj.version === 1 && isValidLayout(obj)) return obj;
    return void 0;
  }
  function renderPcStation(slotNum, x, y, pc, isStream) {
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
    const cls = `map-pc map-pc--${state}${isStream ? " map-pc--stream" : ""}`;
    return `
          <g class="${cls}" data-pc-num="${slotNum}" transform="translate(${x}, ${y})">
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
    const caption = (key) => typeof labels[key] === "string" ? labels[key] : "";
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
      default:
        return "";
    }
    return `
      <g class="map-landmark map-landmark--${esc(m.kind)}" transform="translate(${mx}, ${my})" aria-hidden="true">
        <g${rotAttr}>${glyph}</g>
        ${textLabel ? `<text x="0" y="22" text-anchor="middle" class="map-landmark__label${textAccent ? " map-landmark__label--accent" : ""}">${esc(textLabel)}</text>` : ""}
      </g>`;
  }
  function renderDynamicSvg(layout, byNum, opts = {}) {
    const svgClass = opts.svgClass || "tv-map__svg";
    const labels = opts.labels || {};
    const mapAria = labels.mapAria || "VADE hall map";
    const W = layout.cols * CELL;
    const H = layout.rows * CELL;
    const viewBox = `-16 -16 ${W + 32} ${H + 32}`;
    const zonesHtml = layout.zones.map((z) => {
      const rawColor = typeof z.color === "string" ? z.color.trim() : "";
      const color = HEX_COLOR_RE.test(rawColor) ? rawColor.toLowerCase() : "#4f8cff";
      const zx = z.x * CELL + 4;
      const zy = z.y * CELL + 4;
      const zw = Math.max(CELL - 8, z.w * CELL - 8);
      const zh = Math.max(CELL - 8, z.h * CELL - 8);
      return `
          <g class="map-zbox map-zbox--dyn" aria-hidden="true">
            <rect class="map-zbox__dyn-rect" x="${zx}" y="${zy}" width="${zw}" height="${zh}" rx="10" fill="${color}" fill-opacity="0.12" stroke="${color}" stroke-opacity="0.65" stroke-width="1.5"/>
            ${z.name ? `<text class="map-zbox__dyn-label" x="${zx + 10}" y="${zy + 16}" fill="${color}">${esc(z.name)}</text>` : ""}
          </g>`;
    }).join("");
    const wallsHtml = layout.walls.map(
      (w) => `<line class="map-wall" x1="${w.x1 * CELL}" y1="${w.y1 * CELL}" x2="${w.x2 * CELL}" y2="${w.y2 * CELL}"/>`
    ).join("");
    const labelsHtml = layout.labels.map((l) => {
      const isStream = /stream/i.test(l.zone || l.text || "");
      return `<text class="map-dyn-label${isStream ? " map-dyn-label--stream" : ""}" x="${l.x * CELL}" y="${l.y * CELL}" text-anchor="middle" dominant-baseline="central">${esc(l.text)}</text>`;
    }).join("");
    const landmarksHtml = layout.landmarks.map((m) => renderLandmark(m, labels)).join("");
    const stationsHtml = layout.pcs.map((slot) => {
      const pc = byNum.get(slot.id);
      const inStreamZone = layout.zones.some(
        (z) => /stream/i.test(z.name || "") && slot.x >= z.x && slot.x < z.x + z.w && slot.y >= z.y && slot.y < z.y + z.h
      );
      const isStream = inStreamZone || /stream/i.test(pc?.zone || "");
      return renderPcStation(slot.id, slot.x * CELL + CELL / 2, slot.y * CELL + CELL / 2, pc, isStream);
    }).join("");
    return `
      <svg class="${esc(svgClass)}" viewBox="${viewBox}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${esc(mapAria)}">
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
  function createMapRenderer(layoutUrl, externalMap) {
    if (externalMap) {
      return {
        normState: (s) => typeof externalMap.normState === "function" ? externalMap.normState(s) : normState(s),
        indexPcs: (pcs) => externalMap.indexPcs(pcs),
        renderSvg: (byNum, opts = {}) => externalMap.renderSvg(byNum, opts),
        onLayoutChange: (cb) => typeof externalMap.onLayoutChange === "function" ? externalMap.onLayoutChange(cb) : () => {
        },
        loadRemoteLayout: (force = false) => typeof externalMap.loadRemoteLayout === "function" ? externalMap.loadRemoteLayout(force) : Promise.resolve(false),
        setLayout: (raw) => typeof externalMap.setLayout === "function" ? externalMap.setLayout(raw) : false,
        whenLayoutReady: (maxWaitMs = 1500) => typeof externalMap.whenLayoutReady === "function" ? Promise.resolve(externalMap.whenLayoutReady(maxWaitMs)).then(
          () => void 0,
          () => void 0
        ) : Promise.resolve()
      };
    }
    let remoteLayout = null;
    let lastLayoutSig = "";
    let loadSeq = 0;
    let appliedSeq = 0;
    let resolveLayoutReady = () => {
    };
    const layoutReady = new Promise((resolve) => {
      resolveLayoutReady = () => resolve();
    });
    const layoutListeners = /* @__PURE__ */ new Set();
    const notifyListeners = () => {
      for (const cb of layoutListeners) {
        try {
          cb();
        } catch {
        }
      }
    };
    const setLayout = (raw) => {
      if (raw === null || raw === void 0) {
        if (remoteLayout === null) return false;
        remoteLayout = null;
        lastLayoutSig = "";
        notifyListeners();
        return true;
      }
      if (!isValidLayout(raw)) return false;
      const clean = normalizeLayout(raw);
      const sig = JSON.stringify(clean);
      if (sig === lastLayoutSig) return false;
      remoteLayout = clean;
      lastLayoutSig = sig;
      notifyListeners();
      return true;
    };
    const onLayoutChange = (cb) => {
      if (typeof cb !== "function") return () => {
      };
      layoutListeners.add(cb);
      return () => {
        layoutListeners.delete(cb);
      };
    };
    const loadRemoteLayout = async (force = false) => {
      if (typeof fetch !== "function") {
        resolveLayoutReady();
        return false;
      }
      const seq = ++loadSeq;
      const controller = typeof AbortController === "function" ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), 8e3) : null;
      try {
        const res = await fetch(layoutUrl, {
          cache: force ? "no-store" : "default",
          headers: { Accept: "application/json" },
          ...controller ? { signal: controller.signal } : {}
        });
        if (!res || !res.ok || typeof res.json !== "function") return false;
        const candidate = pickLayout(await res.json());
        if (candidate === void 0) return false;
        if (seq < appliedSeq) return false;
        appliedSeq = seq;
        const changed = setLayout(candidate);
        resolveLayoutReady();
        return changed;
      } catch {
        return false;
      } finally {
        if (timer) clearTimeout(timer);
        if (seq === 1) resolveLayoutReady();
      }
    };
    const whenLayoutReady = (maxWaitMs = 1500) => {
      const ms = Number.isFinite(maxWaitMs) && maxWaitMs >= 0 ? maxWaitMs : 1500;
      let timer = null;
      const cap = new Promise((resolve) => {
        timer = setTimeout(resolve, ms);
      });
      return Promise.race([layoutReady, cap]).then(() => {
        if (timer !== null) clearTimeout(timer);
      });
    };
    const applyLayout = (raw) => {
      const changed = setLayout(raw);
      if (raw === null || isValidLayout(raw)) resolveLayoutReady();
      return changed;
    };
    return {
      normState,
      indexPcs: defaultIndexPcs,
      renderSvg: (byNum, opts = {}) => {
        const map = byNum instanceof Map ? byNum : /* @__PURE__ */ new Map();
        if (remoteLayout) {
          return renderDynamicSvg(remoteLayout, map, opts);
        }
        const svgClass = opts.svgClass || "tv-map__svg";
        const mapAria = opts.labels?.mapAria || "VADE hall map";
        return `<svg class="${esc(svgClass)}" viewBox="0 0 1440 840" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${esc(mapAria)}"></svg>`;
      },
      onLayoutChange,
      loadRemoteLayout,
      setLayout: applyLayout,
      whenLayoutReady
    };
  }

  // ../protocol/src/warsawTime.ts
  var WARSAW_TIMEZONE = "Europe/Warsaw";
  var CTRL_RE = /[\u0000-\u001f\u007f]/g;
  var CLUB_TIME_ZONE = WARSAW_TIMEZONE;
  var NAIVE_DATE_TIME_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?)?$/;
  var clubTzFormatter = null;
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
        second: "2-digit"
      });
    }
    const p = {};
    for (const part of clubTzFormatter.formatToParts(new Date(utcMs))) p[part.type] = part.value;
    const wallMs = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second);
    return wallMs - (utcMs - (utcMs % 1e3 + 1e3) % 1e3);
  }
  function parseNaiveClubDateTime(s) {
    const m = NAIVE_DATE_TIME_RE.exec(s);
    if (!m) return null;
    const [y, mo, d, h = 0, mi = 0, sec = 0] = m.slice(1, 7).map((x) => x === void 0 ? 0 : Number(x));
    const ms = m[7] ? Number(m[7].padEnd(3, "0")) : 0;
    if (h > 23 || mi > 59 || sec > 59) return null;
    const wall = Date.UTC(y, mo - 1, d, h, mi, sec, ms);
    const check = new Date(wall);
    if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null;
    const first = wall - clubTzOffsetMs(wall);
    return wall - clubTzOffsetMs(first);
  }
  function sanitizeTimestamp(v) {
    if (v === null || v === void 0 || v === "") return null;
    if (typeof v === "number") {
      return Number.isFinite(v) && v > 0 ? Math.floor(v) : null;
    }
    if (typeof v === "string") {
      const s = v.replace(CTRL_RE, "").trim().slice(0, 64);
      if (!s) return null;
      if (NAIVE_DATE_TIME_RE.test(s)) {
        const local = parseNaiveClubDateTime(s);
        return local === null ? null : new Date(local).toISOString();
      }
      const ms = Date.parse(s);
      if (!Number.isNaN(ms)) return new Date(ms).toISOString();
    }
    return null;
  }
  function sanitizeTimestampIso(v) {
    const ts = sanitizeTimestamp(v);
    if (ts === null) return null;
    return typeof ts === "number" ? new Date(ts).toISOString() : ts;
  }

  // src/slideWindow.ts
  function isSlideInWindow(slide, nowMs) {
    const start = sanitizeTimestampIso(slide.startAt);
    const end = sanitizeTimestampIso(slide.endAt);
    if (start !== null && nowMs < Date.parse(start)) return false;
    if (end !== null && nowMs >= Date.parse(end)) return false;
    return true;
  }

  // src/tv.ts
  (() => {
    "use strict";
    const win = window;
    const kioskCfg = resolveKioskConfig(win);
    const siteCfg = win.VADE_CONFIG ?? {};
    const QR = win.VADE_QR;
    const site = siteCfg.site ?? {};
    const screenId = resolveScreenId(location.search);
    const heartbeatScreenId = explicitScreenId(location.search);
    const i18n = createI18n(siteCfg, location.search);
    const mapRenderer = createMapRenderer(kioskCfg.layoutUrl, win.VADE_CLUB_MAP);
    const SAFE_RASTER_DATA_RE = /^data:image\/(?:webp|jpeg|jpg|png);base64,[A-Za-z0-9+/=]+$/i;
    const SAFE_LAN_DATA_RE = /^data:image\/(?:webp|jpeg|jpg|png|svg\+xml);base64,[A-Za-z0-9+/=]+$/i;
    const SAFE_RASTER_LOCAL_RE = /^\/tv-assets\/[a-f0-9]{16}\.(?:webp|jpg|jpeg|png)$/i;
    const SAFE_LAN_LOCAL_RE = /^\/tv-assets\/[a-f0-9]{16}\.(?:webp|jpg|jpeg|png|svg)$/i;
    const SAFE_MEDIA_RE = /^\/media\/[a-f0-9]{16,64}\.(?:webp|jpg|png|mp4|webm)$/i;
    const SAFE_MEDIA_IMG_RE = /^\/media\/[a-f0-9]{16,64}\.(?:webp|jpg|png)$/i;
    const SAFE_BG_LOCAL_ASSET_RE = /^(?:\/tv-assets\/[a-f0-9]{16}|\/media\/[a-f0-9]{16,64}|(?:\.?\/)?assets\/[a-zA-Z0-9._/-]+)\.(?:webp|jpg|jpeg|png)$/i;
    const HEX_COLOR_RE2 = /^#[0-9a-fA-F]{6}$/;
    const INVISIBLE_FORMAT_RE = /[\u0000-\u001f\u007f\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;
    const WIFI_LABEL_RE = /wi-?fi|wlan|has[lł]o|пароль|password/i;
    const INVISIBLE_OR_SPACE_RE = /[\s\u0000-\u0020\u007f\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;
    const theme = siteCfg.theme ?? {};
    const rootStyle = document.documentElement.style;
    if (theme.accent) rootStyle.setProperty("--accent", theme.accent);
    if (theme.accentDeep) rootStyle.setProperty("--accent-deep", theme.accentDeep);
    if (theme.accent2) rootStyle.setProperty("--accent-2", theme.accent2);
    const rootEl = document.getElementById("tvRoot");
    const logoEl = document.getElementById("tvLogo");
    const brandEl = document.getElementById("tvBrand");
    const titleEl = document.getElementById("tvTitle");
    const zonesEl = document.getElementById("tvZones");
    const mapEl = document.getElementById("tvMap");
    const legendEl = document.getElementById("tvLegend");
    const clockEl = document.getElementById("tvClock");
    const reconnectEl = document.getElementById("tvReconnect");
    const reconnectTextEl = document.getElementById("tvReconnectText");
    const updatedEl = document.getElementById("tvUpdated");
    const rightEl = document.getElementById("tvRight");
    const bannersEl = document.getElementById("tvBanners");
    const qrRowEl = document.getElementById("tvQrRow");
    const identifyEl = document.getElementById("tvIdentify");
    const identifyIdEl = document.getElementById("tvIdentifyId");
    const identifyMetaEl = document.getElementById("tvIdentifyMeta");
    let mapLabels = {};
    let lastData = null;
    let lastTvConfig = null;
    let identifyTimer = null;
    function getScreenDimensions() {
      const scr = win.screen;
      const rawW = Number(win.innerWidth || scr?.width || 0);
      const rawH = Number(win.innerHeight || scr?.height || 0);
      const clampDim = (n) => Number.isFinite(n) && n > 0 ? Math.min(16384, Math.round(n)) : 0;
      return { width: clampDim(rawW), height: clampDim(rawH) };
    }
    function showIdentifyOverlay(durationMs = 1e4, explicitName = "") {
      if (!identifyEl || !identifyIdEl) return;
      if (identifyTimer !== null) {
        clearTimeout(identifyTimer);
        identifyTimer = null;
      }
      identifyIdEl.textContent = screenId;
      if (identifyMetaEl) {
        const configuredName = explicitName.trim() || (Array.isArray(lastTvConfig?.screens) ? lastTvConfig.screens.find((s) => s && s.id === screenId)?.name || "" : "");
        const { width, height } = getScreenDimensions();
        const resLabel = width > 0 && height > 0 ? `${width}\xD7${height}` : "";
        identifyMetaEl.textContent = [configuredName, resLabel].filter(Boolean).join(" \xB7 ");
      }
      identifyEl.hidden = false;
      const ms = Math.min(3e4, Math.max(1e3, Number(durationMs) || 1e4));
      identifyTimer = setTimeout(() => {
        identifyTimer = null;
        if (identifyEl) identifyEl.hidden = true;
      }, ms);
    }
    function applyStaticLocaleTexts() {
      document.documentElement.lang = i18n.getLang();
      if (logoEl && site.logo) logoEl.src = site.logo;
      if (brandEl) brandEl.textContent = site.name || "VADE";
      if (titleEl) titleEl.textContent = i18n.ui("availability.tv.title");
      if (reconnectTextEl) reconnectTextEl.textContent = i18n.ui("availability.tv.reconnecting");
      document.title = `${site.fullName || site.name || "VADE"} \u2014 ${i18n.ui("availability.tv.title")}`;
      if (legendEl) {
        legendEl.innerHTML = [
          { cls: "free", label: i18n.ui("availability.state.free") },
          { cls: "busy", label: i18n.ui("availability.state.busy") },
          { cls: "maint", label: i18n.ui("availability.state.maintenance") },
          { cls: "off", label: i18n.ui("availability.state.offline") }
        ].map(
          (item) => `<span class="tv-key tv-key--${item.cls}"><i aria-hidden="true"></i><span>${esc(item.label)}</span></span>`
        ).join("");
      }
      mapLabels = {
        entrance: i18n.ui("availability.map.entrance"),
        admin: i18n.ui("availability.map.admin"),
        wc: i18n.ui("availability.map.wc"),
        exit: i18n.ui("availability.map.exit"),
        bar: i18n.ui("availability.map.bar"),
        lounge: i18n.ui("availability.map.lounge"),
        console: i18n.ui("availability.map.console"),
        regular: i18n.ui("availability.map.regular"),
        stream: i18n.ui("availability.map.stream"),
        mapAria: i18n.ui("availability.map.label")
      };
    }
    function updateClock() {
      if (clockEl) clockEl.textContent = i18n.formatClubTime(/* @__PURE__ */ new Date());
    }
    function parseUpdatedDate(updated) {
      if (typeof updated === "number" && Number.isFinite(updated) && updated > 0) {
        return new Date(updated > 1e11 ? updated : updated * 1e3);
      }
      if (typeof updated === "string" && updated.trim()) {
        const ms = Date.parse(updated);
        if (!Number.isNaN(ms)) return new Date(ms);
      }
      return null;
    }
    function renderZones(data) {
      if (!zonesEl) return;
      if (!data || !Array.isArray(data.pcs) || !data.pcs.length) {
        zonesEl.innerHTML = [
          { key: "Standard", total: 20, stream: false },
          { key: "Streamer", total: 2, stream: true }
        ].map(
          (z) => `<span class="tv-zpill${z.stream ? " tv-zpill--stream" : ""}"><b>${esc(i18n.zoneTitle(z.key))}:</b> <span>\u2014/${z.total}</span></span>`
        ).join("");
        return;
      }
      const groups = [];
      for (const raw of data.pcs) {
        const state = mapRenderer.normState(raw.state);
        const key = raw.zone || "";
        let group = groups.find((g) => g.key === key);
        if (!group) {
          group = { key, free: 0, total: 0 };
          groups.push(group);
        }
        group.total += 1;
        if (state === "free") group.free += 1;
      }
      zonesEl.innerHTML = groups.map((g) => {
        const isStream = /stream/i.test(g.key);
        const label = i18n.zoneTitle(g.key) || i18n.ui("availability.otherZone");
        return `<span class="tv-zpill${isStream ? " tv-zpill--stream" : ""}${g.free > 0 ? " is-avail" : ""}"><b>${esc(label)}:</b> <span>${esc(g.free)}/${esc(g.total)}</span></span>`;
      }).join("");
    }
    let mapLayoutSettled = false;
    function renderMap(data) {
      if (!mapEl || !mapLayoutSettled) return;
      const byNum = data ? mapRenderer.indexPcs(data.pcs) : /* @__PURE__ */ new Map();
      mapEl.innerHTML = mapRenderer.renderSvg(byNum, {
        interactive: false,
        svgClass: "tv-map__svg",
        labels: mapLabels
      });
    }
    function renderUpdated(data) {
      if (!updatedEl) return;
      const updatedDate = data ? parseUpdatedDate(data.updated) : null;
      if (!updatedDate) {
        updatedEl.textContent = i18n.ui("availability.tv.loading");
        return;
      }
      updatedEl.textContent = i18n.ui("availability.updated", { time: i18n.formatClubTime(updatedDate) });
    }
    function renderLeftAll(data) {
      renderZones(data);
      renderMap(data);
      renderUpdated(data);
    }
    mapRenderer.onLayoutChange(() => renderMap(lastData));
    mapRenderer.whenLayoutReady(1500).catch(() => void 0).then(() => {
      mapLayoutSettled = true;
      renderMap(lastData);
    });
    let lastConfigSig = "";
    let slideTimer = null;
    let activeSlides = [];
    let activeDefaultSec = 8;
    let currentSlideIdx = 0;
    function safeImgSrc(src) {
      if (typeof src !== "string") return "";
      const trimmed = src.trim();
      if (kioskCfg.mode === "lan") {
        return SAFE_LAN_DATA_RE.test(trimmed) || SAFE_LAN_LOCAL_RE.test(trimmed) || SAFE_MEDIA_RE.test(trimmed) ? trimmed : "";
      }
      return SAFE_RASTER_DATA_RE.test(trimmed) || SAFE_RASTER_LOCAL_RE.test(trimmed) || SAFE_MEDIA_RE.test(trimmed) ? trimmed : "";
    }
    function safeCardBgSrc(src) {
      if (typeof src !== "string") return "";
      const trimmed = src.trim();
      if (!trimmed || trimmed.includes("..")) return "";
      return SAFE_RASTER_DATA_RE.test(trimmed) || SAFE_BG_LOCAL_ASSET_RE.test(trimmed) || SAFE_MEDIA_IMG_RE.test(trimmed) ? trimmed : "";
    }
    function isWifiQrText(v) {
      return typeof v === "string" && /WIFI:/i.test(v.replace(INVISIBLE_OR_SPACE_RE, ""));
    }
    function looksLikeWifiLabel(...texts) {
      return texts.some((v) => typeof v === "string" && WIFI_LABEL_RE.test(v.replace(INVISIBLE_FORMAT_RE, "")));
    }
    function qrCardScope(c) {
      const raw = typeof c.scope === "string" ? c.scope.trim().toLowerCase() : "";
      if (raw === "lan" || raw === "public" || raw === "both") return raw;
      return isWifiQrText(c.qrText) || looksLikeWifiLabel(c.label, c.sublabel) ? "lan" : "both";
    }
    function isCardForThisScreen(c) {
      const scope = qrCardScope(c);
      if (kioskCfg.mode === "lan") return scope !== "public";
      return scope !== "lan" && !isWifiQrText(c.qrText) && !isWifiQrText(c.label) && !isWifiQrText(c.sublabel);
    }
    function showSlideAt(idx) {
      if (slideTimer !== null) {
        clearTimeout(slideTimer);
        slideTimer = null;
      }
      if (!bannersEl || !activeSlides.length) return;
      currentSlideIdx = (idx % activeSlides.length + activeSlides.length) % activeSlides.length;
      const slideNodes = bannersEl.querySelectorAll(".tv-slide");
      slideNodes.forEach((el, i) => el.classList.toggle("is-active", i === currentSlideIdx));
      const dotNodes = bannersEl.querySelectorAll(".tv-slide__dot");
      dotNodes.forEach((el, i) => el.classList.toggle("is-active", i === currentSlideIdx));
      const current = activeSlides[currentSlideIdx];
      const sec = Math.min(30, Math.max(5, Number(current?.durationSec) || activeDefaultSec));
      const bar = bannersEl.querySelector(".tv-slide__bar");
      if (bar) {
        bar.style.transition = "none";
        bar.style.width = "0%";
        void bar.offsetWidth;
        if (activeSlides.length > 1) {
          bar.style.transition = `width ${sec}s linear`;
          bar.style.width = "100%";
        } else {
          bar.style.width = "100%";
        }
      }
      if (activeSlides.length > 1) {
        slideTimer = setTimeout(() => showSlideAt(currentSlideIdx + 1), sec * 1e3);
      }
    }
    function resolveQrSrc(card) {
      if (card.qrSource === "upload") {
        return safeImgSrc(card.qrImageDataUrl);
      }
      if (card.qrText) {
        if (QR && typeof QR.toDataUrl === "function") {
          try {
            return QR.toDataUrl(String(card.qrText));
          } catch {
            return "";
          }
        }
        if (kioskCfg.mode === "lan") {
          return `${kioskCfg.qrUrl}?text=${encodeURIComponent(String(card.qrText))}`;
        }
      }
      return "";
    }
    function renderTvRight(cfg) {
      if (!rootEl || !rightEl || !bannersEl || !qrRowEl) return;
      if (slideTimer !== null) {
        clearTimeout(slideTimer);
        slideTimer = null;
      }
      const nowMs = Date.now();
      const slides = (Array.isArray(cfg.slides) ? cfg.slides : []).filter(
        (s) => Boolean(s && s.enabled !== false && safeImgSrc(s.imageDataUrl) && isSlideInWindow(s, nowMs))
      );
      const rawCards = Array.isArray(cfg.qrCards) ? cfg.qrCards : [];
      const cardsWithQr = [];
      for (const c of rawCards) {
        if (!c || c.enabled === false) continue;
        if (!isCardForThisScreen(c)) continue;
        const qrSrc = resolveQrSrc(c);
        if (!qrSrc) continue;
        cardsWithQr.push({ card: c, qrSrc });
        if (cardsWithQr.length >= 4) break;
      }
      if (!slides.length && !cardsWithQr.length) {
        rightEl.hidden = true;
        rootEl.classList.add("tv--map-only");
        bannersEl.innerHTML = "";
        qrRowEl.innerHTML = "";
        return;
      }
      rootEl.classList.remove("tv--map-only");
      rightEl.hidden = false;
      activeSlides = slides;
      activeDefaultSec = Math.min(30, Math.max(5, Number(cfg.defaultSlideDurationSec) || 8));
      if (slides.length) {
        const slidesHtml = slides.map((s, i) => {
          const imgSrc = safeImgSrc(s.imageDataUrl);
          const isVideoSlide = /\.(?:mp4|webm)$/i.test(imgSrc);
          const withText = s.mode === "with_text" && (s.title || s.subtitle);
          return `
            <div class="tv-slide${i === 0 ? " is-active" : ""}">
              ${isVideoSlide ? `<video class="tv-slide__img" src="${esc(imgSrc)}" autoplay loop muted playsinline></video>` : `<img class="tv-slide__img" src="${esc(imgSrc)}" alt="${esc(s.title || "VADE")}">`}
              ${withText ? `<div class="tv-slide__scrim">
                      ${s.title ? `<h2 class="tv-slide__title">${esc(s.title)}</h2>` : ""}
                      ${s.subtitle ? `<p class="tv-slide__sub">${esc(s.subtitle)}</p>` : ""}
                    </div>` : ""}
            </div>`;
        }).join("");
        const dotsHtml = slides.length > 1 ? `<div class="tv-slide__dots">${slides.map((_, i) => `<span class="tv-slide__dot${i === 0 ? " is-active" : ""}"></span>`).join("")}</div>` : "";
        bannersEl.innerHTML = `${slidesHtml}${dotsHtml}<div class="tv-slide__bar-track"><div class="tv-slide__bar"></div></div>`;
        showSlideAt(0);
      } else {
        bannersEl.innerHTML = `
        <div class="tv-promo-fallback">
          <img src="${esc(site.logo || "assets/logo.svg")}" alt="">
          <div class="tv-promo-fallback__name">${esc(site.name || "VADE")}</div>
          <div class="tv-promo-fallback__tag">${esc(i18n.t(site.tagline))}</div>
        </div>`;
      }
      if (cardsWithQr.length) {
        qrRowEl.hidden = false;
        qrRowEl.style.setProperty("--qr-cols", String(cardsWithQr.length));
        const cardMeta = cardsWithQr.map(({ card, qrSrc }) => {
          const bgImg = card.bgType === "image" ? safeCardBgSrc(card.bgImageDataUrl) : "";
          const rawBg = String(card.bgColor || "").trim();
          const bgColor = HEX_COLOR_RE2.test(rawBg) ? rawBg : "#161b26";
          const rawAccent = String(card.accentColor || "").trim();
          const accentColor = HEX_COLOR_RE2.test(rawAccent) ? rawAccent : bgColor;
          return { card, qrSrc, bgImg, bgColor, accentColor };
        });
        qrRowEl.innerHTML = cardMeta.map(({ card, qrSrc, bgImg }) => {
          return `
            <div class="tv-qr-card${bgImg ? " tv-qr-card--has-bg" : ""}">
              <div class="tv-qr-card__box">
                ${qrSrc ? `<img src="${esc(qrSrc)}" alt="${esc(card.label || "QR")}">` : ""}
              </div>
              <div class="tv-qr-card__text">
                <div class="tv-qr-card__label">${esc(card.label || "")}</div>
                ${card.sublabel ? `<div class="tv-qr-card__sub">${esc(card.sublabel)}</div>` : ""}
              </div>
            </div>`;
        }).join("");
        qrRowEl.querySelectorAll(".tv-qr-card").forEach((node, idx) => {
          const meta = cardMeta[idx];
          const el = node;
          if (!meta) return;
          el.style.setProperty("--tv-accent", meta.accentColor);
          el.style.backgroundColor = meta.bgColor;
          if (meta.accentColor !== "#161b26") el.style.borderColor = meta.accentColor;
          if (meta.bgImg) el.style.backgroundImage = `url("${meta.bgImg}")`;
        });
      } else {
        qrRowEl.hidden = true;
        qrRowEl.innerHTML = "";
      }
    }
    let lastCfg = null;
    function applyTvConfig(cfg) {
      if (!cfg || typeof cfg !== "object") return;
      lastCfg = cfg;
      lastTvConfig = cfg;
      if (i18n.setLangFromConfig(cfg.lang)) {
        applyStaticLocaleTexts();
        updateClock();
        renderLeftAll(lastData);
      }
      const refSig = (v) => {
        const s = typeof v === "string" ? v : "";
        return s.length <= 48 ? s : `${s.length}:${s.slice(0, 24)}:${s.slice(-16)}`;
      };
      const sig = JSON.stringify({
        schemaVersion: cfg.schemaVersion,
        updatedAt: cfg.updatedAt,
        lang: cfg.lang,
        dur: cfg.defaultSlideDurationSec,
        slides: (cfg.slides || []).map(
          (s) => `${s.id}:${s.enabled}:${s.mode}:${s.title}:${s.subtitle}:${s.durationSec}:${refSig(s.imageDataUrl)}:${s.startAt ?? ""}:${s.endAt ?? ""}`
        ),
        // which slides are inside their date window right now: a slide appears / disappears without a config change
        inWindow: (cfg.slides || []).map((s) => s && isSlideInWindow(s, Date.now()) ? 1 : 0).join(""),
        cards: (cfg.qrCards || []).map(
          (c) => `${c.id}:${c.enabled}:${c.scope || "both"}:${c.label}:${c.sublabel}:${c.qrSource}:${c.qrText}:${c.bgType}:${c.bgColor}:${c.accentColor || ""}:${refSig(c.qrImageDataUrl)}:${refSig(c.bgImageDataUrl)}`
        )
      });
      if (sig === lastConfigSig) return;
      lastConfigSig = sig;
      renderTvRight(cfg);
    }
    applyStaticLocaleTexts();
    updateClock();
    renderLeftAll(null);
    let inflight = false;
    async function pollStatus() {
      if (inflight) return;
      inflight = true;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), Math.max(4e3, kioskCfg.pollIntervalMs - 1e3));
      try {
        const res = await fetch(kioskCfg.statusUrl, {
          cache: "no-store",
          signal: controller.signal,
          headers: { Accept: "application/json" }
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (!data || !Array.isArray(data.pcs)) throw new Error("bad payload");
        lastData = data;
        if (reconnectEl) reconnectEl.hidden = true;
        renderLeftAll(lastData);
      } catch (err) {
        if (siteCfg.debug) console.warn("[VADE TV] status:", err);
        if (reconnectEl) reconnectEl.hidden = false;
      } finally {
        clearTimeout(timer);
        inflight = false;
      }
    }
    let configInflight = false;
    async function pollTvConfig() {
      void mapRenderer.loadRemoteLayout(true);
      if (configInflight) return;
      configInflight = true;
      const controller = typeof AbortController === "function" ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), 1e4) : null;
      try {
        const res = await fetch(kioskCfg.configUrl, {
          cache: "no-store",
          ...controller ? { signal: controller.signal } : {},
          headers: { Accept: "application/json" }
        });
        if (!res.ok) return;
        const cfg = await res.json();
        applyTvConfig(cfg);
      } catch (err) {
        if (siteCfg.debug) console.warn("[VADE TV] tv-config:", err);
      } finally {
        if (timer !== null) clearTimeout(timer);
        configInflight = false;
      }
    }
    let activeEventSource = null;
    let sseReconnectTimer = null;
    function scheduleSseReconnect() {
      if (sseReconnectTimer !== null) return;
      sseReconnectTimer = setTimeout(() => {
        sseReconnectTimer = null;
        connectLanEvents();
      }, 5e3);
    }
    function buildLanEventsUrl() {
      const { width, height } = getScreenDimensions();
      const params = [
        `screen=${encodeURIComponent(screenId)}`,
        `w=${encodeURIComponent(String(width))}`,
        `h=${encodeURIComponent(String(height))}`,
        `v=${encodeURIComponent(KIOSK_VERSION)}`
      ].join("&");
      return `${kioskCfg.eventsUrl}${kioskCfg.eventsUrl.includes("?") ? "&" : "?"}${params}`;
    }
    async function sendLanHello(clientId) {
      const { width, height } = getScreenDimensions();
      const userAgent = typeof navigator !== "undefined" && typeof navigator.userAgent === "string" ? navigator.userAgent.slice(0, 200) : "";
      try {
        await fetch(kioskCfg.helloUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...clientId ? { clientId } : {},
            screen: screenId,
            width,
            height,
            userAgent,
            kioskVersion: KIOSK_VERSION
          })
        });
      } catch {
      }
    }
    async function sendSiteHeartbeat() {
      if (kioskCfg.mode !== "site" || !heartbeatScreenId) return;
      const { width, height } = getScreenDimensions();
      try {
        await fetch(kioskCfg.heartbeatUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            screen: heartbeatScreenId,
            width,
            height
          })
        });
      } catch {
      }
    }
    function connectLanEvents() {
      if (typeof EventSource === "undefined") return;
      if (activeEventSource) {
        try {
          activeEventSource.close();
        } catch {
        }
        activeEventSource = null;
      }
      const es = new EventSource(buildLanEventsUrl());
      activeEventSource = es;
      let helloSent = false;
      let fallbackHelloTimer = null;
      const clearFallbackHello = () => {
        if (fallbackHelloTimer !== null) {
          clearTimeout(fallbackHelloTimer);
          fallbackHelloTimer = null;
        }
      };
      es.onopen = () => {
        if (reconnectEl) reconnectEl.hidden = true;
        if (!helloSent && fallbackHelloTimer === null) {
          fallbackHelloTimer = setTimeout(() => {
            fallbackHelloTimer = null;
            if (!helloSent && activeEventSource === es) {
              helloSent = true;
              void sendLanHello();
            }
          }, 150);
        }
      };
      es.onerror = () => {
        if (reconnectEl) reconnectEl.hidden = false;
        if (es.readyState === EventSource.CLOSED && activeEventSource === es) {
          clearFallbackHello();
          try {
            es.close();
          } catch {
          }
          activeEventSource = null;
          scheduleSseReconnect();
        }
      };
      es.addEventListener("welcome", (ev) => {
        try {
          const d = JSON.parse(ev.data || "{}");
          helloSent = true;
          clearFallbackHello();
          void sendLanHello(typeof d?.clientId === "string" ? d.clientId : void 0);
        } catch {
        }
      });
      es.addEventListener("status", (ev) => {
        try {
          const data = JSON.parse(ev.data);
          if (!data || !Array.isArray(data.pcs)) return;
          lastData = data;
          if (reconnectEl) reconnectEl.hidden = true;
          renderLeftAll(lastData);
        } catch {
        }
      });
      es.addEventListener("config", (ev) => {
        try {
          const cfg = JSON.parse(ev.data);
          if (reconnectEl) reconnectEl.hidden = true;
          applyTvConfig(cfg);
        } catch {
        }
      });
      es.addEventListener("layout", (ev) => {
        try {
          const layout = JSON.parse(ev.data);
          if (reconnectEl) reconnectEl.hidden = true;
          mapRenderer.setLayout(layout);
        } catch {
        }
      });
      es.addEventListener("reload", (ev) => {
        try {
          const payload = JSON.parse(ev.data || "{}");
          if (!payload?.screen || payload.screen === "*" || payload.screen === screenId) {
            if (typeof location?.reload === "function") location.reload();
          }
        } catch {
        }
      });
      es.addEventListener("identify", (ev) => {
        try {
          const payload = JSON.parse(ev.data || "{}");
          if (!payload?.screen || payload.screen === "*" || payload.screen === screenId) {
            showIdentifyOverlay(payload?.durationMs, typeof payload?.name === "string" ? payload.name : "");
          }
        } catch {
        }
      });
    }
    void pollStatus();
    void pollTvConfig();
    if (kioskCfg.mode === "lan") {
      connectLanEvents();
      setInterval(() => void pollStatus(), kioskCfg.pollIntervalMs);
    } else {
      setInterval(() => void pollStatus(), kioskCfg.pollIntervalMs);
      setInterval(() => void pollTvConfig(), kioskCfg.configPollIntervalMs);
      if (heartbeatScreenId) {
        void sendSiteHeartbeat();
        setInterval(() => void sendSiteHeartbeat(), kioskCfg.heartbeatIntervalMs);
      }
    }
    setInterval(() => {
      updateClock();
      if (lastCfg) applyTvConfig(lastCfg);
    }, 5e3);
    const bootMs = Date.now();
    setInterval(() => {
      if (Date.now() - bootMs < 12e4) return;
      const { hour, minute } = i18n.clubHourMinute();
      if (hour === 6 && minute === 0) location.reload();
    }, 2e4);
    let wakeLock = null;
    async function acquireWakeLock() {
      if (!("wakeLock" in navigator) || document.hidden || wakeLock) return;
      try {
        wakeLock = await navigator.wakeLock.request("screen");
        wakeLock.addEventListener("release", () => {
          wakeLock = null;
        });
      } catch {
        wakeLock = null;
      }
    }
    void acquireWakeLock();
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) {
        void acquireWakeLock();
        void pollStatus();
        void pollTvConfig();
      }
    });
  })();
})();
