// AUTO-GENERATED from SRXPAN/Vade_launcher (packages/protocol). DO NOT EDIT MANUALLY.
// Regenerate via: npm run schemas:generate -- <path-to-site-repo>

// packages/protocol/src/media.ts
var MEDIA_MAX_IMAGE_BYTES = 2 * 1024 * 1024;
var MEDIA_MAX_VIDEO_BYTES = 30 * 1024 * 1024;
var MEDIA_URL_RE = /^\/media\/([a-f0-9]{16,64}\.(?:webp|jpg|png|mp4|webm))$/i;
var MEDIA_IMAGE_URL_RE = /^\/media\/([a-f0-9]{16,64}\.(?:webp|jpg|png))$/i;
function isSafeMediaUrl(v) {
  return typeof v === "string" && MEDIA_URL_RE.test(v.trim());
}
function isSafeMediaImageUrl(v) {
  return typeof v === "string" && MEDIA_IMAGE_URL_RE.test(v.trim());
}

// packages/protocol/src/schedule.ts
var DAY = 1440;
function parseHHMM(value) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}
function formatHHMM(minuteOfDay) {
  const v = (Math.round(minuteOfDay) % DAY + DAY) % DAY;
  return `${String(Math.floor(v / 60)).padStart(2, "0")}:${String(v % 60).padStart(2, "0")}`;
}

// packages/protocol/src/warsawTime.ts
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

// packages/protocol/src/tournament.ts
var SUPPORTED_BRACKET_SIZES = [4, 8, 16];
var BYE_PARTICIPANT = "BYE";
var CONTROL_RE = /[\u0000-\u001f\u007f\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;
var SCREEN_ID_RE = /^[a-zA-Z0-9-]{1,32}$/;
function cleanText(raw, maxLen) {
  if (typeof raw !== "string") return "";
  return raw.replace(CONTROL_RE, "").trim().slice(0, maxLen);
}
function cleanId(raw, fallback) {
  const cleaned = cleanText(raw, 48).replace(/[^a-zA-Z0-9_-]/g, "");
  return cleaned || fallback;
}
function cleanPcIds(raw, max = 64) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  for (const item of raw) {
    if (out.length >= max) break;
    const n = Number(item);
    if (!Number.isInteger(n) || n < 1 || n > 999 || seen.has(n)) continue;
    seen.add(n);
    out.push(n);
  }
  return out;
}
function cleanParticipants(raw, max = 16) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  for (const item of raw) {
    if (out.length >= max) break;
    const name = cleanText(item, 60);
    if (!name || name.toUpperCase() === BYE_PARTICIPANT) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}
function resolveBracketSize(participantCount) {
  if (participantCount <= 4) return 4;
  if (participantCount <= 8) return 8;
  return 16;
}
function generateSingleEliminationBracket(participants, pcIds = []) {
  const clean = cleanParticipants(participants, 16);
  const cleanPcs = cleanPcIds(pcIds, 64);
  const size = resolveBracketSize(clean.length);
  const roundsTotal = Math.round(Math.log2(size));
  const round1MatchCount = size / 2;
  const firstRoundPairs = [];
  for (let slot = 0; slot < round1MatchCount; slot++) {
    const teamA = clean[slot] ?? BYE_PARTICIPANT;
    const teamB = clean[slot + round1MatchCount] ?? BYE_PARTICIPANT;
    firstRoundPairs.push({ teamA, teamB });
  }
  let matches = [];
  let pcCursor = 0;
  for (let round = 1; round <= roundsTotal; round++) {
    const count = size / 2 ** round;
    for (let slot = 0; slot < count; slot++) {
      const pair = round === 1 ? firstRoundPairs[slot] : { teamA: "", teamB: "" };
      let matchPcs;
      if (round === 1 && pair.teamA !== BYE_PARTICIPANT && pair.teamB !== BYE_PARTICIPANT && cleanPcs.length >= 2) {
        const a = cleanPcs[pcCursor % cleanPcs.length];
        const b = cleanPcs[(pcCursor + 1) % cleanPcs.length];
        matchPcs = a === b ? [a] : [a, b];
        pcCursor += 2;
      } else if (round === 1 && pair.teamA !== BYE_PARTICIPANT && pair.teamB !== BYE_PARTICIPANT && cleanPcs.length === 1) {
        matchPcs = [cleanPcs[0]];
      }
      matches.push({
        id: `r${round}-m${slot + 1}`,
        round,
        slot,
        teamA: pair.teamA,
        teamB: pair.teamB,
        ...matchPcs ? { pcIds: matchPcs } : {},
        status: "pending"
      });
    }
  }
  for (let slot = 0; slot < round1MatchCount; slot++) {
    const m = matches.find((x) => x.round === 1 && x.slot === slot);
    if (!m) continue;
    if (m.teamA !== BYE_PARTICIPANT && m.teamB === BYE_PARTICIPANT) {
      matches = advanceBracketMatch(matches, m.id, { winner: m.teamA, status: "done" });
    } else if (m.teamB !== BYE_PARTICIPANT && m.teamA === BYE_PARTICIPANT) {
      matches = advanceBracketMatch(matches, m.id, { winner: m.teamB, status: "done" });
    } else if (m.teamA === BYE_PARTICIPANT && m.teamB === BYE_PARTICIPANT) {
      matches = advanceBracketMatch(matches, m.id, { winner: BYE_PARTICIPANT, status: "done" });
    }
  }
  return matches;
}
function advanceBracketMatch(matches, matchId, update) {
  const next = matches.map((m) => ({ ...m, ...m.pcIds ? { pcIds: [...m.pcIds] } : {} }));
  const target = next.find((m) => m.id === matchId);
  if (!target) return next;
  if (update.scoreA !== void 0) {
    target.scoreA = Number.isFinite(update.scoreA) ? Math.max(0, Math.round(update.scoreA)) : void 0;
  }
  if (update.scoreB !== void 0) {
    target.scoreB = Number.isFinite(update.scoreB) ? Math.max(0, Math.round(update.scoreB)) : void 0;
  }
  if (update.pcIds !== void 0) {
    const cleanPcs = cleanPcIds(update.pcIds, 16);
    if (cleanPcs.length > 0) target.pcIds = cleanPcs;
    else delete target.pcIds;
  }
  let resolvedWinner = update.winner !== void 0 ? cleanText(update.winner, 60) : target.winner;
  if (update.winner === void 0 && (update.status === "done" || target.status === "done") && typeof target.scoreA === "number" && typeof target.scoreB === "number" && target.scoreA !== target.scoreB) {
    resolvedWinner = target.scoreA > target.scoreB ? target.teamA : target.teamB;
  }
  if (resolvedWinner) target.winner = resolvedWinner;
  else if (update.winner === "") delete target.winner;
  if (update.status) {
    target.status = update.status;
  } else if (resolvedWinner && resolvedWinner !== "") {
    target.status = "done";
  }
  const nextRound = target.round + 1;
  const nextSlot = Math.floor(target.slot / 2);
  const feedInto = next.find((m) => m.round === nextRound && m.slot === nextSlot);
  if (feedInto && target.status === "done" && target.winner) {
    if (target.slot % 2 === 0) feedInto.teamA = target.winner;
    else feedInto.teamB = target.winner;
  }
  return next;
}
function generateTableMatches(participants, pcIds = []) {
  const clean = cleanParticipants(participants, 16);
  const cleanPcs = cleanPcIds(pcIds, 64);
  if (clean.length < 2) return [];
  const list = clean.length % 2 === 0 ? [...clean] : [...clean, BYE_PARTICIPANT];
  const n = list.length;
  const rounds = n - 1;
  const matches = [];
  let pcCursor = 0;
  for (let r = 0; r < rounds; r++) {
    let slot = 0;
    for (let i = 0; i < n / 2; i++) {
      const teamA = list[i];
      const teamB = list[n - 1 - i];
      if (teamA === BYE_PARTICIPANT || teamB === BYE_PARTICIPANT) continue;
      let matchPcs;
      if (cleanPcs.length >= 2) {
        const a = cleanPcs[pcCursor % cleanPcs.length];
        const b = cleanPcs[(pcCursor + 1) % cleanPcs.length];
        matchPcs = a === b ? [a] : [a, b];
        pcCursor += 2;
      } else if (cleanPcs.length === 1) {
        matchPcs = [cleanPcs[0]];
      }
      matches.push({
        id: `t-r${r + 1}-m${slot + 1}`,
        round: r + 1,
        slot,
        teamA,
        teamB,
        ...matchPcs ? { pcIds: matchPcs } : {},
        status: "pending"
      });
      slot += 1;
    }
    const last = list.pop();
    list.splice(1, 0, last);
  }
  return matches;
}
function computeTournamentStandings(participants, matches) {
  const byName = /* @__PURE__ */ new Map();
  const ensure = (name) => {
    if (!name || name === BYE_PARTICIPANT) return null;
    const existing = byName.get(name);
    if (existing) return existing;
    const created = {
      participant: name,
      played: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      scoreFor: 0,
      scoreAgainst: 0,
      points: 0
    };
    byName.set(name, created);
    return created;
  };
  for (const p of cleanParticipants(participants, 16)) ensure(p);
  for (const m of matches) {
    if (m.status !== "done") continue;
    if (!m.teamA || !m.teamB || m.teamA === BYE_PARTICIPANT || m.teamB === BYE_PARTICIPANT) continue;
    const a = ensure(m.teamA);
    const b = ensure(m.teamB);
    if (!a || !b) continue;
    a.played += 1;
    b.played += 1;
    const sA = typeof m.scoreA === "number" && Number.isFinite(m.scoreA) ? m.scoreA : null;
    const sB = typeof m.scoreB === "number" && Number.isFinite(m.scoreB) ? m.scoreB : null;
    if (sA !== null && sB !== null) {
      a.scoreFor += sA;
      a.scoreAgainst += sB;
      b.scoreFor += sB;
      b.scoreAgainst += sA;
    }
    if (m.winner && m.winner === m.teamA) {
      a.wins += 1;
      a.points += 3;
      b.losses += 1;
    } else if (m.winner && m.winner === m.teamB) {
      b.wins += 1;
      b.points += 3;
      a.losses += 1;
    } else if (sA !== null && sB !== null) {
      if (sA > sB) {
        a.wins += 1;
        a.points += 3;
        b.losses += 1;
      } else if (sB > sA) {
        b.wins += 1;
        b.points += 3;
        a.losses += 1;
      } else {
        a.draws += 1;
        b.draws += 1;
        a.points += 1;
        b.points += 1;
      }
    }
  }
  return [...byName.values()].sort((x, y) => {
    if (y.points !== x.points) return y.points - x.points;
    if (y.wins !== x.wins) return y.wins - x.wins;
    const diffY = y.scoreFor - y.scoreAgainst;
    const diffX = x.scoreFor - x.scoreAgainst;
    if (diffY !== diffX) return diffY - diffX;
    return x.participant.localeCompare(y.participant);
  });
}
function findNextTournamentMatch(matches) {
  const playable = (m) => Boolean(m.teamA && m.teamB && m.teamA !== BYE_PARTICIPANT && m.teamB !== BYE_PARTICIPANT);
  const live = matches.find((m) => m.status === "live" && playable(m));
  if (live) return live;
  const pending = matches.filter((m) => m.status === "pending" && playable(m)).sort((a, b) => a.round - b.round || a.slot - b.slot);
  return pending[0] ?? null;
}
function sanitizeMatch(raw, idx) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw;
  const id = cleanId(r.id, `m-${idx + 1}`);
  const round = Math.min(8, Math.max(1, Math.round(Number(r.round) || 1)));
  const slot = Math.min(64, Math.max(0, Math.round(Number(r.slot) || 0)));
  const teamA = cleanText(r.teamA, 60);
  const teamB = cleanText(r.teamB, 60);
  const status = r.status === "live" || r.status === "done" || r.status === "pending" ? r.status : "pending";
  const scoreA = r.scoreA !== void 0 && r.scoreA !== null && r.scoreA !== "" && Number.isFinite(Number(r.scoreA)) ? Math.max(0, Math.min(9999, Math.round(Number(r.scoreA)))) : void 0;
  const scoreB = r.scoreB !== void 0 && r.scoreB !== null && r.scoreB !== "" && Number.isFinite(Number(r.scoreB)) ? Math.max(0, Math.min(9999, Math.round(Number(r.scoreB)))) : void 0;
  const winner = cleanText(r.winner, 60);
  const pcIds = cleanPcIds(r.pcIds, 16);
  return {
    id,
    round,
    slot,
    teamA,
    teamB,
    ...scoreA !== void 0 ? { scoreA } : {},
    ...scoreB !== void 0 ? { scoreB } : {},
    ...winner ? { winner } : {},
    ...pcIds.length > 0 ? { pcIds } : {},
    status
  };
}
function sanitizeScreenIds(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  for (const item of raw) {
    if (out.length >= 64) break;
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!SCREEN_ID_RE.test(trimmed) || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}
function sanitizeTournament(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw;
  const name = cleanText(r.name, 100);
  if (!name) return null;
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const id = cleanId(r.id, `trn-${Date.now()}`);
  const game = cleanText(r.game, 80);
  const startAt = sanitizeTimestampIso(r.startAt) ?? nowIso;
  const pcIds = cleanPcIds(r.pcIds, 64);
  const participants = cleanParticipants(r.participants, 16);
  const format = r.format === "table" ? "table" : "single_elimination";
  const status = r.status === "active" || r.status === "finished" || r.status === "draft" ? r.status : "draft";
  const screenIds = sanitizeScreenIds(r.screenIds);
  const rawMatches = Array.isArray(r.matches) ? r.matches.slice(0, 120) : [];
  const matches = [];
  for (let i = 0; i < rawMatches.length; i++) {
    const m = sanitizeMatch(rawMatches[i], i);
    if (m) matches.push(m);
  }
  let previousScreenScenes;
  if (r.previousScreenScenes && typeof r.previousScreenScenes === "object" && !Array.isArray(r.previousScreenScenes)) {
    const map = {};
    for (const [k, v] of Object.entries(r.previousScreenScenes)) {
      if (SCREEN_ID_RE.test(k) && typeof v === "string" && cleanText(v, 48)) {
        map[k] = cleanText(v, 48);
      }
    }
    if (Object.keys(map).length > 0) previousScreenScenes = map;
  }
  const createdAt = sanitizeTimestampIso(r.createdAt) ?? nowIso;
  const updatedAt = sanitizeTimestampIso(r.updatedAt) ?? nowIso;
  return {
    id,
    name,
    game,
    startAt,
    pcIds,
    participants,
    format,
    matches,
    status,
    screenIds,
    ...previousScreenScenes ? { previousScreenScenes } : {},
    ...typeof r.notifiedT10 === "boolean" ? { notifiedT10: r.notifiedT10 } : {},
    createdAt,
    updatedAt
  };
}
function toPublicTournament(raw) {
  const clean = sanitizeTournament(raw);
  if (!clean) return null;
  const { previousScreenScenes: _prev, notifiedT10: _notified, ...pub } = clean;
  return pub;
}

// packages/protocol/src/tv.ts
var TV_SCHEMA_VERSION = 3;
var SUPPORTED_TV_SCHEMA_VERSIONS = [1, 2, 3];
var DEFAULT_TV_SCREEN_ID = "default";
var DEFAULT_TV_SCENE_ID = "map_promo";
var TV_SCREEN_ID_RE = /^[a-zA-Z0-9-]{1,32}$/;
var TV_SCENE_TYPES = [
  "map_promo",
  "map_only",
  "promo_full",
  "prices",
  "stream",
  "announcement",
  "night",
  "tournament"
];
var TV_SEASONAL_THEMES = [
  "none",
  "auto",
  "snow",
  "christmas",
  "newyear",
  "valentine",
  "womensday",
  "easter",
  "spring",
  "summer",
  "autumn",
  "halloween",
  "ukraine",
  "poland",
  "confetti",
  "balloons",
  "lanterns",
  "stars",
  "cyber"
];
var TV_DEFAULT_ANNOUNCEMENT_TEMPLATES = [
  "\u0417\u0430\u043B \u0437\u0430\u043A\u0440\u0438\u0432\u0430\u0454\u0442\u044C\u0441\u044F \u043E 00:00",
  "\u0422\u0443\u0440\u043D\u0456\u0440 \u043F\u043E\u0447\u0438\u043D\u0430\u0454\u0442\u044C\u0441\u044F \u0447\u0435\u0440\u0435\u0437 10 \u0445\u0432"
];
var TV_LIMITS = {
  maxSlides: 8,
  maxQrCards: 4,
  maxScreens: 64,
  maxScenes: 24,
  maxScheduleRules: 24,
  minDurationSec: 5,
  maxDurationSec: 30,
  defaultDurationSec: 8,
  minFocus: 0,
  maxFocus: 100,
  minZoom: 1,
  maxZoom: 2,
  minTickerSpeed: 20,
  maxTickerSpeed: 200,
  defaultTickerSpeed: 70,
  maxTickerTextLen: 400,
  minPort: 1024,
  maxPort: 65535,
  maxDataUrlBytes: 15e5
};
var TV_PUBLIC_MAX_BODY_BYTES = 4 * 1024 * 1024;
var SAFE_PUBLIC_DATA_IMAGE_RE = /^data:image\/(?:webp|jpeg|jpg|png);base64,[A-Za-z0-9+/=]+$/i;
var SAFE_PUBLIC_LOCAL_ASSET_RE = /^\/tv-assets\/[a-f0-9]{16}\.(?:webp|jpg|jpeg|png)$/i;
var HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
var UNSAFE_URI_SCHEME_RE = /^(?:javascript|vbscript|data|file|blob|about|filesystem):/i;
var HTTP_URL_RE = /^https?:\/\//i;
var INVISIBLE_FORMAT_RE = /[\u0000-\u001f\u007f\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;
var INVISIBLE_OR_SPACE_RE = /[\s\u0000-\u0020\u007f\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;
var WIFI_LABEL_RE = /wi-?fi|wlan|has[lł]o|пароль|password/i;
function isWifiQrText(v) {
  return typeof v === "string" && /WIFI:/i.test(v.replace(INVISIBLE_OR_SPACE_RE, ""));
}
function looksLikeWifiLabel(...texts) {
  return texts.some((t) => typeof t === "string" && WIFI_LABEL_RE.test(t.replace(INVISIBLE_FORMAT_RE, "")));
}
function parseQrScope(raw) {
  const s = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  return s === "lan" || s === "public" || s === "both" ? s : null;
}
function normalizeQrScope(rawScope, rawQrText, rawLabel, rawSublabel) {
  const explicit = parseQrScope(rawScope);
  if (explicit) return explicit;
  return isWifiQrText(rawQrText) || looksLikeWifiLabel(rawLabel, rawSublabel) ? "lan" : "both";
}
function matchesSafeImageRef(v, dataRe, localRe) {
  if (typeof v !== "string") return false;
  const trimmed = v.trim();
  if (!trimmed || trimmed.length > TV_LIMITS.maxDataUrlBytes) return false;
  return dataRe.test(trimmed) || localRe.test(trimmed);
}
function isSafePublicTvImageRef(v) {
  return matchesSafeImageRef(v, SAFE_PUBLIC_DATA_IMAGE_RE, SAFE_PUBLIC_LOCAL_ASSET_RE) || isSafeMediaUrl(v);
}
function isSafePublicTvCardImageRef(v) {
  return matchesSafeImageRef(v, SAFE_PUBLIC_DATA_IMAGE_RE, SAFE_PUBLIC_LOCAL_ASSET_RE) || isSafeMediaImageUrl(v);
}
function isSafeQrText(v) {
  if (typeof v !== "string") return false;
  const cleaned = v.replace(INVISIBLE_FORMAT_RE, "").trim().slice(0, 500);
  if (!cleaned) return true;
  const collapsed = v.replace(INVISIBLE_OR_SPACE_RE, "");
  if (UNSAFE_URI_SCHEME_RE.test(collapsed)) return false;
  if (/:\/\//.test(collapsed) && (!HTTP_URL_RE.test(collapsed) || !HTTP_URL_RE.test(cleaned))) {
    return false;
  }
  return true;
}
var EDGE_INVISIBLE_OR_SPACE_RE = new RegExp(`^(?:${INVISIBLE_OR_SPACE_RE.source})+|(?:${INVISIBLE_OR_SPACE_RE.source})+$`, "g");
function sanitizeQrText(v) {
  if (typeof v !== "string" || !isSafeQrText(v)) return "";
  return v.replace(EDGE_INVISIBLE_OR_SPACE_RE, "").slice(0, 500);
}
function normalizeLang(v, fallback = "pl") {
  if (v === "pl" || v === "ua" || v === "en") return v;
  if (v === "uk") return "ua";
  return fallback;
}
function clampInt(v, min, max, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}
function cleanUniqueId(raw, used, prefix, maxLen = 48) {
  let id = typeof raw === "string" ? raw.trim().replace(/[^a-zA-Z0-9_-]/g, "").slice(0, maxLen) : "";
  if (!id || used.has(id)) {
    let n = used.size + 1;
    while (used.has(`${prefix}-${n}`.slice(0, maxLen))) n++;
    id = `${prefix}-${n}`.slice(0, maxLen);
  }
  used.add(id);
  return id;
}
var SLIDE_TAG_RE = /^[a-z0-9_-]{1,24}$/;
var TWITCH_HOSTS = /* @__PURE__ */ new Set(["twitch.tv", "www.twitch.tv", "m.twitch.tv", "player.twitch.tv"]);
var YOUTUBE_HOSTS = /* @__PURE__ */ new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be", "www.youtube-nocookie.com"]);
var TWITCH_CHANNEL_RE = /^[a-zA-Z0-9_]{1,32}$/;
var YOUTUBE_VIDEO_RE = /^[a-zA-Z0-9_-]{11}$/;
function cleanSlideTag(raw) {
  if (typeof raw !== "string") return "";
  const clean = raw.replace(INVISIBLE_FORMAT_RE, "").trim().toLowerCase();
  return SLIDE_TAG_RE.test(clean) ? clean : "";
}
function sanitizeSlideTags(raw) {
  if (!Array.isArray(raw)) return void 0;
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  for (const item of raw) {
    if (out.length >= 8) break;
    const tag = cleanSlideTag(item);
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    out.push(tag);
  }
  return out.length > 0 ? out : void 0;
}
function resolveStreamEmbedUrl(rawUrl, parentHost = "localhost", muted = true) {
  if (typeof rawUrl !== "string") return null;
  const cleaned = rawUrl.replace(INVISIBLE_FORMAT_RE, "").trim();
  if (!cleaned || cleaned.length > 300) return null;
  let parsed;
  try {
    parsed = new URL(cleaned);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) return null;
  const host = parsed.hostname.toLowerCase();
  if (TWITCH_HOSTS.has(host)) {
    let channel = "";
    if (host === "player.twitch.tv") {
      channel = (parsed.searchParams.get("channel") ?? "").trim();
    } else {
      const segs = parsed.pathname.split("/").filter(Boolean);
      if (segs.length === 1) channel = segs[0] ?? "";
    }
    if (!TWITCH_CHANNEL_RE.test(channel)) return null;
    const safeParent = /^[a-zA-Z0-9.-]{1,128}$/.test(parentHost) ? parentHost : "localhost";
    const embedUrl = `https://player.twitch.tv/?channel=${encodeURIComponent(channel)}&parent=${encodeURIComponent(safeParent)}&muted=${muted ? "true" : "false"}&autoplay=true`;
    return {
      provider: "twitch",
      embedUrl,
      label: `twitch.tv/${channel}`,
      canonicalUrl: `https://www.twitch.tv/${channel}`
    };
  }
  if (YOUTUBE_HOSTS.has(host)) {
    let videoId = "";
    if (host === "youtu.be") {
      videoId = parsed.pathname.split("/").filter(Boolean)[0] ?? "";
    } else {
      const segs = parsed.pathname.split("/").filter(Boolean);
      if (parsed.pathname === "/watch") {
        videoId = parsed.searchParams.get("v") ?? "";
      } else if ((segs[0] === "embed" || segs[0] === "live") && segs[1]) {
        videoId = segs[1];
      }
    }
    if (!YOUTUBE_VIDEO_RE.test(videoId)) return null;
    const embedUrl = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?autoplay=1&mute=${muted ? "1" : "0"}&rel=0&modestbranding=1`;
    return {
      provider: "youtube",
      embedUrl,
      label: `youtube.com/watch?v=${videoId}`,
      canonicalUrl: `https://www.youtube.com/watch?v=${videoId}`
    };
  }
  return null;
}
function sanitizeTvStreamUrl(raw) {
  if (typeof raw !== "string") return "";
  const cleaned = raw.replace(INVISIBLE_FORMAT_RE, "").trim();
  if (!cleaned || cleaned.length > 300) return "";
  const resolved = resolveStreamEmbedUrl(cleaned);
  return resolved ? resolved.canonicalUrl : "";
}
function sanitizeTimeHHMM(raw) {
  if (typeof raw !== "string") return void 0;
  const m = parseHHMM(raw);
  return m === null ? void 0 : formatHHMM(m);
}
function sanitizeDays(raw) {
  if (!Array.isArray(raw)) return void 0;
  const set = /* @__PURE__ */ new Set();
  for (const item of raw) {
    const n = Number(item);
    if (Number.isInteger(n) && n >= 0 && n <= 6) {
      set.add(n);
    }
  }
  return set.size > 0 ? [...set].sort((a, b) => a - b) : void 0;
}
function sanitizeFocus(raw) {
  if (raw === null || raw === void 0 || raw === "") return void 0;
  const n = Number(raw);
  if (!Number.isFinite(n)) return void 0;
  return Math.min(TV_LIMITS.maxFocus, Math.max(TV_LIMITS.minFocus, Math.round(n)));
}
function sanitizeZoom(raw) {
  if (raw === null || raw === void 0 || raw === "") return void 0;
  const n = Number(raw);
  if (!Number.isFinite(n)) return void 0;
  const clamped = Math.min(TV_LIMITS.maxZoom, Math.max(TV_LIMITS.minZoom, n));
  return Math.round(clamped * 100) / 100;
}
function sanitizeSeasonalTheme(raw) {
  return typeof raw === "string" && TV_SEASONAL_THEMES.includes(raw) ? raw : void 0;
}
function sanitizeGlobalSeasonalTheme(raw) {
  const theme = sanitizeSeasonalTheme(raw);
  return theme && theme !== "none" ? theme : void 0;
}
function sanitizeTvHud(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return void 0;
  const src = raw;
  return {
    showClock: src.showClock === true,
    showFreeCount: src.showFreeCount === true,
    showBusyCount: src.showBusyCount === true
  };
}
function sanitizeTicker(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return void 0;
  const rec = raw;
  const enabled = rec.enabled === true;
  const speed = clampInt(rec.speed, TV_LIMITS.minTickerSpeed, TV_LIMITS.maxTickerSpeed, TV_LIMITS.defaultTickerSpeed);
  const rawText = rec.text && typeof rec.text === "object" && !Array.isArray(rec.text) ? rec.text : {};
  const text = {};
  const cleanText2 = (v) => typeof v === "string" ? v.replace(INVISIBLE_FORMAT_RE, "").trim().slice(0, TV_LIMITS.maxTickerTextLen) : "";
  const pl = cleanText2(rawText.pl);
  const ua = cleanText2(rawText.ua ?? rawText.uk);
  const en = cleanText2(rawText.en);
  if (pl) text.pl = pl;
  if (ua) text.ua = ua;
  if (en) text.en = en;
  return { enabled, speed, text };
}
function toPublicTicker(ticker) {
  if (!ticker) return void 0;
  const text = {};
  for (const key of ["pl", "ua", "en"]) {
    const v = ticker.text[key];
    if (v && !isWifiQrText(v) && !looksLikeWifiLabel(v)) text[key] = v;
  }
  return { enabled: ticker.enabled, speed: ticker.speed, text };
}
function sanitizeAnnouncementOverlay(raw, publicOnly = false) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const rec = raw;
  const until = sanitizeTimestampIso(rec.until);
  if (!until) return null;
  const cleanAnnText = (v) => {
    if (typeof v !== "string") return "";
    if (publicOnly && isPublicWifiFreeText(v)) return "";
    return v.replace(INVISIBLE_FORMAT_RE, "").trim().slice(0, 500);
  };
  let text = null;
  if (typeof rec.text === "string") {
    const s = cleanAnnText(rec.text);
    if (s) text = s;
  } else if (rec.text && typeof rec.text === "object" && !Array.isArray(rec.text)) {
    const obj = rec.text;
    const pl = cleanAnnText(obj.pl);
    const ua = cleanAnnText(obj.ua ?? obj.uk);
    const en = cleanAnnText(obj.en);
    if (pl || ua || en) {
      text = {
        ...pl ? { pl } : {},
        ...ua ? { ua } : {},
        ...en ? { en } : {}
      };
    }
  }
  if (!text) return null;
  const screens = [];
  if (Array.isArray(rec.screens)) {
    const seen = /* @__PURE__ */ new Set();
    for (const item of rec.screens) {
      if (screens.length >= TV_LIMITS.maxScreens) break;
      if (typeof item !== "string") continue;
      const cleanId2 = item.trim();
      if (!TV_SCREEN_ID_RE.test(cleanId2) || seen.has(cleanId2)) continue;
      seen.add(cleanId2);
      screens.push(cleanId2);
    }
  }
  const severity = rec.severity === "info" || rec.severity === "warn" || rec.severity === "urgent" ? rec.severity : "urgent";
  return {
    text,
    until,
    ...screens.length > 0 ? { screens } : {},
    severity
  };
}
function resolveActiveAnnouncement(announcement, screenId, now = /* @__PURE__ */ new Date()) {
  const clean = sanitizeAnnouncementOverlay(announcement);
  if (!clean) return null;
  const nowMs = now instanceof Date ? now.getTime() : typeof now === "number" ? now : Date.parse(String(now));
  const untilMs = Date.parse(clean.until);
  if (!Number.isFinite(nowMs) || !Number.isFinite(untilMs) || untilMs <= nowMs) return null;
  const cleanScreen = sanitizeTvScreenId(screenId);
  if (clean.screens && clean.screens.length > 0 && !clean.screens.includes(cleanScreen)) return null;
  return clean;
}
function sanitizeAnnouncementTemplates(raw) {
  if (!Array.isArray(raw)) return [...TV_DEFAULT_ANNOUNCEMENT_TEMPLATES];
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  for (const item of raw) {
    if (out.length >= 20) break;
    if (typeof item !== "string") continue;
    const clean = item.replace(INVISIBLE_FORMAT_RE, "").trim().slice(0, 200);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}
function sanitizeScreenSchedule(raw, validSceneIds) {
  if (!Array.isArray(raw) || raw.length === 0) return void 0;
  const rules = [];
  for (const item of raw) {
    if (rules.length >= TV_LIMITS.maxScheduleRules) break;
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item;
    const from = sanitizeTimeHHMM(rec.from);
    const to = sanitizeTimeHHMM(rec.to);
    const sceneId = typeof rec.sceneId === "string" ? rec.sceneId.trim() : "";
    if (!from || !to || !validSceneIds.has(sceneId)) continue;
    const days = sanitizeDays(rec.days) ?? [];
    rules.push({ days, from, to, sceneId });
  }
  return rules.length > 0 ? rules : void 0;
}
function sanitizeSlides(rawSlides, defaultSlideDurationSec, isValidImage) {
  const slideIds = /* @__PURE__ */ new Set();
  const slides = [];
  for (const item of rawSlides) {
    if (slides.length >= TV_LIMITS.maxSlides) break;
    if (!item || typeof item !== "object") continue;
    const s = item;
    const imageDataUrl = isValidImage(s.imageDataUrl) ? s.imageDataUrl.trim() : "";
    const mode = s.mode === "with_text" ? "with_text" : "image_only";
    const title = typeof s.title === "string" ? s.title.trim().slice(0, 120) : "";
    const subtitle = typeof s.subtitle === "string" ? s.subtitle.trim().slice(0, 220) : "";
    const durationSec = s.durationSec != null && s.durationSec !== "" ? clampInt(s.durationSec, TV_LIMITS.minDurationSec, TV_LIMITS.maxDurationSec, defaultSlideDurationSec) : void 0;
    const startAt = sanitizeTimestampIso(s.startAt);
    const endAt = sanitizeTimestampIso(s.endAt);
    const days = sanitizeDays(s.days);
    const timeFrom = sanitizeTimeHHMM(s.timeFrom);
    const timeTo = sanitizeTimeHHMM(s.timeTo);
    const tags = sanitizeSlideTags(s.tags);
    const focusX = sanitizeFocus(s.focusX);
    const focusY = sanitizeFocus(s.focusY);
    const zoom = sanitizeZoom(s.zoom);
    slides.push({
      id: cleanUniqueId(s.id, slideIds, "slide"),
      enabled: s.enabled !== false,
      imageDataUrl,
      mode,
      ...title ? { title } : {},
      ...subtitle ? { subtitle } : {},
      ...durationSec !== void 0 ? { durationSec } : {},
      ...startAt !== null ? { startAt } : {},
      ...endAt !== null ? { endAt } : {},
      ...days ? { days } : {},
      ...timeFrom ? { timeFrom } : {},
      ...timeTo ? { timeTo } : {},
      ...tags ? { tags } : {},
      ...focusX !== void 0 ? { focusX } : {},
      ...focusY !== void 0 ? { focusY } : {},
      ...zoom !== void 0 ? { zoom } : {}
    });
  }
  return slides;
}
function sanitizeQrCards(rawCards, options) {
  const cardIds = /* @__PURE__ */ new Set();
  const qrCards = [];
  for (const item of rawCards) {
    if (qrCards.length >= TV_LIMITS.maxQrCards) break;
    if (!item || typeof item !== "object") continue;
    const c = item;
    const label = typeof c.label === "string" ? c.label.trim().slice(0, 40) : "";
    const sublabel = typeof c.sublabel === "string" ? c.sublabel.trim().slice(0, 60) : "";
    const qrSource = c.qrSource === "upload" ? "upload" : "generate";
    const rawQrText = typeof c.qrText === "string" ? c.qrText : "";
    const qrText = options.publicOnly ? sanitizeQrText(c.qrText) : rawQrText.trim().slice(0, 500);
    const scope = normalizeQrScope(c.scope, c.qrText, c.label, c.sublabel);
    if (options.publicOnly && (c.enabled === false || scope === "lan" || isWifiQrText(rawQrText) || isWifiQrText(label) || isWifiQrText(sublabel))) {
      continue;
    }
    const qrImageDataUrl = options.isValidImage(c.qrImageDataUrl) ? c.qrImageDataUrl.trim() : void 0;
    const bgType = c.bgType === "image" ? "image" : "color";
    const bgColorRaw = typeof c.bgColor === "string" ? c.bgColor.trim() : "";
    const bgColor = HEX_COLOR_RE.test(bgColorRaw) ? bgColorRaw.toLowerCase() : "#161b26";
    const bgImageDataUrl = options.isValidImage(c.bgImageDataUrl) ? c.bgImageDataUrl.trim() : void 0;
    qrCards.push({
      id: cleanUniqueId(c.id, cardIds, "qr"),
      enabled: c.enabled !== false,
      label,
      ...sublabel ? { sublabel } : {},
      qrSource,
      ...qrText ? { qrText } : {},
      ...qrImageDataUrl ? { qrImageDataUrl } : {},
      bgType,
      bgColor,
      ...bgImageDataUrl ? { bgImageDataUrl } : {},
      scope
    });
  }
  return qrCards;
}
function isValidTvScreenId(raw) {
  if (typeof raw !== "string") return false;
  return TV_SCREEN_ID_RE.test(raw.trim());
}
function sanitizeTvScreenId(raw, fallback = DEFAULT_TV_SCREEN_ID) {
  if (typeof raw !== "string") return fallback;
  const trimmed = raw.trim();
  return TV_SCREEN_ID_RE.test(trimmed) ? trimmed : fallback;
}
function defaultTvScenes() {
  return [{ id: DEFAULT_TV_SCENE_ID, name: "Map + Promo", type: "map_promo" }];
}
function isPublicWifiFreeText(raw) {
  return isWifiQrText(raw) || looksLikeWifiLabel(raw);
}
function sanitizeSceneOptions(type, rawOpts, publicOnly = false) {
  if (!rawOpts || typeof rawOpts !== "object" || Array.isArray(rawOpts)) return void 0;
  const src = rawOpts;
  const out = {};
  if (type === "stream") {
    const streamUrl = sanitizeTvStreamUrl(src.streamUrl);
    if (streamUrl) out.streamUrl = streamUrl;
    if (typeof src.muted === "boolean") out.muted = src.muted;
  } else if (type === "announcement") {
    const rawTitle = typeof src.title === "string" ? src.title : "";
    const rawBody = typeof src.body === "string" ? src.body : "";
    const title = publicOnly && isPublicWifiFreeText(rawTitle) ? "" : rawTitle.replace(INVISIBLE_FORMAT_RE, "").trim().slice(0, 120);
    const body = publicOnly && isPublicWifiFreeText(rawBody) ? "" : rawBody.replace(INVISIBLE_FORMAT_RE, "").trim().slice(0, 600);
    const severity = src.severity === "info" || src.severity === "warn" || src.severity === "urgent" ? src.severity : void 0;
    if (title) out.title = title;
    if (body) out.body = body;
    if (severity) out.severity = severity;
  } else if (type === "night") {
    if (src.dimOpacity != null && src.dimOpacity !== "") {
      const dim = Number(src.dimOpacity);
      if (Number.isFinite(dim)) {
        out.dimOpacity = Math.round(Math.min(0.9, Math.max(0, dim)) * 100) / 100;
      }
    }
    const slideTag = cleanSlideTag(src.slideTag);
    if (slideTag) out.slideTag = slideTag;
  } else if (type === "prices") {
    if (typeof src.showPackages === "boolean") out.showPackages = src.showPackages;
  } else if (type === "promo_full") {
    if (typeof src.showClock === "boolean") out.showClock = src.showClock;
  } else if (type === "map_promo" || type === "map_only") {
    if (typeof src.largeCounters === "boolean") out.largeCounters = src.largeCounters;
  } else if (type === "tournament") {
    const tid = typeof src.tournamentId === "string" ? src.tournamentId.replace(INVISIBLE_FORMAT_RE, "").trim().slice(0, 48) : "";
    if (tid) out.tournamentId = tid;
  }
  return Object.keys(out).length > 0 ? out : void 0;
}
function sanitizeScenes(rawScenes, publicOnly = false) {
  if (!Array.isArray(rawScenes) || rawScenes.length === 0) return defaultTvScenes();
  const usedIds = /* @__PURE__ */ new Set();
  const scenes = [];
  for (const item of rawScenes) {
    if (scenes.length >= TV_LIMITS.maxScenes) break;
    if (!item || typeof item !== "object") continue;
    const rec = item;
    const rawType = rec.type;
    if (typeof rawType !== "string" || !TV_SCENE_TYPES.includes(rawType)) continue;
    const type = rawType;
    const id = cleanUniqueId(rec.id, usedIds, type, 32);
    const nameRaw = typeof rec.name === "string" ? rec.name.replace(INVISIBLE_FORMAT_RE, "").trim().slice(0, 60) : "";
    const name = nameRaw || id;
    const options = sanitizeSceneOptions(type, rec.options, publicOnly);
    scenes.push({
      id,
      name,
      type,
      ...options ? { options } : {}
    });
  }
  return scenes.length > 0 ? scenes : defaultTvScenes();
}
function sanitizeScreens(rawScreens, validSceneIds, fallbackSceneId) {
  if (!Array.isArray(rawScreens)) return [];
  const used = /* @__PURE__ */ new Set();
  const screens = [];
  for (const item of rawScreens) {
    if (screens.length >= TV_LIMITS.maxScreens) break;
    if (!item || typeof item !== "object") continue;
    const rec = item;
    if (!isValidTvScreenId(rec.id)) continue;
    const id = rec.id.trim();
    if (used.has(id)) continue;
    used.add(id);
    const name = typeof rec.name === "string" ? rec.name.replace(INVISIBLE_FORMAT_RE, "").trim().slice(0, 60) : "";
    const rawSceneId = typeof rec.sceneId === "string" ? rec.sceneId.trim() : "";
    const sceneId = validSceneIds.has(rawSceneId) ? rawSceneId : fallbackSceneId;
    const schedule = sanitizeScreenSchedule(rec.schedule, validSceneIds);
    const seasonalTheme = sanitizeSeasonalTheme(rec.seasonalTheme);
    screens.push({
      id,
      name,
      sceneId,
      ...schedule ? { schedule } : {},
      ...seasonalTheme ? { seasonalTheme } : {}
    });
  }
  return screens;
}
function defaultPublicTvConfig() {
  return {
    schemaVersion: TV_SCHEMA_VERSION,
    updatedAt: 0,
    lang: "pl",
    defaultSlideDurationSec: TV_LIMITS.defaultDurationSec,
    slides: [],
    qrCards: [],
    scenes: defaultTvScenes().map(({ name: _name, ...rest }) => rest),
    screens: []
  };
}
function validatePublicTvPayload(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { code: "bad_payload", message: "Invalid payload", status: 400 };
  }
  const src = raw;
  if (src.schemaVersion !== void 0 && (typeof src.schemaVersion !== "number" || !SUPPORTED_TV_SCHEMA_VERSIONS.includes(src.schemaVersion))) {
    return { code: "bad_schema_version", message: "Unsupported TV schema version", status: 400 };
  }
  for (const item of (Array.isArray(src.slides) ? src.slides : []).slice(0, 64)) {
    if (!item || typeof item !== "object") continue;
    const s = item;
    if (typeof s.imageDataUrl === "string" && s.imageDataUrl.trim() && !isSafePublicTvImageRef(s.imageDataUrl)) {
      return { code: "bad_image", message: "Unsupported image format", status: 400 };
    }
  }
  for (const item of (Array.isArray(src.qrCards) ? src.qrCards : []).slice(0, 64)) {
    if (!item || typeof item !== "object") continue;
    const c = item;
    for (const field of [c.qrImageDataUrl, c.bgImageDataUrl]) {
      if (typeof field === "string" && field.trim() && !isSafePublicTvCardImageRef(field)) {
        return { code: "bad_image", message: "Unsupported image format", status: 400 };
      }
    }
    if (typeof c.qrText === "string" && c.qrText.trim() && !isSafeQrText(c.qrText)) {
      return { code: "bad_qr_text", message: "Unsafe QR text", status: 400 };
    }
    if (typeof c.bgColor === "string" && c.bgColor.trim() && !HEX_COLOR_RE.test(c.bgColor.trim())) {
      return { code: "bad_color", message: "Invalid color format", status: 400 };
    }
  }
  return null;
}
function sanitizePublicTvConfig(raw, fallbackUpdatedAt) {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const updatedAtRaw = Number(src.updatedAt);
  const updatedAt = Number.isFinite(updatedAtRaw) && updatedAtRaw > 0 ? Math.floor(updatedAtRaw) : fallbackUpdatedAt !== void 0 ? fallbackUpdatedAt : Date.now();
  const lang = normalizeLang(src.lang, "pl");
  const defaultSlideDurationSec = clampInt(
    src.defaultSlideDurationSec,
    TV_LIMITS.minDurationSec,
    TV_LIMITS.maxDurationSec,
    TV_LIMITS.defaultDurationSec
  );
  const slides = sanitizeSlides(
    Array.isArray(src.slides) ? src.slides : [],
    defaultSlideDurationSec,
    isSafePublicTvImageRef
  ).filter((s) => s.enabled).map(({ title, subtitle, ...rest }) => ({
    ...rest,
    ...title && !isWifiQrText(title) ? { title } : {},
    ...subtitle && !isWifiQrText(subtitle) ? { subtitle } : {}
  }));
  const qrCards = sanitizeQrCards(
    Array.isArray(src.qrCards) ? src.qrCards : [],
    { isValidImage: isSafePublicTvCardImageRef, publicOnly: true }
  );
  const scenes = sanitizeScenes(src.scenes, true);
  const validSceneIds = new Set(scenes.map((s) => s.id));
  const fallbackSceneId = scenes[0]?.id ?? DEFAULT_TV_SCENE_ID;
  const screens = sanitizeScreens(src.screens, validSceneIds, fallbackSceneId).map(
    ({ id, sceneId, schedule, seasonalTheme: screenTheme }) => ({
      id,
      sceneId,
      ...schedule ? { schedule } : {},
      ...screenTheme ? { seasonalTheme: screenTheme } : {}
    })
  );
  const referencedSceneIds = /* @__PURE__ */ new Set([fallbackSceneId]);
  for (const scr of screens) {
    referencedSceneIds.add(scr.sceneId);
    for (const rule of scr.schedule ?? []) {
      referencedSceneIds.add(rule.sceneId);
    }
  }
  const publicScenes = scenes.filter((s) => referencedSceneIds.has(s.id)).map(({ name: _name, ...rest }) => rest);
  const seasonalTheme = sanitizeGlobalSeasonalTheme(src.seasonalTheme);
  const hud = sanitizeTvHud(src.hud);
  const ticker = toPublicTicker(sanitizeTicker(src.ticker));
  const announcement = sanitizeAnnouncementOverlay(src.announcement, true);
  const activeTournament = toPublicTournament(src.activeTournament);
  return {
    schemaVersion: TV_SCHEMA_VERSION,
    updatedAt,
    lang,
    defaultSlideDurationSec,
    ...seasonalTheme ? { seasonalTheme } : {},
    ...hud ? { hud } : {},
    ...ticker ? { ticker } : {},
    ...announcement ? { announcement } : {},
    ...activeTournament ? { activeTournament } : {},
    slides,
    qrCards,
    scenes: publicScenes,
    screens
  };
}
var WEEKDAY_MAP = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6
};
function getWallClockInTz(nowMs, tz) {
  const d = new Date(nowMs);
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23"
    }).formatToParts(d);
    const get = (type) => parts.find((p) => p.type === type)?.value ?? "";
    const day = WEEKDAY_MAP[get("weekday")] ?? d.getUTCDay();
    let hour = Number(get("hour"));
    if (hour === 24) hour = 0;
    const min = Number(get("minute"));
    const minute = (Number.isFinite(hour) ? hour : 0) * 60 + (Number.isFinite(min) ? min : 0);
    return { day, prevDay: (day + 6) % 7, minute };
  } catch {
    return tz === WARSAW_TIMEZONE ? { day: d.getUTCDay(), prevDay: (d.getUTCDay() + 6) % 7, minute: d.getUTCHours() * 60 + d.getUTCMinutes() } : getWallClockInTz(nowMs, WARSAW_TIMEZONE);
  }
}
function getClubDateInTz(nowMs, tz) {
  const d = new Date(nowMs);
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "numeric", day: "numeric" }).formatToParts(d);
    const get = (type) => Number(parts.find((p) => p.type === type)?.value);
    const year = get("year");
    const month = get("month");
    const day = get("day");
    if ([year, month, day].every(Number.isFinite)) return { year, month, day };
  } catch {
    if (tz !== WARSAW_TIMEZONE) return getClubDateInTz(nowMs, WARSAW_TIMEZONE);
  }
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}
function westernEaster(year) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return { month: Math.floor(n / 31), day: n % 31 + 1 };
}
function orthodoxEaster(year) {
  const a = year % 4;
  const b = year % 7;
  const c = year % 19;
  const d = (19 * c + 15) % 30;
  const e = (2 * a + 4 * b - d + 34) % 7;
  const n = d + e + 114;
  const julian = Date.UTC(year, Math.floor(n / 31) - 1, n % 31 + 1);
  const g = new Date(julian + 13 * 864e5);
  return { month: g.getUTCMonth() + 1, day: g.getUTCDate() };
}
function daysFromEaster(date, sunday) {
  return Math.round((Date.UTC(date.year, date.month - 1, date.day) - Date.UTC(date.year, sunday.month - 1, sunday.day)) / 864e5);
}
function autoSeasonalTheme(now = /* @__PURE__ */ new Date(), tz = WARSAW_TIMEZONE) {
  const date = getClubDateInTz(toNowMs(now), tz || WARSAW_TIMEZONE);
  const { month: m, day: d } = date;
  const md = m * 100 + d;
  if (md >= 1230 || md <= 102) return "newyear";
  if (md >= 1218 && md <= 1229) return "christmas";
  if (md >= 212 && md <= 214) return "valentine";
  if (md === 307 || md === 308) return "womensday";
  for (const sunday of [westernEaster(date.year), orthodoxEaster(date.year)]) {
    const diff = daysFromEaster(date, sunday);
    if (diff >= -3 && diff <= 1) return "easter";
  }
  if (md === 502 || md === 503 || md === 1110 || md === 1111) return "poland";
  if (md === 823 || md === 824) return "ukraine";
  if (md === 601) return "balloons";
  if (md >= 1025 && md <= 1031) return "halloween";
  if (m === 12 || m <= 2) return "snow";
  if (m <= 5) return "spring";
  if (m <= 8) return "summer";
  return "autumn";
}
function matchesDayTimeWindow(days, fromStr, toStr, day, prevDay, minute) {
  const fromMin = parseHHMM(fromStr);
  const toMin = parseHHMM(toStr);
  if (fromMin === null || toMin === null) return false;
  const onDay = (d) => !days || days.length === 0 || days.includes(d);
  if (fromMin < toMin) return onDay(day) && minute >= fromMin && minute < toMin;
  if (fromMin === toMin) return onDay(day);
  return onDay(day) && minute >= fromMin || onDay(prevDay) && minute < toMin;
}
function parseSlideBoundMs(raw) {
  const iso = sanitizeTimestampIso(raw);
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}
function toNowMs(now) {
  const ms = now instanceof Date ? now.getTime() : typeof now === "number" ? now : Date.parse(String(now));
  return Number.isFinite(ms) ? ms : Date.now();
}
function isSlideInDateWindow(slide, nowMs) {
  const start = parseSlideBoundMs(slide?.startAt);
  const end = parseSlideBoundMs(slide?.endAt);
  if (start !== null && nowMs < start) return false;
  if (end !== null && nowMs >= end) return false;
  return true;
}
function isSlideActiveAt(slide, now = Date.now(), tz = WARSAW_TIMEZONE) {
  if (!slide || typeof slide !== "object") return false;
  const nowMs = toNowMs(now);
  if (!isSlideInDateWindow(slide, nowMs)) return false;
  const days = sanitizeDays(slide.days);
  const timeFrom = sanitizeTimeHHMM(slide.timeFrom);
  const timeTo = sanitizeTimeHHMM(slide.timeTo);
  if (!days && !timeFrom && !timeTo) return true;
  const { day, prevDay, minute } = getWallClockInTz(nowMs, tz || WARSAW_TIMEZONE);
  if (timeFrom && timeTo) return matchesDayTimeWindow(days, timeFrom, timeTo, day, prevDay, minute);
  if (days && !days.includes(day)) return false;
  if (timeFrom) return minute >= (parseHHMM(timeFrom) ?? 0);
  if (timeTo) return minute < (parseHHMM(timeTo) ?? 0);
  return true;
}
function isSlideExpired(slide, now = /* @__PURE__ */ new Date()) {
  const endMs = parseSlideBoundMs(slide?.endAt);
  if (endMs === null) return false;
  return endMs <= toNowMs(now);
}
var UTM_PARAMS = [
  ["utm_source", "tv"],
  ["utm_medium", "screen"]
];
function appendTvQrUtm(qrText, screenId, siteUrl) {
  if (typeof qrText !== "string") return "";
  const trimmed = qrText.trim();
  if (!trimmed || !HTTP_URL_RE.test(trimmed) || isWifiQrText(trimmed)) return trimmed;
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return trimmed;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return trimmed;
  if (!siteUrl || !siteUrl.trim()) return trimmed;
  try {
    const site = siteUrl.trim();
    const siteOrigin = new URL(site.includes("://") ? site : `https://${site}`);
    const normHost = (h) => h.replace(/^www\./i, "").toLowerCase();
    if (normHost(parsed.hostname) !== normHost(siteOrigin.hostname)) return trimmed;
  } catch {
    return trimmed;
  }
  const existing = new Set([...parsed.searchParams.keys()].map((k) => k.toLowerCase()));
  for (const [key, value] of UTM_PARAMS) {
    if (!existing.has(key)) parsed.searchParams.append(key, value);
  }
  if (!existing.has("utm_campaign")) parsed.searchParams.append("utm_campaign", sanitizeTvScreenId(screenId));
  return parsed.toString();
}
function selectSceneSlides(slides, scene, now = /* @__PURE__ */ new Date(), tz = WARSAW_TIMEZONE) {
  const nowMs = toNowMs(now);
  const nightTag = scene.type === "night" ? scene.options?.slideTag?.trim().toLowerCase() || "night" : "";
  const list = Array.isArray(slides) ? slides : [];
  return list.filter((s) => {
    if (!s || s.enabled === false || !s.imageDataUrl) return false;
    if (!isSlideActiveAt(s, nowMs, tz)) return false;
    if (!nightTag) return true;
    const tags = Array.isArray(s.tags) ? s.tags.map((t) => String(t).trim().toLowerCase()) : [];
    return tags.includes(nightTag);
  });
}
function resolveScreenState(config, screenId, now = /* @__PURE__ */ new Date(), tz = WARSAW_TIMEZONE) {
  const cleanId2 = sanitizeTvScreenId(screenId);
  const nowMs = toNowMs(now);
  const { day, prevDay, minute } = getWallClockInTz(nowMs, tz || WARSAW_TIMEZONE);
  const rawScenes = Array.isArray(config?.scenes) ? config.scenes : [];
  const validScenes = rawScenes.filter(
    (sc) => Boolean(sc && typeof sc.id === "string" && TV_SCENE_TYPES.includes(sc.type))
  );
  const scenes = validScenes.length > 0 ? validScenes : defaultTvScenes();
  const sceneById = new Map(scenes.map((sc) => [sc.id, sc]));
  const screens = Array.isArray(config?.screens) ? config.screens : [];
  const screenRec = screens.find((s) => s && s.id === cleanId2);
  let matchedRule = null;
  let activeScene;
  for (const rule of Array.isArray(screenRec?.schedule) ? screenRec.schedule : []) {
    if (!rule || typeof rule !== "object") continue;
    const candidate = sceneById.get(rule.sceneId);
    if (!candidate) continue;
    if (matchesDayTimeWindow(sanitizeDays(rule.days), rule.from, rule.to, day, prevDay, minute)) {
      matchedRule = rule;
      activeScene = candidate;
      break;
    }
  }
  if (!activeScene && screenRec?.sceneId) activeScene = sceneById.get(screenRec.sceneId);
  if (!activeScene) activeScene = scenes[0];
  const chosen = sanitizeSeasonalTheme(screenRec?.seasonalTheme) ?? sanitizeSeasonalTheme(config?.seasonalTheme) ?? "none";
  const theme = chosen === "auto" ? autoSeasonalTheme(nowMs, tz) : chosen;
  return {
    screenId: cleanId2,
    scene: activeScene,
    matchedRule,
    slides: selectSceneSlides(config?.slides, activeScene, nowMs, tz),
    seasonalTheme: theme
  };
}
export {
  BYE_PARTICIPANT,
  DEFAULT_TV_SCENE_ID,
  DEFAULT_TV_SCREEN_ID,
  SUPPORTED_BRACKET_SIZES,
  SUPPORTED_TV_SCHEMA_VERSIONS,
  TV_DEFAULT_ANNOUNCEMENT_TEMPLATES,
  TV_LIMITS,
  TV_PUBLIC_MAX_BODY_BYTES,
  TV_SCENE_TYPES,
  TV_SCHEMA_VERSION,
  TV_SCREEN_ID_RE,
  TV_SEASONAL_THEMES,
  advanceBracketMatch,
  appendTvQrUtm,
  computeTournamentStandings,
  defaultPublicTvConfig,
  defaultTvScenes,
  findNextTournamentMatch,
  generateSingleEliminationBracket,
  generateTableMatches,
  isSafePublicTvImageRef,
  isSafeQrText,
  isSlideExpired,
  isValidTvScreenId,
  isWifiQrText,
  resolveActiveAnnouncement,
  resolveBracketSize,
  resolveScreenState,
  resolveStreamEmbedUrl,
  sanitizeAnnouncementOverlay,
  sanitizeAnnouncementTemplates,
  sanitizePublicTvConfig,
  sanitizeQrText,
  sanitizeScenes,
  sanitizeTournament,
  sanitizeTvScreenId,
  sanitizeTvStreamUrl,
  toPublicTournament,
  validatePublicTvPayload
};
