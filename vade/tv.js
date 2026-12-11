"use strict";
(() => {
  // ../protocol/src/media.ts
  var MEDIA_MAX_IMAGE_BYTES = 2 * 1024 * 1024;
  var MEDIA_MAX_VIDEO_BYTES = 30 * 1024 * 1024;

  // ../protocol/src/schedule.ts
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

  // ../protocol/src/tournament.ts
  var BYE_PARTICIPANT = "BYE";
  var CONTROL_RE = /[\u0000-\u001f\u007f\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;
  function cleanText(raw, maxLen) {
    if (typeof raw !== "string") return "";
    return raw.replace(CONTROL_RE, "").trim().slice(0, maxLen);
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

  // ../protocol/src/tv.ts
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
  var EDGE_INVISIBLE_OR_SPACE_RE = new RegExp(`^(?:${INVISIBLE_OR_SPACE_RE.source})+|(?:${INVISIBLE_OR_SPACE_RE.source})+$`, "g");
  var TWITCH_HOSTS = /* @__PURE__ */ new Set(["twitch.tv", "www.twitch.tv", "m.twitch.tv", "player.twitch.tv"]);
  var YOUTUBE_HOSTS = /* @__PURE__ */ new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be", "www.youtube-nocookie.com"]);
  var TWITCH_CHANNEL_RE = /^[a-zA-Z0-9_]{1,32}$/;
  var YOUTUBE_VIDEO_RE = /^[a-zA-Z0-9_-]{11}$/;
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
  function sanitizeSeasonalTheme(raw) {
    return typeof raw === "string" && TV_SEASONAL_THEMES.includes(raw) ? raw : void 0;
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
  function resolveTvHud(config, scene) {
    const hud = sanitizeTvHud(config?.hud);
    if (hud) return { clock: hud.showClock, free: hud.showFreeCount, busy: hud.showBusyCount };
    const legacyCounters = scene?.options?.largeCounters === true;
    return { clock: false, free: legacyCounters, busy: legacyCounters };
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
        const cleanId = item.trim();
        if (!TV_SCREEN_ID_RE.test(cleanId) || seen.has(cleanId)) continue;
        seen.add(cleanId);
        screens.push(cleanId);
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
    const cleanId = sanitizeTvScreenId(screenId);
    const nowMs = toNowMs(now);
    const { day, prevDay, minute } = getWallClockInTz(nowMs, tz || WARSAW_TIMEZONE);
    const rawScenes = Array.isArray(config?.scenes) ? config.scenes : [];
    const validScenes = rawScenes.filter(
      (sc) => Boolean(sc && typeof sc.id === "string" && TV_SCENE_TYPES.includes(sc.type))
    );
    const scenes = validScenes.length > 0 ? validScenes : defaultTvScenes();
    const sceneById = new Map(scenes.map((sc) => [sc.id, sc]));
    const screens = Array.isArray(config?.screens) ? config.screens : [];
    const screenRec = screens.find((s) => s && s.id === cleanId);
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
      screenId: cleanId,
      scene: activeScene,
      matchedRule,
      slides: selectSceneSlides(config?.slides, activeScene, nowMs, tz),
      seasonalTheme: theme
    };
  }

  // src/config.ts
  var KIOSK_VERSION = "0.1.0";
  var KIOSK_BUILD = "6e1cbf26cafc";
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
  function resolvePreviewSceneId(search) {
    if (!search) return null;
    try {
      const raw = new URLSearchParams(search).get("scene");
      if (!raw) return null;
      const trimmed = raw.trim();
      return /^[a-zA-Z0-9_-]{1,32}$/.test(trimmed) ? trimmed : null;
    } catch {
      return null;
    }
  }
  function resolvePreviewAt(search) {
    if (!search) return null;
    try {
      const raw = new URLSearchParams(search).get("at");
      if (!raw) return null;
      const ms = Date.parse(raw.trim());
      return Number.isFinite(ms) ? new Date(ms) : null;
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
    const locOrigin = mode === "site" && typeof location !== "undefined" && typeof location.origin === "string" && location.origin !== "null" ? location.origin : "";
    const siteUrl = nonEmptyUrl(raw.siteUrl, nonEmptyUrl(siteCfg.site?.url, locOrigin));
    const statusUrl = nonEmptyUrl(raw.statusUrl, nonEmptyUrl(siteCfg.availability?.endpoint, "/api/status"));
    const configUrl = nonEmptyUrl(raw.configUrl, "/api/tv-config");
    const layoutUrl = nonEmptyUrl(raw.layoutUrl, "/api/map-layout");
    const contentUrl = nonEmptyUrl(raw.contentUrl, "/api/site-content");
    const contentDefaultUrl = nonEmptyUrl(raw.contentDefaultUrl, "content.default.json");
    const tournamentUrl = nonEmptyUrl(raw.tournamentUrl, "/api/tournament");
    const eventsUrl = nonEmptyUrl(raw.eventsUrl, "/api/events");
    const helloUrl = nonEmptyUrl(raw.helloUrl, "/api/tv-hello");
    const heartbeatUrl = nonEmptyUrl(raw.heartbeatUrl, "/api/tv-heartbeat");
    const qrUrl = nonEmptyUrl(raw.qrUrl, "/api/qr");
    const pollIntervalMs = positiveMs(raw.pollIntervalMs, mode === "lan" ? 15e3 : 3e4);
    const configPollIntervalMs = positiveMs(raw.configPollIntervalMs, 3e4);
    const heartbeatIntervalMs = positiveMs(raw.heartbeatIntervalMs, 6e4);
    return {
      mode,
      siteUrl,
      statusUrl,
      configUrl,
      layoutUrl,
      contentUrl,
      contentDefaultUrl,
      tournamentUrl,
      eventsUrl,
      helloUrl,
      heartbeatUrl,
      qrUrl,
      pollIntervalMs,
      configPollIntervalMs,
      heartbeatIntervalMs
    };
  }

  // src/effects/seasonalCanvas.ts
  var FPS_STOP = 20;
  var FPS_LIGHTEN = 26;
  var WARMUP_MS = 1500;
  var LOW_FPS_WINDOWS_TO_STOP = 3;
  var MAX_SHORT_LIVED = 160;
  var TAU = Math.PI * 2;
  var rand = (a, b) => a + Math.random() * (b - a);
  var pick = (xs) => xs[Math.floor(Math.random() * xs.length)];
  var rgba = (rgb, a) => `rgba(${rgb}, ${Math.max(0, Math.min(1, a)).toFixed(3)})`;
  function blank() {
    return { x: 0, y: 0, vx: 0, vy: 0, r: 1, rot: 0, vr: 0, phase: 0, sway: 0, alpha: 1, color: "255, 255, 255", color2: "255, 255, 255", kind: 0, life: Infinity, maxLife: Infinity, gravity: 0 };
  }
  function fall(p, w, h, initial, vy, size) {
    p.r = rand(size[0], size[1]);
    p.x = rand(0, w);
    p.y = initial ? rand(0, h) : rand(-60, -p.r * 2);
    p.vy = rand(vy[0], vy[1]);
    p.vx = rand(-12, 12);
    p.phase = rand(0, TAU);
    p.rot = rand(0, TAU);
    p.life = Infinity;
  }
  function rise(p, w, h, initial, vy, size) {
    p.r = rand(size[0], size[1]);
    p.x = rand(0, w);
    p.y = initial ? rand(0, h) : h + rand(p.r * 2, 80);
    p.vy = -rand(vy[0], vy[1]);
    p.vx = rand(-8, 8);
    p.phase = rand(0, TAU);
    p.rot = 0;
    p.life = Infinity;
  }
  function circle(c, x, y, r) {
    c.beginPath();
    c.arc(x, y, r, 0, TAU);
    c.fill();
  }
  function star(c, r, points = 5, inner = 0.45) {
    c.beginPath();
    for (let i = 0; i < points * 2; i++) {
      const rr = i % 2 === 0 ? r : r * inner;
      const a = i * Math.PI / points - Math.PI / 2;
      if (i === 0) c.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
      else c.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
    }
    c.closePath();
    c.fill();
  }
  function heart(c, s) {
    c.beginPath();
    c.moveTo(0, s * 0.7);
    c.bezierCurveTo(-s * 1.2, -s * 0.1, -s * 0.6, -s * 1, 0, -s * 0.35);
    c.bezierCurveTo(s * 0.6, -s * 1, s * 1.2, -s * 0.1, 0, s * 0.7);
    c.closePath();
    c.fill();
  }
  function petal(c, r, width = 0.9) {
    c.beginPath();
    c.moveTo(0, -r);
    c.quadraticCurveTo(r * width, -r * 0.2, 0, r);
    c.quadraticCurveTo(-r * width, -r * 0.2, 0, -r);
    c.closePath();
    c.fill();
  }
  function snowflake(c, r) {
    c.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = i * Math.PI / 3;
      c.moveTo(0, 0);
      c.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    c.stroke();
  }
  var SNOW = {
    count: 70,
    spawn(p, w, h, initial) {
      fall(p, w, h, initial, [26, 70], [1.6, 4.2]);
      p.sway = 14;
      p.alpha = rand(0.35, 0.85);
      p.color = "235, 245, 255";
    },
    draw(c, p) {
      c.fillStyle = rgba(p.color, p.alpha);
      circle(c, p.x, p.y, p.r);
    }
  };
  var GARLAND = ["255, 70, 70", "80, 220, 110", "255, 205, 60", "90, 160, 255", "255, 120, 220"];
  var CHRISTMAS = {
    count: 60,
    spawn(p, w, h, initial) {
      p.kind = Math.random() < 0.72 ? 0 : 1;
      if (p.kind === 0) {
        fall(p, w, h, initial, [24, 58], [5, 11]);
        p.color = "240, 248, 255";
        p.alpha = rand(0.45, 0.9);
        p.vr = rand(-0.6, 0.6);
      } else {
        fall(p, w, h, initial, [16, 34], [7, 14]);
        p.color = "255, 214, 92";
        p.alpha = rand(0.6, 0.95);
        p.vr = rand(-0.4, 0.4);
      }
      p.sway = 12;
    },
    draw(c, p) {
      c.save();
      c.translate(p.x, p.y);
      c.rotate(p.rot);
      if (p.kind === 0) {
        c.strokeStyle = rgba(p.color, p.alpha);
        c.lineWidth = Math.max(1, p.r / 4);
        snowflake(c, p.r);
      } else {
        c.fillStyle = rgba(p.color, p.alpha * (0.6 + 0.4 * Math.sin(p.phase * 2.5)));
        star(c, p.r);
      }
      c.restore();
    },
    background(c, w, _h, t) {
      const spans = Math.max(3, Math.round(w / 420));
      const spanW = w / spans;
      const sag = Math.min(46, spanW * 0.1);
      const top = 6;
      const yAt = (x) => {
        const u = x % spanW / spanW;
        return top + sag * 4 * u * (1 - u);
      };
      c.strokeStyle = "rgba(40, 60, 40, 0.85)";
      c.lineWidth = 2;
      c.beginPath();
      for (let x = 0; x <= w; x += 12) {
        if (x === 0) c.moveTo(x, yAt(x));
        else c.lineTo(x, yAt(x));
      }
      c.stroke();
      const step = Math.max(48, spanW / 7);
      let i = 0;
      for (let x = step / 2; x < w; x += step, i++) {
        const y = yAt(x) + 9;
        const glow = 0.45 + 0.55 * Math.max(0, Math.sin(t * 2.6 + i * 1.7));
        const col = GARLAND[i % GARLAND.length];
        c.fillStyle = rgba(col, 0.18 * glow);
        circle(c, x, y, 16);
        c.fillStyle = rgba(col, 0.35 + 0.65 * glow);
        c.beginPath();
        c.ellipse(x, y, 5.5, 8, 0, 0, TAU);
        c.fill();
      }
    }
  };
  var FIREWORK_COLORS = ["255, 214, 92", "255, 90, 90", "90, 200, 255", "170, 120, 255", "120, 255, 160", "255, 150, 60", "255, 255, 255"];
  var NEWYEAR = {
    count: 34,
    additive: true,
    spawn(p, w, h, initial) {
      fall(p, w, h, initial, [40, 90], [5, 9]);
      p.color = pick(["255, 214, 92", "230, 230, 240", "255, 190, 80"]);
      p.alpha = rand(0.4, 0.8);
      p.vr = rand(-4, 4);
      p.sway = 20;
    },
    draw(c, p) {
      if (p.life !== Infinity) {
        const a = Math.max(0, p.life / p.maxLife);
        c.strokeStyle = rgba(p.color, a * 0.8);
        c.lineWidth = 2.5;
        c.beginPath();
        c.moveTo(p.x - p.vx * 0.09, p.y - p.vy * 0.09);
        c.lineTo(p.x, p.y);
        c.stroke();
        c.fillStyle = rgba(p.color, a);
        circle(c, p.x, p.y, p.r);
        return;
      }
      c.save();
      c.translate(p.x, p.y);
      c.rotate(p.rot);
      c.scale(1, Math.cos(p.phase * 3));
      c.fillStyle = rgba(p.color, p.alpha);
      c.fillRect(-p.r, -p.r * 0.4, p.r * 2, p.r * 0.8);
      c.restore();
    },
    emit(e, dt, w, h) {
      e.timer -= dt;
      if (e.timer > 0 || e.count() > MAX_SHORT_LIVED - 48) return;
      e.timer = rand(0.6, 1.5);
      const cx = rand(w * 0.12, w * 0.88);
      const cy = rand(h * 0.1, h * 0.5);
      const color = pick(FIREWORK_COLORS);
      const n = 36 + Math.floor(Math.random() * 12);
      const speed = rand(150, 270);
      for (let i = 0; i < n; i++) {
        const a = i / n * TAU + rand(-0.05, 0.05);
        const v = speed * rand(0.55, 1);
        const p = blank();
        p.x = cx;
        p.y = cy;
        p.vx = Math.cos(a) * v;
        p.vy = Math.sin(a) * v;
        p.r = rand(2, 3.4);
        p.color = Math.random() < 0.2 ? "255, 255, 255" : color;
        p.life = p.maxLife = rand(1.1, 1.8);
        p.gravity = 95;
        e.push(p);
      }
    }
  };
  var VALENTINE = {
    count: 34,
    spawn(p, w, h, initial) {
      rise(p, w, h, initial, [28, 66], [12, 26]);
      p.color = pick(["255, 77, 109", "255, 133, 161", "255, 182, 193", "230, 57, 70"]);
      p.alpha = rand(0.45, 0.85);
      p.sway = 22;
    },
    draw(c, p) {
      c.save();
      c.translate(p.x, p.y);
      c.rotate(Math.sin(p.phase) * 0.3);
      c.fillStyle = rgba(p.color, p.alpha);
      heart(c, p.r);
      c.restore();
    }
  };
  var WOMENSDAY = {
    count: 42,
    spawn(p, w, h, initial) {
      fall(p, w, h, initial, [20, 46], [10, 20]);
      p.kind = Math.random() < 0.6 ? 0 : 1;
      p.color = p.kind === 0 ? pick(["255, 120, 170", "255, 160, 200", "235, 70, 120", "255, 200, 220"]) : pick(["255, 220, 60", "250, 200, 40"]);
      p.color2 = "255, 236, 140";
      p.alpha = rand(0.55, 0.9);
      p.vr = rand(-1, 1);
      p.sway = 18;
    },
    draw(c, p) {
      c.save();
      c.translate(p.x, p.y);
      c.rotate(p.rot);
      if (p.kind === 0) {
        c.fillStyle = rgba(p.color, p.alpha);
        for (let i = 0; i < 5; i++) {
          c.rotate(TAU / 5);
          c.beginPath();
          c.ellipse(0, -p.r * 0.55, p.r * 0.34, p.r * 0.55, 0, 0, TAU);
          c.fill();
        }
        c.fillStyle = rgba(p.color2, p.alpha);
        circle(c, 0, 0, p.r * 0.22);
      } else {
        c.fillStyle = rgba(p.color, p.alpha);
        for (let i = 0; i < 5; i++) {
          const a = i / 5 * TAU;
          circle(c, Math.cos(a) * p.r * 0.45, Math.sin(a) * p.r * 0.45, p.r * 0.3);
        }
        circle(c, 0, 0, p.r * 0.3);
      }
      c.restore();
    }
  };
  var EGG_COLORS = ["255, 182, 193", "173, 216, 230", "255, 239, 153", "186, 225, 160", "221, 190, 255", "255, 205, 160"];
  var EASTER = {
    count: 26,
    spawn(p, w, h, initial) {
      fall(p, w, h, initial, [22, 44], [16, 28]);
      p.color = pick(EGG_COLORS);
      p.color2 = pick(["255, 255, 255", "120, 90, 200", "230, 90, 120", "70, 150, 90"]);
      p.alpha = rand(0.7, 0.95);
      p.kind = Math.floor(Math.random() * 2);
      p.sway = 16;
    },
    draw(c, p) {
      c.save();
      c.translate(p.x, p.y);
      c.rotate(Math.sin(p.phase) * 0.35);
      c.fillStyle = rgba(p.color, p.alpha);
      c.beginPath();
      c.ellipse(0, 0, p.r * 0.72, p.r, 0, 0, TAU);
      c.fill();
      c.strokeStyle = rgba(p.color2, p.alpha * 0.85);
      c.lineWidth = Math.max(1.5, p.r * 0.12);
      c.beginPath();
      if (p.kind === 0) {
        const n = 5;
        for (let i = 0; i <= n; i++) {
          const x = -p.r * 0.66 + i / n * p.r * 1.32;
          const y = i % 2 === 0 ? -p.r * 0.1 : p.r * 0.12;
          if (i === 0) c.moveTo(x, y);
          else c.lineTo(x, y);
        }
        c.stroke();
      } else {
        c.fillStyle = rgba(p.color2, p.alpha * 0.85);
        for (const [dx, dy] of [[-0.3, -0.35], [0.25, -0.1], [-0.15, 0.3], [0.3, 0.45], [-0.35, 0.05]]) {
          circle(c, dx * p.r, dy * p.r, p.r * 0.09);
        }
      }
      c.restore();
    }
  };
  var SPRING = {
    count: 56,
    spawn(p, w, h, initial) {
      fall(p, w, h, initial, [24, 52], [8, 15]);
      p.color = pick(["255, 183, 197", "255, 205, 215", "250, 160, 185", "255, 228, 235"]);
      p.alpha = rand(0.55, 0.9);
      p.vr = rand(-1.6, 1.6);
      p.vx = rand(8, 30);
      p.sway = 26;
    },
    draw(c, p) {
      c.save();
      c.translate(p.x, p.y);
      c.rotate(p.rot);
      c.scale(0.35 + 0.65 * Math.abs(Math.cos(p.phase * 1.4)), 1);
      c.fillStyle = rgba(p.color, p.alpha);
      petal(c, p.r, 0.95);
      c.restore();
    }
  };
  var SUMMER = {
    count: 40,
    spawn(p, w, h, initial) {
      p.kind = Math.random() < 0.72 ? 0 : 1;
      if (p.kind === 0) {
        rise(p, w, h, initial, [20, 50], [10, 30]);
        p.color = pick(["180, 235, 255", "200, 245, 255", "170, 225, 250"]);
        p.alpha = rand(0.35, 0.7);
        p.sway = 18;
      } else {
        rise(p, w, h, initial, [10, 24], [4, 8]);
        p.color = pick(["255, 214, 92", "255, 236, 150"]);
        p.alpha = rand(0.5, 0.95);
        p.sway = 10;
      }
    },
    draw(c, p) {
      if (p.kind === 0) {
        c.strokeStyle = rgba(p.color, p.alpha);
        c.lineWidth = 1.5;
        c.fillStyle = rgba(p.color, p.alpha * 0.18);
        c.beginPath();
        c.arc(p.x, p.y, p.r, 0, TAU);
        c.fill();
        c.stroke();
        c.fillStyle = rgba("255, 255, 255", p.alpha * 0.8);
        circle(c, p.x - p.r * 0.35, p.y - p.r * 0.35, p.r * 0.18);
      } else {
        c.save();
        c.translate(p.x, p.y);
        c.fillStyle = rgba(p.color, p.alpha * (0.5 + 0.5 * Math.sin(p.phase * 3)));
        star(c, p.r * 1.6, 4, 0.3);
        c.restore();
      }
    }
  };
  var AUTUMN = {
    count: 40,
    spawn(p, w, h, initial) {
      fall(p, w, h, initial, [30, 66], [12, 22]);
      p.color = pick(["216, 90, 32", "232, 140, 32", "196, 52, 36", "170, 110, 40", "240, 180, 40", "150, 70, 30"]);
      p.alpha = rand(0.65, 0.95);
      p.vr = rand(-1.8, 1.8);
      p.vx = rand(-20, 30);
      p.sway = 34;
    },
    draw(c, p) {
      c.save();
      c.translate(p.x, p.y);
      c.rotate(p.rot);
      c.scale(0.45 + 0.55 * Math.abs(Math.cos(p.phase)), 1);
      c.fillStyle = rgba(p.color, p.alpha);
      petal(c, p.r, 0.8);
      c.strokeStyle = rgba("90, 40, 20", p.alpha * 0.6);
      c.lineWidth = 1;
      c.beginPath();
      c.moveTo(0, -p.r * 0.85);
      c.lineTo(0, p.r * 1.25);
      c.stroke();
      c.restore();
    }
  };
  var HALLOWEEN = {
    count: 48,
    spawn(p, w, h, initial) {
      p.kind = Math.random() < 0.2 ? 1 : 0;
      if (p.kind === 1) {
        p.r = rand(12, 20);
        p.x = initial ? rand(0, w) : Math.random() < 0.5 ? -30 : w + 30;
        p.y = rand(h * 0.08, h * 0.75);
        p.vx = (p.x < w / 2 ? 1 : -1) * rand(40, 80);
        p.vy = -rand(6, 18);
        p.alpha = 0.5;
        p.sway = 0;
        p.phase = rand(0, TAU);
        p.life = Infinity;
      } else {
        rise(p, w, h, initial, [24, 60], [3, 6]);
        p.alpha = rand(0.4, 0.85);
        p.sway = 14;
      }
      p.color = p.kind === 1 ? "18, 12, 28" : "255, 136, 44";
    },
    draw(c, p) {
      if (p.kind === 0) {
        c.fillStyle = rgba(p.color, p.alpha);
        circle(c, p.x, p.y, p.r);
        return;
      }
      const flap = Math.sin(p.phase * 4) * 0.35;
      c.save();
      c.translate(p.x, p.y);
      c.fillStyle = rgba(p.color, p.alpha);
      c.strokeStyle = rgba("255, 138, 43", p.alpha * 0.7);
      c.lineWidth = 1.2;
      c.beginPath();
      c.moveTo(0, 0);
      c.quadraticCurveTo(-p.r, -p.r * (0.7 + flap), -p.r * 1.9, p.r * 0.15);
      c.quadraticCurveTo(-p.r * 0.8, p.r * 0.5, 0, p.r * 0.35);
      c.quadraticCurveTo(p.r * 0.8, p.r * 0.5, p.r * 1.9, p.r * 0.15);
      c.quadraticCurveTo(p.r, -p.r * (0.7 + flap), 0, 0);
      c.closePath();
      c.fill();
      c.stroke();
      c.restore();
    }
  };
  function confettiTheme(colors, count = 64) {
    return {
      count,
      spawn(p, w, h, initial) {
        fall(p, w, h, initial, [50, 110], [7, 13]);
        p.color = pick(colors);
        p.alpha = rand(0.7, 1);
        p.kind = Math.random() < 0.8 ? 0 : 1;
        p.vr = rand(-5, 5);
        p.sway = 30;
      },
      draw(c, p) {
        c.save();
        c.translate(p.x, p.y);
        c.rotate(p.rot);
        c.scale(1, Math.cos(p.phase * 3.2));
        c.fillStyle = rgba(p.color, p.alpha);
        if (p.kind === 0) c.fillRect(-p.r, -p.r * 0.4, p.r * 2, p.r * 0.8);
        else circle(c, 0, 0, p.r * 0.6);
        c.restore();
      }
    };
  }
  var UKRAINE = confettiTheme(["0, 91, 187", "0, 91, 187", "255, 213, 0", "255, 213, 0", "255, 255, 255"]);
  var POLAND = confettiTheme(["255, 255, 255", "255, 255, 255", "220, 20, 60", "220, 20, 60"]);
  var CONFETTI = confettiTheme(["255, 90, 90", "255, 214, 92", "90, 200, 255", "170, 120, 255", "120, 255, 160", "255, 150, 60", "255, 120, 220"], 72);
  var BALLOONS = {
    count: 14,
    spawn(p, w, h, initial) {
      rise(p, w, h, initial, [30, 58], [22, 36]);
      p.color = pick(["255, 77, 109", "255, 214, 92", "90, 200, 255", "170, 120, 255", "120, 230, 150", "255, 150, 60"]);
      p.alpha = rand(0.75, 0.95);
      p.sway = 16;
    },
    draw(c, p) {
      const tilt = Math.sin(p.phase) * 0.12;
      c.save();
      c.translate(p.x, p.y);
      c.rotate(tilt);
      c.strokeStyle = rgba("230, 230, 230", 0.55);
      c.lineWidth = 1.2;
      c.beginPath();
      c.moveTo(0, p.r);
      c.quadraticCurveTo(p.r * 0.35 * Math.sin(p.phase * 2), p.r * 2, 0, p.r * 3);
      c.stroke();
      c.fillStyle = rgba(p.color, p.alpha);
      c.beginPath();
      c.ellipse(0, 0, p.r * 0.8, p.r, 0, 0, TAU);
      c.fill();
      c.beginPath();
      c.moveTo(-p.r * 0.12, p.r * 1.12);
      c.lineTo(p.r * 0.12, p.r * 1.12);
      c.lineTo(0, p.r * 0.96);
      c.closePath();
      c.fill();
      c.fillStyle = rgba("255, 255, 255", 0.35);
      c.beginPath();
      c.ellipse(-p.r * 0.3, -p.r * 0.38, p.r * 0.16, p.r * 0.28, -0.5, 0, TAU);
      c.fill();
      c.restore();
    }
  };
  var LANTERNS = {
    count: 18,
    additive: true,
    spawn(p, w, h, initial) {
      rise(p, w, h, initial, [16, 34], [14, 24]);
      p.color = pick(["255, 90, 40", "255, 140, 50", "255, 70, 70", "255, 180, 70"]);
      p.alpha = rand(0.6, 0.9);
      p.sway = 10;
    },
    draw(c, p) {
      const flicker = 0.85 + 0.15 * Math.sin(p.phase * 5);
      c.fillStyle = rgba(p.color, 0.12 * flicker);
      circle(c, p.x, p.y, p.r * 2.2);
      c.fillStyle = rgba(p.color, p.alpha * flicker);
      c.beginPath();
      c.ellipse(p.x, p.y, p.r * 0.7, p.r, 0, 0, TAU);
      c.fill();
      c.fillStyle = rgba("255, 235, 170", 0.55 * flicker);
      c.beginPath();
      c.ellipse(p.x, p.y + p.r * 0.15, p.r * 0.3, p.r * 0.45, 0, 0, TAU);
      c.fill();
      c.fillStyle = rgba("60, 20, 10", 0.8);
      c.fillRect(p.x - p.r * 0.35, p.y - p.r * 1.08, p.r * 0.7, p.r * 0.16);
      c.fillRect(p.x - p.r * 0.35, p.y + p.r * 0.92, p.r * 0.7, p.r * 0.16);
    }
  };
  var STARS = {
    count: 90,
    still: true,
    spawn(p, w, h) {
      p.x = rand(0, w);
      p.y = rand(0, h * 0.85);
      p.r = rand(1.2, 3.2);
      p.alpha = rand(0.4, 0.95);
      p.phase = rand(0, TAU);
      p.vr = rand(1.2, 3);
      p.color = pick(["255, 255, 255", "210, 225, 255", "255, 240, 200"]);
      p.life = Infinity;
    },
    draw(c, p) {
      if (p.life !== Infinity) {
        const a = Math.max(0, p.life / p.maxLife);
        c.strokeStyle = rgba("255, 255, 255", a * 0.7);
        c.lineWidth = 2;
        c.beginPath();
        c.moveTo(p.x - p.vx * 0.22, p.y - p.vy * 0.22);
        c.lineTo(p.x, p.y);
        c.stroke();
        c.fillStyle = rgba("255, 255, 255", a);
        circle(c, p.x, p.y, 2.2);
        return;
      }
      const tw = 0.5 + 0.5 * Math.sin(p.phase * p.vr);
      c.fillStyle = rgba(p.color, p.alpha * (0.35 + 0.65 * tw));
      if (p.r > 2.5) {
        c.save();
        c.translate(p.x, p.y);
        star(c, p.r * 2, 4, 0.28);
        c.restore();
      } else {
        circle(c, p.x, p.y, p.r);
      }
    },
    emit(e, dt, w, h) {
      e.timer -= dt;
      if (e.timer > 0) return;
      e.timer = rand(2.5, 6);
      const p = blank();
      const fromLeft = Math.random() < 0.5;
      p.x = fromLeft ? rand(0, w * 0.4) : rand(w * 0.6, w);
      p.y = rand(0, h * 0.35);
      const v = rand(700, 1e3);
      const a = rand(0.35, 0.6);
      p.vx = (fromLeft ? 1 : -1) * Math.cos(a) * v;
      p.vy = Math.sin(a) * v;
      p.life = p.maxLife = rand(0.7, 1.1);
      e.push(p);
    }
  };
  var CYBER = {
    count: 46,
    additive: true,
    spawn(p, w, h, initial) {
      const col = 18;
      p.x = Math.floor(rand(0, w) / col) * col + col / 2;
      p.r = rand(30, 120);
      p.y = initial ? rand(0, h) : -p.r - rand(0, 200);
      p.vy = rand(220, 520);
      p.vx = 0;
      p.sway = 0;
      p.color = pick(["0, 255, 240", "0, 255, 240", "255, 0, 200", "120, 255, 120"]);
      p.alpha = rand(0.35, 0.75);
      p.life = Infinity;
    },
    draw(c, p) {
      c.strokeStyle = rgba(p.color, p.alpha * 0.35);
      c.lineWidth = 2;
      c.beginPath();
      c.moveTo(p.x, p.y - p.r);
      c.lineTo(p.x, p.y);
      c.stroke();
      c.fillStyle = rgba(p.color, Math.min(1, p.alpha + 0.3));
      c.fillRect(p.x - 3, p.y - 3, 6, 6);
    }
  };
  var THEMES = {
    snow: SNOW,
    christmas: CHRISTMAS,
    newyear: NEWYEAR,
    valentine: VALENTINE,
    womensday: WOMENSDAY,
    easter: EASTER,
    spring: SPRING,
    summer: SUMMER,
    autumn: AUTUMN,
    halloween: HALLOWEEN,
    ukraine: UKRAINE,
    poland: POLAND,
    confetti: CONFETTI,
    balloons: BALLOONS,
    lanterns: LANTERNS,
    stars: STARS,
    cyber: CYBER
  };
  var DRAWABLE_THEMES = Object.keys(THEMES);
  function createSeasonalEffect(canvas) {
    let theme = "none";
    let def = null;
    let rafId = null;
    let running = false;
    let disabledByFps = false;
    let width = 0;
    let height = 0;
    let startMs = 0;
    let lastFrameMs = 0;
    let fpsWindowStart = 0;
    let fpsFrames = 0;
    let lowFpsWindows = 0;
    let elapsed = 0;
    let lightened = false;
    let particles = [];
    let shortLived = [];
    const emitter = {
      timer: 0.4,
      push: (p) => {
        if (shortLived.length < MAX_SHORT_LIVED) shortLived.push(p);
      },
      count: () => shortLived.length
    };
    const ctx = canvas && typeof canvas.getContext === "function" ? (() => {
      try {
        return canvas.getContext("2d");
      } catch {
        return null;
      }
    })() : null;
    const mq = typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
    const isReducedMotion = () => Boolean(mq?.matches);
    const clearCanvas = () => {
      if (canvas) canvas.hidden = true;
      if (ctx && width > 0 && height > 0) {
        ctx.clearRect(0, 0, width, height);
      }
    };
    const syncSize = () => {
      if (!canvas || typeof window === "undefined") return;
      const w = Math.max(1, Number(window.innerWidth) || 1920);
      const h = Math.max(1, Number(window.innerHeight) || 1080);
      if (w !== width || h !== height) {
        width = w;
        height = h;
        canvas.width = w;
        canvas.height = h;
      }
    };
    const seedParticles = () => {
      particles = [];
      shortLived = [];
      emitter.timer = 0.4;
      elapsed = 0;
      lightened = false;
      if (!def) return;
      syncSize();
      const scale = Math.min(1.4, Math.max(0.5, width * height / (1920 * 1080))) * (isReducedMotion() ? 0.5 : 1);
      const count = Math.max(8, Math.round(def.count * scale));
      for (let i = 0; i < count; i++) {
        const p = blank();
        def.spawn(p, width, height, true);
        particles.push(p);
      }
    };
    const stopLoop = () => {
      running = false;
      if (rafId !== null && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      clearCanvas();
    };
    const step = (dt) => {
      if (!def) return;
      elapsed += dt;
      for (const p of particles) {
        p.phase += dt * 1.6;
        if (def.still) continue;
        p.rot += p.vr * dt;
        p.x += (p.vx + Math.sin(p.phase) * p.sway) * dt;
        p.y += p.vy * dt;
        const margin = Math.max(40, p.r * 3.5);
        if (p.vy >= 0 && p.y > height + margin || p.vy < 0 && p.y < -margin * 2) {
          def.spawn(p, width, height, false);
        }
        if (p.x < -margin * 2) p.x = width + margin;
        else if (p.x > width + margin * 2) p.x = -margin;
      }
      def.emit?.(emitter, dt, width, height);
      if (shortLived.length) {
        for (const p of shortLived) {
          p.life -= dt;
          p.vy += p.gravity * dt;
          p.vx *= 1 - Math.min(0.9, dt * 0.6);
          p.x += p.vx * dt;
          p.y += p.vy * dt;
        }
        shortLived = shortLived.filter((p) => p.life > 0);
      }
    };
    const draw = (c) => {
      if (!def) return;
      c.clearRect(0, 0, width, height);
      def.background?.(c, width, height, elapsed);
      if (def.additive) c.globalCompositeOperation = "lighter";
      for (const p of particles) def.draw(c, p);
      for (const p of shortLived) def.draw(c, p);
      if (def.additive) c.globalCompositeOperation = "source-over";
    };
    const tick = (now) => {
      if (!running || !ctx || !canvas) return;
      if (typeof document !== "undefined" && document.hidden) {
        lastFrameMs = now;
        fpsWindowStart = now;
        fpsFrames = 0;
        rafId = requestAnimationFrame(tick);
        return;
      }
      const dt = Math.min(0.1, Math.max(1e-3, (now - lastFrameMs) / 1e3));
      lastFrameMs = now;
      if (now - startMs > WARMUP_MS) {
        fpsFrames++;
        const sinceWindow = now - fpsWindowStart;
        if (sinceWindow >= 1e3) {
          const fps = fpsFrames * 1e3 / sinceWindow;
          fpsWindowStart = now;
          fpsFrames = 0;
          if (fps < FPS_LIGHTEN && !lightened && particles.length > 8) {
            lightened = true;
            particles = particles.filter((_, i) => i % 2 === 0);
          }
          if (fps < FPS_STOP) {
            lowFpsWindows++;
            if (lowFpsWindows >= LOW_FPS_WINDOWS_TO_STOP) {
              disabledByFps = true;
              stopLoop();
              return;
            }
          } else {
            lowFpsWindows = 0;
          }
        }
      } else {
        fpsWindowStart = now;
        fpsFrames = 0;
      }
      step(dt);
      draw(ctx);
      rafId = requestAnimationFrame(tick);
    };
    const evaluateState = () => {
      if (!def || disabledByFps || !canvas || !ctx || typeof requestAnimationFrame !== "function") {
        stopLoop();
        return;
      }
      if (!running) {
        canvas.hidden = false;
        seedParticles();
        running = true;
        const perfNow = typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : Date.now();
        startMs = perfNow;
        lastFrameMs = perfNow;
        fpsWindowStart = perfNow;
        fpsFrames = 0;
        lowFpsWindows = 0;
        rafId = requestAnimationFrame(tick);
      }
    };
    const onMotionChange = () => {
      if (!running) return evaluateState();
      stopLoop();
      evaluateState();
    };
    const onResize = () => {
      const before = `${width}x${height}`;
      syncSize();
      if (running && def?.still && before !== `${width}x${height}`) seedParticles();
    };
    if (mq && typeof mq.addEventListener === "function") mq.addEventListener("change", onMotionChange);
    if (typeof window !== "undefined" && typeof window.addEventListener === "function") window.addEventListener("resize", onResize);
    return {
      setTheme(nextTheme) {
        const nextDef = THEMES[nextTheme] ?? null;
        const normalized = nextDef ? nextTheme : "none";
        if (normalized === theme && (running || normalized === "none" || disabledByFps)) {
          return;
        }
        theme = normalized;
        def = nextDef;
        disabledByFps = false;
        stopLoop();
        evaluateState();
      },
      destroy() {
        stopLoop();
        if (mq && typeof mq.removeEventListener === "function") mq.removeEventListener("change", onMotionChange);
        if (typeof window !== "undefined" && typeof window.removeEventListener === "function") window.removeEventListener("resize", onResize);
      }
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
        reserved: { pl: "Zarezerwowane", uk: "\u0417\u0430\u0431\u0440\u043E\u043D\u044C\u043E\u0432\u0430\u043D\u043E", en: "Reserved", ru: "\u0417\u0430\u0431\u0440\u043E\u043D\u0438\u0440\u043E\u0432\u0430\u043D\u043E" },
        maintenance: { pl: "Serwis", uk: "\u0421\u0435\u0440\u0432\u0456\u0441", en: "Maintenance", ru: "\u0421\u0435\u0440\u0432\u0438\u0441" },
        offline: { pl: "Wy\u0142\u0105czony", uk: "\u0412\u0438\u043C\u043A\u043D\u0435\u043D\u043E", en: "Off", ru: "\u0412\u044B\u043A\u043B\u044E\u0447\u0435\u043D" }
      },
      since: {
        reserved: {
          pl: "zarezerwowane od {time}",
          uk: "\u0437\u0430\u0431\u0440\u043E\u043D\u044C\u043E\u0432\u0430\u043D\u043E \u0437 {time}",
          en: "reserved from {time}",
          ru: "\u0437\u0430\u0431\u0440\u043E\u043D\u0438\u0440\u043E\u0432\u0430\u043D\u043E \u0441 {time}"
        }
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
        stairs: { pl: "Schody", en: "Stairs", uk: "\u0421\u0445\u043E\u0434\u0438", ru: "\u041B\u0435\u0441\u0442\u043D\u0438\u0446\u0430" },
        playstation: "PS5",
        fridge: { pl: "Lod\xF3wka", en: "Fridge", uk: "\u0425\u043E\u043B\u043E\u0434\u0438\u043B\u044C\u043D\u0438\u043A", ru: "\u0425\u043E\u043B\u043E\u0434\u0438\u043B\u044C\u043D\u0438\u043A" },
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
      },
      scenes: {
        pricesTitle: {
          pl: "Strefy i pakiety",
          uk: "\u0426\u0456\u043D\u0438 \u0437\u043E\u043D \u0456 \u043F\u0430\u043A\u0435\u0442\u0438",
          en: "Zones & Packages",
          ru: "\u0426\u0435\u043D\u044B \u0437\u043E\u043D \u0438 \u043F\u0430\u043A\u0435\u0442\u044B"
        },
        activeNow: {
          pl: "Teraz obowi\u0105zuje: {tariff}",
          uk: "\u0417\u0430\u0440\u0430\u0437 \u0434\u0456\u0454: {tariff}",
          en: "Active tariff: {tariff}",
          ru: "\u0421\u0435\u0439\u0447\u0430\u0441 \u0434\u0435\u0439\u0441\u0442\u0432\u0443\u0435\u0442: {tariff}"
        },
        weekdayTariff: {
          pl: "Pn \u2013 Czw (dni robocze)",
          uk: "\u041F\u043D \u2013 \u0427\u0442 (\u0431\u0443\u0434\u043D\u0456)",
          en: "Mon \u2013 Thu (weekday)",
          ru: "\u041F\u043D \u2013 \u0427\u0442 (\u0431\u0443\u0434\u043D\u0438)"
        },
        weekendTariff: {
          pl: "Pt \u2013 Nd (weekend)",
          uk: "\u041F\u0442 \u2013 \u041D\u0434 (\u0432\u0438\u0445\u0456\u0434\u043D\u0456)",
          en: "Fri \u2013 Sun (weekend)",
          ru: "\u041F\u0442 \u2013 \u0412\u0441 (\u0432\u044B\u0445\u043E\u0434\u043D\u044B\u0435)"
        },
        packagesTitle: {
          pl: "Pakiety",
          uk: "\u041F\u0430\u043A\u0435\u0442\u0438",
          en: "Packages",
          ru: "\u041F\u0430\u043A\u0435\u0442\u044B"
        },
        perHour: {
          pl: "z\u0142/godz.",
          uk: "z\u0142/\u0433\u043E\u0434",
          en: "z\u0142/h",
          ru: "z\u0142/\u0447"
        },
        liveStreamTitle: {
          pl: "Transmisja na \u017Cywo",
          uk: "\u041F\u0440\u044F\u043C\u0430 \u0442\u0440\u0430\u043D\u0441\u043B\u044F\u0446\u0456\u044F",
          en: "Live Stream",
          ru: "\u041F\u0440\u044F\u043C\u0430\u044F \u0442\u0440\u0430\u043D\u0441\u043B\u044F\u0446\u0438\u044F"
        },
        noActiveStream: {
          pl: "Brak aktywnej transmisji. Podaj adres Twitch lub YouTube w opcjach sceny.",
          uk: "\u0417\u0430\u0440\u0430\u0437 \u043D\u0435\u043C\u0430\u0454 \u0430\u043A\u0442\u0438\u0432\u043D\u043E\u0457 \u0442\u0440\u0430\u043D\u0441\u043B\u044F\u0446\u0456\u0457. \u0412\u043A\u0430\u0436\u0456\u0442\u044C Twitch \u0430\u0431\u043E YouTube URL \u0443 \u043D\u0430\u043B\u0430\u0448\u0442\u0443\u0432\u0430\u043D\u043D\u044F\u0445 \u0441\u0446\u0435\u043D\u0438.",
          en: "No active stream right now. Configure a Twitch or YouTube URL in scene options.",
          ru: "\u0421\u0435\u0439\u0447\u0430\u0441 \u043D\u0435\u0442 \u0430\u043A\u0442\u0438\u0432\u043D\u043E\u0439 \u0442\u0440\u0430\u043D\u0441\u043B\u044F\u0446\u0438\u0438. \u0423\u043A\u0430\u0436\u0438\u0442\u0435 Twitch \u0438\u043B\u0438 YouTube URL \u0432 \u043D\u0430\u0441\u0442\u0440\u043E\u0439\u043A\u0430\u0445 \u0441\u0446\u0435\u043D\u044B."
        },
        twitchSiteOnly: {
          pl: "Transmisja Twitch jest dost\u0119pna tylko na stronie klubu.",
          uk: "\u0422\u0440\u0430\u043D\u0441\u043B\u044F\u0446\u0456\u044F Twitch \u0434\u043E\u0441\u0442\u0443\u043F\u043D\u0430 \u043B\u0438\u0448\u0435 \u043D\u0430 \u0441\u0430\u0439\u0442\u0456 \u043A\u043B\u0443\u0431\u0443.",
          en: "Twitch stream is available on the club website.",
          ru: "\u0422\u0440\u0430\u043D\u0441\u043B\u044F\u0446\u0438\u044F Twitch \u0434\u043E\u0441\u0442\u0443\u043F\u043D\u0430 \u0442\u043E\u043B\u044C\u043A\u043E \u043D\u0430 \u0441\u0430\u0439\u0442\u0435 \u043A\u043B\u0443\u0431\u0430."
        },
        announcementTitle: {
          pl: "Og\u0142oszenie klubu",
          uk: "\u041E\u0433\u043E\u043B\u043E\u0448\u0435\u043D\u043D\u044F \u043A\u043B\u0443\u0431\u0443",
          en: "Club Announcement",
          ru: "\u041E\u0431\u044A\u044F\u0432\u043B\u0435\u043D\u0438\u0435 \u043A\u043B\u0443\u0431\u0430"
        },
        nightMode: {
          pl: "Tryb nocny",
          uk: "\u041D\u0456\u0447\u043D\u0438\u0439 \u0440\u0435\u0436\u0438\u043C",
          en: "Night Mode",
          ru: "\u041D\u043E\u0447\u043D\u043E\u0439 \u0440\u0435\u0436\u0438\u043C"
        },
        freePcsLabel: {
          pl: "Wolne PC",
          uk: "\u0412\u0456\u043B\u044C\u043D\u0456 \u041F\u041A",
          en: "Free PCs",
          ru: "\u0421\u0432\u043E\u0431\u043E\u0434\u043D\u044B\u0435 \u041F\u041A"
        },
        noPromoSlides: {
          pl: "Brak aktywnych slajd\xF3w promocyjnych",
          uk: "\u041D\u0435\u043C\u0430\u0454 \u0430\u043A\u0442\u0438\u0432\u043D\u0438\u0445 \u043F\u0440\u043E\u043C\u043E-\u0441\u043B\u0430\u0439\u0434\u0456\u0432",
          en: "No active promo slides",
          ru: "\u041D\u0435\u0442 \u0430\u043A\u0442\u0438\u0432\u043D\u044B\u0445 \u043F\u0440\u043E\u043C\u043E-\u0441\u043B\u0430\u0439\u0434\u043E\u0432"
        },
        live: { pl: "NA \u017BYWO", uk: "\u041D\u0410\u0416\u0418\u0412\u041E", en: "LIVE", ru: "\u0412 \u042D\u0424\u0418\u0420\u0415" },
        severity: {
          info: { pl: "Info", uk: "\u0406\u043D\u0444\u043E", en: "Info", ru: "\u0418\u043D\u0444\u043E" },
          warn: { pl: "Uwaga", uk: "\u0423\u0432\u0430\u0433\u0430", en: "Warning", ru: "\u0412\u043D\u0438\u043C\u0430\u043D\u0438\u0435" },
          urgent: { pl: "Pilne", uk: "\u0422\u0435\u0440\u043C\u0456\u043D\u043E\u0432\u043E", en: "Urgent", ru: "\u0421\u0440\u043E\u0447\u043D\u043E" }
        },
        emergencyBadge: {
          pl: "PILNE OG\u0141OSZENIE",
          uk: "\u0422\u0415\u0420\u041C\u0406\u041D\u041E\u0412\u0415 \u041E\u0413\u041E\u041B\u041E\u0428\u0415\u041D\u041D\u042F",
          en: "URGENT NOTICE",
          ru: "\u0421\u0420\u041E\u0427\u041D\u041E\u0415 \u041E\u0411\u042A\u042F\u0412\u041B\u0415\u041D\u0418\u0415"
        },
        untilTime: {
          pl: "do {time}",
          uk: "\u0434\u043E {time}",
          en: "until {time}",
          ru: "\u0434\u043E {time}"
        },
        tournamentTitle: {
          pl: "Turniej",
          uk: "\u0422\u0443\u0440\u043D\u0456\u0440",
          en: "Tournament",
          ru: "\u0422\u0443\u0440\u043D\u0438\u0440"
        },
        tournamentNextMatch: {
          pl: "Nast\u0119pny mecz",
          uk: "\u041D\u0430\u0441\u0442\u0443\u043F\u043D\u0438\u0439 \u043C\u0430\u0442\u0447",
          en: "Next match",
          ru: "\u0421\u043B\u0435\u0434\u0443\u044E\u0449\u0438\u0439 \u043C\u0430\u0442\u0447"
        },
        tournamentLiveBadge: {
          pl: "NA \u017BYWO",
          uk: "\u0412 \u0415\u0424\u0406\u0420\u0406",
          en: "LIVE",
          ru: "\u0412 \u042D\u0424\u0418\u0420\u0415"
        },
        tournamentStandings: {
          pl: "Tabela wynik\xF3w",
          uk: "\u0422\u0443\u0440\u043D\u0456\u0440\u043D\u0430 \u0442\u0430\u0431\u043B\u0438\u0446\u044F",
          en: "Standings",
          ru: "\u0422\u0443\u0440\u043D\u0438\u0440\u043D\u0430\u044F \u0442\u0430\u0431\u043B\u0438\u0446\u0430"
        },
        tournamentBracket: {
          pl: "Drabinka turniejowa",
          uk: "\u0422\u0443\u0440\u043D\u0456\u0440\u043D\u0430 \u0441\u0456\u0442\u043A\u0430",
          en: "Tournament Bracket",
          ru: "\u0422\u0443\u0440\u043D\u0438\u0440\u043D\u0430\u044F \u0441\u0435\u0442\u043A\u0430"
        },
        tournamentRound: {
          pl: "Runda {n}",
          uk: "\u0420\u0430\u0443\u043D\u0434 {n}",
          en: "Round {n}",
          ru: "\u0420\u0430\u0443\u043D\u0434 {n}"
        },
        tournamentFinal: {
          pl: "Fina\u0142",
          uk: "\u0424\u0456\u043D\u0430\u043B",
          en: "Final",
          ru: "\u0424\u0438\u043D\u0430\u043B"
        },
        tournamentSemifinal: {
          pl: "1/2 fina\u0142u",
          uk: "1/2 \u0444\u0456\u043D\u0430\u043B\u0443",
          en: "Semifinals",
          ru: "1/2 \u0444\u0438\u043D\u0430\u043B\u0430"
        },
        tournamentQuarterfinal: {
          pl: "1/4 fina\u0142u",
          uk: "1/4 \u0444\u0456\u043D\u0430\u043B\u0443",
          en: "Quarterfinals",
          ru: "1/4 \u0444\u0438\u043D\u0430\u043B\u0430"
        },
        tournamentRoundOf16: {
          pl: "1/8 fina\u0142u",
          uk: "1/8 \u0444\u0456\u043D\u0430\u043B\u0443",
          en: "Round of 16",
          ru: "1/8 \u0444\u0438\u043D\u0430\u043B\u0430"
        },
        tournamentPcs: {
          pl: "Stanowiska",
          uk: "\u0406\u0433\u0440\u043E\u0432\u0456 \u041F\u041A",
          en: "PCs",
          ru: "\u0418\u0433\u0440\u043E\u0432\u044B\u0435 \u041F\u041A"
        },
        tournamentTbd: {
          pl: "TBD",
          uk: "\u041E\u0447\u0456\u043A\u0443\u0454\u0442\u044C\u0441\u044F",
          en: "TBD",
          ru: "\u041E\u0436\u0438\u0434\u0430\u0435\u0442\u0441\u044F"
        },
        tournamentPts: {
          pl: "Pkt",
          uk: "\u041E\u0447\u043A\u0438",
          en: "Pts",
          ru: "\u041E\u0447\u043A\u0438"
        },
        tournamentNoActive: {
          pl: "Brak aktywnego turnieju",
          uk: "\u041D\u0430\u0440\u0430\u0437\u0456 \u043D\u0435\u043C\u0430\u0454 \u0430\u043A\u0442\u0438\u0432\u043D\u043E\u0433\u043E \u0442\u0443\u0440\u043D\u0456\u0440\u0443",
          en: "No active tournament right now",
          ru: "\u0421\u0435\u0439\u0447\u0430\u0441 \u043D\u0435\u0442 \u0430\u043A\u0442\u0438\u0432\u043D\u043E\u0433\u043E \u0442\u0443\u0440\u043D\u0438\u0440\u0430"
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
    const clubDayAndMinute = () => {
      try {
        const parts = new Intl.DateTimeFormat("en-US", {
          weekday: "short",
          hour: "2-digit",
          minute: "2-digit",
          hourCycle: "h23",
          timeZone
        }).formatToParts(/* @__PURE__ */ new Date());
        const wk = parts.find((p) => p.type === "weekday")?.value ?? "";
        const dayMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
        const hm = clubHourMinute();
        return {
          day: dayMap[wk] ?? (/* @__PURE__ */ new Date()).getDay(),
          hour: hm.hour,
          minute: hm.minute
        };
      } catch {
        const d = /* @__PURE__ */ new Date();
        return { day: d.getDay(), hour: d.getHours(), minute: d.getMinutes() };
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
      clubHourMinute,
      clubDayAndMinute
    };
  }

  // ../protocol/src/mapLayout.ts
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
  var MAX_MAP_LAYOUT_BYTES = 256 * 1024;
  var cellKey = (x, y) => `${x},${y}`;
  function zoneHasCells(z) {
    return Array.isArray(z.cells) && z.cells.length > 0;
  }
  function zoneCells(z) {
    if (zoneHasCells(z)) return z.cells.map(([x, y]) => [x, y]);
    const out = [];
    for (let y = z.y; y < z.y + z.h; y++) for (let x = z.x; x < z.x + z.w; x++) out.push([x, y]);
    return out;
  }
  function zoneContainsCell(z, x, y) {
    if (x < z.x || x >= z.x + z.w || y < z.y || y >= z.y + z.h) return false;
    if (!zoneHasCells(z)) return true;
    return z.cells.some(([cx, cy]) => cx === x && cy === y);
  }
  function zoneTagPoint(z) {
    if (typeof z.tagX === "number" && typeof z.tagY === "number" && Number.isFinite(z.tagX) && Number.isFinite(z.tagY)) {
      return { x: z.tagX, y: z.tagY };
    }
    if (zoneHasCells(z)) {
      let best = z.cells[0];
      for (const c of z.cells) if (c[1] < best[1] || c[1] === best[1] && c[0] < best[0]) best = c;
      return { x: best[0], y: best[1] };
    }
    return { x: z.x, y: z.y };
  }
  var round2 = (v) => Math.round(v * 100) / 100;
  function zoneOutlinePath(z, cell, inset = 4, radius = 10) {
    const cells = zoneCells(z);
    const set = new Set(cells.map(([x, y]) => cellKey(x, y)));
    const has = (x, y) => set.has(cellKey(x, y));
    const outs = /* @__PURE__ */ new Map();
    const add = (a, b) => {
      const k = cellKey(a[0], a[1]);
      const list = outs.get(k);
      if (list) list.push(b);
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
    for (; ; ) {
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
      for (let guard = 0; guard < 1e5; guard++) {
        const list = outs.get(cellKey(cur[0], cur[1]));
        if (!list || !list.length) break;
        let idx = 0;
        if (list.length > 1 && prev) {
          const right = [-prev[1], prev[0]];
          const found = list.findIndex((p) => {
            const d2 = dirOf(cur, p);
            return d2[0] === right[0] && d2[1] === right[1];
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
        const a = [v[0] - (v[0] - p[0]) / (lin || 1) * r, v[1] - (v[1] - p[1]) / (lin || 1) * r];
        const b = [v[0] + (q[0] - v[0]) / (lout || 1) * r, v[1] + (q[1] - v[1]) / (lout || 1) * r];
        d += `${i === 0 ? "M" : "L"}${round2(a[0])} ${round2(a[1])}Q${round2(v[0])} ${round2(v[1])} ${round2(b[0])} ${round2(b[1])}`;
      });
      d += "Z";
    }
    return d;
  }
  var PUBLIC_LANDMARK_KINDS = new Set(LANDMARK_KINDS.filter((k) => k !== "server"));

  // src/mapRenderer.ts
  var CELL = 60;
  var HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
  var MAX_LAYOUT_COLS = 80;
  var MAX_LAYOUT_ROWS = 64;
  var MAX_PC_ID = 99999;
  function normState(state) {
    const s = String(state || "").toLowerCase();
    if (s === "occupied") return "busy";
    if (s === "free" || s === "busy" || s === "reserved" || s === "maintenance" || s === "offline") return s;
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
      zones: (raw.zones || []).filter((z) => z && Number.isFinite(z.x) && Number.isFinite(z.y) && Number.isFinite(z.w) && Number.isFinite(z.h)).map((z) => {
        const cells = Array.isArray(z.cells) ? z.cells.filter((c) => Array.isArray(c) && Number.isInteger(c[0]) && Number.isInteger(c[1])).slice(0, 1024) : [];
        const tag = Number.isFinite(z.tagX) && Number.isFinite(z.tagY) ? { tagX: z.tagX, tagY: z.tagY } : {};
        return { name: str(z.name), x: z.x, y: z.y, w: z.w, h: z.h, color: str(z.color), ...cells.length ? { cells } : {}, ...tag };
      })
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
        return "";
    }
    return `
      <g class="map-landmark map-landmark--${esc(m.kind)}" transform="translate(${mx}, ${my})" aria-hidden="true">
        <g${rotAttr}>${glyph}</g>
        ${textLabel ? `<text x="0" y="${rot === 180 ? -24 : 22}" text-anchor="middle" class="map-landmark__label${textAccent ? " map-landmark__label--accent" : ""}">${esc(textLabel)}</text>` : ""}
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
      const paint = `fill="${color}" fill-opacity="0.12" stroke="${color}" stroke-opacity="0.65" stroke-width="1.5"`;
      const shape = zoneHasCells(z) ? `<path class="map-zbox__dyn-rect" d="${zoneOutlinePath(z, CELL, 4, 10)}" fill-rule="evenodd" ${paint}/>` : `<rect class="map-zbox__dyn-rect" x="${zx}" y="${zy}" width="${zw}" height="${zh}" rx="10" ${paint}/>`;
      const tag = zoneTagPoint(z);
      const tx = tag.x * CELL + 4;
      const ty = tag.y * CELL + 4;
      return `
          <g class="map-zbox map-zbox--dyn" aria-hidden="true">
            ${shape}
            ${z.name ? `<text class="map-zbox__dyn-label" x="${tx + 10}" y="${ty + 16}" fill="${color}">${esc(z.name)}</text>` : ""}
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
      const inStreamZone = layout.zones.some((z) => /stream/i.test(z.name || "") && zoneContainsCell(z, slot.x, slot.y));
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

  // src/scenes/hud.ts
  var NO_HUD = { clock: false, free: false, busy: false };
  function hudOf(state) {
    return state.hud ?? NO_HUD;
  }
  function hudSig(state) {
    const hud = hudOf(state);
    return `hud:${hud.clock ? 1 : 0}${hud.free ? 1 : 0}${hud.busy ? 1 : 0}`;
  }
  function clockHtml(state, cls = "tv-clock") {
    if (!hudOf(state).clock) return "";
    return `<div class="${esc(cls)}" aria-live="off">${esc(state.i18n.formatClubTime(state.now))}</div>`;
  }
  function hallCounts(state) {
    const pcs = state.status && Array.isArray(state.status.pcs) ? state.status.pcs : [];
    if (!pcs.length) return { free: null, busy: null };
    let free = 0;
    let busy = 0;
    for (const pc of pcs) {
      const st = state.mapRenderer.normState(pc.state);
      if (st === "free") free++;
      else if (st === "busy") busy++;
    }
    return { free, busy };
  }
  function countersHtml(state, rowClass = "tv-kpi-row") {
    const hud = hudOf(state);
    if (!hud.free && !hud.busy) return "";
    const { free, busy } = hallCounts(state);
    const kpi = (cls, n) => `<span class="tv-kpi tv-kpi--${cls}"><b>${n === null ? "\u2014" : esc(n)}</b><small>${esc(state.i18n.ui(`availability.state.${cls}`))}</small></span>`;
    return `<div class="${esc(rowClass)}">${hud.free ? kpi("free", free) : ""}${hud.busy ? kpi("busy", busy) : ""}</div>`;
  }
  function updatedText(state, updated) {
    if (!updated) return state.i18n.ui("availability.tv.loading");
    return hudOf(state).clock ? state.i18n.ui("availability.updated", { time: state.i18n.formatClubTime(updated) }) : "";
  }

  // src/scenes/mediaHelpers.ts
  var SAFE_RASTER_DATA_RE = /^data:image\/(?:webp|jpeg|jpg|png);base64,[A-Za-z0-9+/=]+$/i;
  var SAFE_LAN_DATA_RE = /^data:image\/(?:webp|jpeg|jpg|png|svg\+xml);base64,[A-Za-z0-9+/=]+$/i;
  var SAFE_RASTER_LOCAL_RE = /^\/tv-assets\/[a-f0-9]{16}\.(?:webp|jpg|jpeg|png)$/i;
  var SAFE_LAN_LOCAL_RE = /^\/tv-assets\/[a-f0-9]{16}\.(?:webp|jpg|jpeg|png|svg|mp4|webm)$/i;
  var SAFE_MEDIA_RE = /^\/media\/[a-f0-9]{16,64}\.(?:webp|jpg|png|mp4|webm)$/i;
  var SAFE_MEDIA_IMG_RE = /^\/media\/[a-f0-9]{16,64}\.(?:webp|jpg|png)$/i;
  var SAFE_BG_LOCAL_ASSET_RE = /^(?:\/tv-assets\/[a-f0-9]{16}|\/media\/[a-f0-9]{16,64}|(?:\.?\/)?assets\/[a-zA-Z0-9._/-]+)\.(?:webp|jpg|jpeg|png)$/i;
  var HEX_COLOR_RE2 = /^#[0-9a-fA-F]{6}$/;
  function safeImgSrc(src, kioskCfg) {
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
  function qrCardScope(c) {
    const raw = typeof c.scope === "string" ? c.scope.trim().toLowerCase() : "";
    if (raw === "lan" || raw === "public" || raw === "both") return raw;
    return isWifiQrText(c.qrText) || looksLikeWifiLabel(c.label, c.sublabel) ? "lan" : "both";
  }
  function isCardForScreen(c, mode) {
    if (!c || typeof c !== "object" || c.enabled === false) return false;
    const scope = qrCardScope(c);
    if (mode === "lan") return scope !== "public";
    return scope !== "lan" && !isWifiQrText(c.qrText) && !isWifiQrText(c.label) && !isWifiQrText(c.sublabel);
  }
  function resolveQrSrc(card, kioskCfg, screenId, qrApi) {
    if (card.qrSource === "upload") {
      return safeImgSrc(card.qrImageDataUrl, kioskCfg);
    }
    if (card.qrText) {
      const rawText = String(card.qrText);
      const targetText = isWifiQrText(rawText) ? rawText : appendTvQrUtm(rawText, screenId, kioskCfg.siteUrl);
      if (qrApi && typeof qrApi.toDataUrl === "function") {
        try {
          return qrApi.toDataUrl(targetText);
        } catch {
          return "";
        }
      }
      if (kioskCfg.mode === "lan") {
        return `${kioskCfg.qrUrl}?text=${encodeURIComponent(targetText)}`;
      }
    }
    return "";
  }
  function filterActiveSlides(rawSlides, kioskCfg, filterTag, nowMs = Date.now(), tz = "Europe/Warsaw") {
    const tag = filterTag ? filterTag.trim().toLowerCase() : "";
    return (Array.isArray(rawSlides) ? rawSlides : []).filter((s) => {
      if (!s || s.enabled === false || !safeImgSrc(s.imageDataUrl, kioskCfg)) return false;
      if (!isSlideActiveAt(s, nowMs, tz)) return false;
      if (!tag) return true;
      const tags = Array.isArray(s.tags) ? s.tags.map((t) => String(t).trim().toLowerCase()) : [];
      return tags.includes(tag);
    });
  }
  function slideSignature(slides, extra = "") {
    const refSig = (v) => {
      const s = typeof v === "string" ? v : "";
      return s.length <= 48 ? s : `${s.length}:${s.slice(0, 24)}:${s.slice(-16)}`;
    };
    return JSON.stringify({
      extra,
      slides: slides.map(
        (s) => `${s.id}:${s.enabled}:${s.mode}:${s.title}:${s.subtitle}:${s.durationSec}:${s.focusX ?? 50}:${s.focusY ?? 50}:${s.zoom ?? 1}:${(s.tags || []).join(",")}:${refSig(s.imageDataUrl)}:${s.startAt ?? ""}:${s.endAt ?? ""}:${(s.days || []).join(",")}:${s.timeFrom ?? ""}:${s.timeTo ?? ""}`
      )
    });
  }
  function computeZoneGroups(status, mapRenderer, i18n) {
    if (!status || !Array.isArray(status.pcs) || !status.pcs.length) {
      return [
        { key: "Standard", label: i18n.zoneTitle("Standard"), free: 0, total: 20, stream: false },
        { key: "Streamer", label: i18n.zoneTitle("Streamer"), free: 0, total: 2, stream: true }
      ];
    }
    const groups = [];
    for (const raw of status.pcs) {
      if (!raw || typeof raw !== "object") continue;
      const state = mapRenderer.normState(raw.state);
      const key = raw.zone || "";
      let group = groups.find((g) => g.key === key);
      if (!group) {
        group = {
          key,
          label: i18n.zoneTitle(key) || i18n.ui("availability.otherZone"),
          free: 0,
          total: 0,
          stream: /stream/i.test(key)
        };
        groups.push(group);
      }
      group.total += 1;
      if (state === "free") group.free += 1;
    }
    return groups;
  }
  function resolveClubStreamEmbedUrl(rawUrl, parentHost, muted) {
    const resolved = resolveStreamEmbedUrl(rawUrl, parentHost, muted);
    return resolved ? { provider: resolved.provider, embedUrl: resolved.embedUrl } : null;
  }
  function isWeekendTariffNow(i18n) {
    const { day, hour } = i18n.clubDayAndMinute();
    if (day === 5 || day === 6 || day === 0) return true;
    if (day === 1 && hour < 6) return true;
    return false;
  }
  function resolveActiveTariffLabel(content, i18n) {
    const weekend = isWeekendTariffNow(i18n);
    const zones = Array.isArray(content?.zones) ? content.zones : [];
    for (const z of zones) {
      if (!z || !Array.isArray(z.rates) || z.rates.length < 2) continue;
      const candidate = weekend ? z.rates[1] : z.rates[0];
      if (candidate?.days) return i18n.t(candidate.days);
    }
    return weekend ? i18n.ui("availability.scenes.weekendTariff") : i18n.ui("availability.scenes.weekdayTariff");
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
  function summarizeReservedPcs(status, mapRenderer, i18n) {
    if (!status || !Array.isArray(status.pcs)) return { count: 0, labelText: "" };
    const reserved = status.pcs.filter((p) => mapRenderer.normState(p?.state) === "reserved");
    if (!reserved.length) return { count: 0, labelText: "" };
    const parts = reserved.slice(0, 4).map((p) => {
      const num = typeof p.pos === "number" && Number.isInteger(p.pos) ? p.pos : typeof p.id === "number" && Number.isInteger(p.id) ? p.id : String(p.id ?? p.name ?? "").replace(/^.*:/, "");
      const fromDate = p.reservedFrom ? parseUpdatedDate(p.reservedFrom) : p.since ? parseUpdatedDate(p.since) : null;
      const sinceTxt = fromDate ? i18n.ui("availability.since.reserved", { time: i18n.formatClubTime(fromDate) }) : "";
      return sinceTxt ? `PC ${num} (${sinceTxt})` : `PC ${num}`;
    });
    const suffix = reserved.length > 4 ? ` +${reserved.length - 4}` : "";
    return { count: reserved.length, labelText: `${parts.join(" \xB7 ")}${suffix}` };
  }

  // src/scenes/announcement.ts
  function resolveAnnouncementText(raw, lang) {
    if (typeof raw === "string") return raw.trim();
    if (!raw || typeof raw !== "object") return "";
    const mappedLang = lang === "uk" ? "ua" : lang;
    const candidate = (mappedLang === "pl" ? raw.pl : mappedLang === "ua" ? raw.ua : mappedLang === "en" ? raw.en : void 0) ?? raw.pl ?? raw.ua ?? raw.en ?? "";
    return String(candidate).trim();
  }
  function createAnnouncementScene() {
    let lastSig = "";
    return {
      type: "announcement",
      render(state) {
        const stage = document.getElementById("tvSceneStage");
        if (!stage) return;
        const site = state.siteCfg.site ?? {};
        const opts = state.scene.options ?? {};
        const overlay = state.announcement;
        const sevRaw = overlay?.severity ?? opts.severity;
        const sev = sevRaw === "urgent" || sevRaw === "warn" ? sevRaw : "info";
        const overlayBody = overlay ? resolveAnnouncementText(overlay.text, state.i18n.getLang()) : "";
        const untilMs = overlay?.until ? Date.parse(overlay.until) : NaN;
        const untilText = Number.isFinite(untilMs) ? state.i18n.ui("availability.scenes.untilTime", { time: state.i18n.formatClubTime(new Date(untilMs)) }) : "";
        const title = overlay ? overlayBody || state.i18n.ui("availability.scenes.announcementTitle") : opts.title?.trim() || state.scene.name || state.i18n.ui("availability.scenes.announcementTitle");
        const body = overlay ? untilText : opts.body?.trim() || "";
        const badgeLabel = overlay ? state.i18n.ui("availability.scenes.emergencyBadge") : sev.toUpperCase();
        const hasPcs = Boolean(state.status && Array.isArray(state.status.pcs) && state.status.pcs.length);
        const groups = computeZoneGroups(state.status, state.mapRenderer, state.i18n);
        const pillsHtml = groups.map((g) => {
          const val = hasPcs ? `${esc(g.free)}/${esc(g.total)}` : `\u2014/${esc(g.total)}`;
          return `<span class="tv-zpill${g.stream ? " tv-zpill--stream" : ""}${hasPcs && g.free > 0 ? " is-avail" : ""}"><b>${esc(g.label)}:</b> <span>${val}</span></span>`;
        }).join("");
        const heading = state.i18n.ui("availability.scenes.announcementTitle");
        const sevLabel = overlay ? state.i18n.ui("availability.scenes.emergencyBadge") : state.i18n.ui(`availability.scenes.severity.${sev}`);
        const sig = `${state.scene.id}|${hudSig(state)}|${site.logo || ""}|${site.name || ""}|${heading}|${sevLabel}|${sev}|${title}|${body}|${pillsHtml}`;
        if (sig === lastSig && stage.querySelector(".tv-scene--announcement")) {
          const clockEl = stage.querySelector(".tv-clock");
          if (clockEl) clockEl.textContent = state.i18n.formatClubTime(state.now);
          return;
        }
        lastSig = sig;
        stage.innerHTML = `
        <div class="tv-scene tv-scene--announcement">
          <header class="tv-top">
            <div class="tv-brand">
              <img class="tv-brand__logo" src="${esc(site.logo || "assets/logo.svg")}" alt="" width="54" height="54">
              <div class="tv-brand__text">
                <span class="tv-brand__name">${esc(site.name || "VADE")}</span>
                <h1 class="tv-brand__title">${esc(heading)}</h1>
              </div>
            </div>
            ${clockHtml(state)}
          </header>

          <main class="tv-announce-stage">
            <div class="tv-announce-card tv-announce-card--${sev}">
              <span class="tv-announce-badge tv-announce-badge--${sev}">${esc(sevLabel)}</span>
              <h2 class="tv-announce-title">${esc(title)}</h2>
              ${body ? `<p class="tv-announce-body">${esc(body)}</p>` : ""}
            </div>
          </main>

          <footer class="tv-bottom">
            <div class="tv-zones">${pillsHtml}</div>
          </footer>
        </div>`;
      },
      destroy() {
        lastSig = "";
        const stage = document.getElementById("tvSceneStage");
        if (stage) stage.innerHTML = "";
      }
    };
  }

  // src/scenes/mapOnly.ts
  function createMapOnlyScene() {
    let lastSig = "";
    return {
      type: "map_only",
      render(state) {
        const stage = document.getElementById("tvSceneStage");
        if (!stage) return;
        const site = state.siteCfg.site ?? {};
        const hasPcs = Boolean(state.status && Array.isArray(state.status.pcs) && state.status.pcs.length);
        const groups = computeZoneGroups(state.status, state.mapRenderer, state.i18n);
        const byNum = state.status ? state.mapRenderer.indexPcs(state.status.pcs) : /* @__PURE__ */ new Map();
        const updatedText2 = updatedText(state, state.status ? parseUpdatedDate(state.status.updated) : null);
        const kpiHtml = countersHtml(state);
        const zoneCardsHtml = groups.map((g) => {
          const val = hasPcs ? `${esc(g.free)}` : "\u2014";
          const tot = `/ ${esc(g.total)}`;
          const cls = `tv-maponly-card${g.stream ? " tv-maponly-card--stream" : ""}${hasPcs && g.free > 0 ? " is-avail" : ""}`;
          return `
            <div class="${cls}">
              <div class="tv-maponly-card__name">${esc(g.label)}</div>
              <div class="tv-maponly-card__nums"><strong>${val}</strong><span>${tot}</span></div>
            </div>`;
        }).join("");
        const svgHtml = state.mapReady ? state.mapRenderer.renderSvg(byNum, {
          interactive: false,
          svgClass: "tv-map__svg",
          labels: state.mapLabels
        }) : "";
        const reservedSummary = summarizeReservedPcs(state.status, state.mapRenderer, state.i18n);
        const legendItems = [
          { cls: "free", label: state.i18n.ui("availability.state.free") },
          { cls: "busy", label: state.i18n.ui("availability.state.busy") },
          ...reservedSummary.count > 0 ? [{ cls: "reserved", label: state.i18n.ui("availability.state.reserved") }] : [],
          { cls: "maint", label: state.i18n.ui("availability.state.maintenance") },
          { cls: "off", label: state.i18n.ui("availability.state.offline") }
        ];
        const legendHtml = `${legendItems.map(
          (item) => `<span class="tv-key tv-key--${item.cls}"><i aria-hidden="true"></i><span>${esc(item.label)}</span></span>`
        ).join("")}${reservedSummary.labelText ? `<span class="tv-reserved-note">${esc(reservedSummary.labelText)}</span>` : ""}`;
        const titleText = state.i18n.ui("availability.tv.title");
        const sig = `${state.scene.id}|${hudSig(state)}|${site.logo || ""}|${site.name || ""}|${titleText}|${kpiHtml}|${zoneCardsHtml}|${svgHtml}|${legendHtml}`;
        if (sig === lastSig && stage.querySelector(".tv-scene--map-only")) {
          const clockEl = stage.querySelector(".tv-clock");
          if (clockEl) clockEl.textContent = state.i18n.formatClubTime(state.now);
          const updEl = stage.querySelector(".tv-updated");
          if (updEl) updEl.textContent = updatedText2;
          return;
        }
        lastSig = sig;
        stage.innerHTML = `
        <div class="tv-scene tv-scene--map-only">
          <header class="tv-top">
            <div class="tv-brand">
              <img class="tv-brand__logo" src="${esc(site.logo || "assets/logo.svg")}" alt="" width="54" height="54">
              <div class="tv-brand__text">
                <span class="tv-brand__name">${esc(site.name || "VADE")}</span>
                <h1 class="tv-brand__title">${esc(titleText)}</h1>
              </div>
            </div>
            <div class="tv-maponly-cards">${kpiHtml}${zoneCardsHtml}</div>
            ${clockHtml(state)}
          </header>
          <main class="tv-stage tv-stage--full" aria-live="polite">${svgHtml}</main>
          <footer class="tv-bottom">
            <div class="tv-legend">${legendHtml}</div>
            <div class="tv-meta"><span class="tv-updated">${esc(updatedText2)}</span></div>
          </footer>
        </div>`;
      },
      destroy() {
        lastSig = "";
        const stage = document.getElementById("tvSceneStage");
        if (stage) stage.innerHTML = "";
      }
    };
  }

  // src/scenes/carousel.ts
  var VIDEO_EXT_RE = /\.(?:mp4|webm)$/i;
  function isVideoSrc(src) {
    return VIDEO_EXT_RE.test(src);
  }
  function buildSlidesHtml(slides, kioskCfg, opts = {}) {
    const singleLoop = opts.singleLoopVideo !== false && slides.length <= 1;
    const includeScrim = opts.includeScrimText !== false;
    const titleCls = opts.largeText ? "tv-slide__title tv-slide__title--lg" : "tv-slide__title";
    const subCls = opts.largeText ? "tv-slide__sub tv-slide__sub--lg" : "tv-slide__sub";
    return slides.map((s, i) => {
      const imgSrc = safeImgSrc(s.imageDataUrl, kioskCfg);
      const isVideo = isVideoSrc(imgSrc);
      const withText = includeScrim && s.mode === "with_text" && (s.title || s.subtitle);
      const videoAttrs = singleLoop ? 'autoplay loop muted playsinline preload="auto"' : 'muted playsinline preload="auto"';
      return `
        <div class="tv-slide${i === 0 ? " is-active" : ""}">
          ${isVideo ? `<video class="tv-slide__img" src="${esc(imgSrc)}" ${videoAttrs}></video>` : `<img class="tv-slide__img" src="${esc(imgSrc)}" alt="${esc(s.title || "VADE")}">`}
          ${withText ? `<div class="tv-slide__scrim">
                  ${s.title ? `<h2 class="${titleCls}">${esc(s.title)}</h2>` : ""}
                  ${s.subtitle ? `<p class="${subCls}">${esc(s.subtitle)}</p>` : ""}
                </div>` : ""}
        </div>`;
    }).join("");
  }
  function applySlideCrop(container, slides) {
    if (!container || typeof container.querySelectorAll !== "function") return;
    const mediaNodes = container.querySelectorAll(".tv-slide__img");
    if (!mediaNodes || !mediaNodes.length) return;
    for (let i = 0; i < mediaNodes.length && i < slides.length; i++) {
      const mediaEl = mediaNodes[i];
      const s = slides[i];
      if (!mediaEl || !mediaEl.style || !s) continue;
      const fx = typeof s.focusX === "number" && Number.isFinite(s.focusX) ? Math.min(100, Math.max(0, s.focusX)) : 50;
      const fy = typeof s.focusY === "number" && Number.isFinite(s.focusY) ? Math.min(100, Math.max(0, s.focusY)) : 50;
      const zoom = typeof s.zoom === "number" && Number.isFinite(s.zoom) ? Math.min(2, Math.max(1, s.zoom)) : 1;
      mediaEl.style.objectPosition = `${fx}% ${fy}%`;
      mediaEl.style.transformOrigin = `${fx}% ${fy}%`;
      mediaEl.style.transform = zoom > 1 ? `scale(${zoom})` : "";
    }
  }
  function createSlideCarousel(getContainer) {
    let timer = null;
    let cleanupVideo = null;
    let activeSlides = [];
    let defaultDuration = 8;
    const stop = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      if (cleanupVideo) {
        cleanupVideo();
        cleanupVideo = null;
      }
    };
    const setBarProgress = (container, durationSec, animate) => {
      const bar = container.querySelector?.(".tv-slide__bar");
      if (!bar || !bar.style) return;
      bar.style.transition = "none";
      bar.style.width = "0%";
      void bar.offsetWidth;
      if (animate && durationSec > 0) {
        bar.style.transition = `width ${durationSec}s linear`;
        bar.style.width = "100%";
      } else {
        bar.style.width = "100%";
      }
    };
    const showAt = (idx) => {
      stop();
      const container = getContainer();
      if (!container || !activeSlides.length) return;
      const activeIdx = (idx % activeSlides.length + activeSlides.length) % activeSlides.length;
      container.querySelectorAll?.(".tv-slide").forEach((el2, i) => el2.classList?.toggle("is-active", i === activeIdx));
      container.querySelectorAll?.(".tv-slide__dot").forEach((el2, i) => el2.classList?.toggle("is-active", i === activeIdx));
      const slideNodes = container.querySelectorAll?.(".tv-slide") ?? [];
      for (let i = 0; i < slideNodes.length; i++) {
        if (i === activeIdx) continue;
        const otherVid = slideNodes[i]?.querySelector?.("video");
        if (otherVid && typeof otherVid.pause === "function") {
          try {
            otherVid.pause();
          } catch {
          }
        }
      }
      const activeSlideEl = slideNodes[activeIdx];
      const videoEl = activeSlideEl?.querySelector?.("video");
      const current = activeSlides[activeIdx];
      const fallbackSec = Math.min(30, Math.max(5, Number(current?.durationSec) || defaultDuration));
      if (videoEl) {
        try {
          videoEl.loop = activeSlides.length <= 1;
          videoEl.muted = true;
          if (Number.isFinite(videoEl.currentTime)) videoEl.currentTime = 0;
        } catch {
        }
        if (activeSlides.length > 1) {
          let finished = false;
          const advanceOnce = () => {
            if (finished) return;
            finished = true;
            showAt(activeIdx + 1);
          };
          const applyVideoBar = () => {
            const d = Number(videoEl.duration);
            if (Number.isFinite(d) && d > 0) {
              setBarProgress(container, d, true);
              if (timer !== null) clearTimeout(timer);
              timer = setTimeout(advanceOnce, Math.ceil(d * 1e3) + 1e3);
            } else {
              setBarProgress(container, fallbackSec, true);
            }
          };
          const onEnded = () => advanceOnce();
          const onError = () => advanceOnce();
          const onMeta = () => applyVideoBar();
          videoEl.addEventListener?.("ended", onEnded);
          videoEl.addEventListener?.("error", onError);
          videoEl.addEventListener?.("loadedmetadata", onMeta);
          cleanupVideo = () => {
            videoEl.removeEventListener?.("ended", onEnded);
            videoEl.removeEventListener?.("error", onError);
            videoEl.removeEventListener?.("loadedmetadata", onMeta);
          };
          applyVideoBar();
          if (timer === null) {
            timer = setTimeout(advanceOnce, 12e4);
          }
        } else {
          setBarProgress(container, fallbackSec, false);
        }
        if (typeof videoEl.play === "function") {
          try {
            const p = videoEl.play();
            if (p && typeof p.catch === "function") {
              void p.catch(() => void 0);
            }
          } catch {
          }
        }
        return;
      }
      setBarProgress(container, fallbackSec, activeSlides.length > 1);
      if (activeSlides.length > 1) {
        timer = setTimeout(() => showAt(activeIdx + 1), fallbackSec * 1e3);
      }
    };
    return {
      start(slides, defaultSec) {
        activeSlides = slides;
        defaultDuration = defaultSec;
        showAt(0);
      },
      stop
    };
  }

  // src/scenes/mapPromo.ts
  function createMapPromoScene() {
    let lastRightSig = "";
    let lastLegendHtml = "";
    let lastZonesHtml = "";
    let lastMapSvgHtml = "";
    const carousel = createSlideCarousel(() => document.getElementById("tvBanners"));
    return {
      type: "map_promo",
      render(state) {
        const rootEl = document.getElementById("tvRoot");
        const logoEl = document.getElementById("tvLogo");
        const brandEl = document.getElementById("tvBrand");
        const titleEl = document.getElementById("tvTitle");
        const zonesEl = document.getElementById("tvZones");
        const mapEl = document.getElementById("tvMap");
        const legendEl = document.getElementById("tvLegend");
        const clockEl = document.getElementById("tvClock");
        const updatedEl = document.getElementById("tvUpdated");
        const rightEl = document.getElementById("tvRight");
        const bannersEl = document.getElementById("tvBanners");
        const qrRowEl = document.getElementById("tvQrRow");
        const site = state.siteCfg.site ?? {};
        if (logoEl && site.logo) logoEl.src = site.logo;
        if (brandEl) brandEl.textContent = site.name || "VADE";
        if (titleEl) titleEl.textContent = state.i18n.ui("availability.tv.title");
        if (clockEl) {
          const showClock = hudOf(state).clock;
          clockEl.hidden = !showClock;
          clockEl.textContent = showClock ? state.i18n.formatClubTime(state.now) : "";
        }
        const reservedSummary = summarizeReservedPcs(state.status, state.mapRenderer, state.i18n);
        if (legendEl) {
          const legendItems = [
            { cls: "free", label: state.i18n.ui("availability.state.free") },
            { cls: "busy", label: state.i18n.ui("availability.state.busy") },
            ...reservedSummary.count > 0 ? [{ cls: "reserved", label: state.i18n.ui("availability.state.reserved") }] : [],
            { cls: "maint", label: state.i18n.ui("availability.state.maintenance") },
            { cls: "off", label: state.i18n.ui("availability.state.offline") }
          ];
          const keysHtml = legendItems.map(
            (item) => `<span class="tv-key tv-key--${item.cls}"><i aria-hidden="true"></i><span>${esc(item.label)}</span></span>`
          ).join("");
          const resNoteHtml = reservedSummary.labelText ? `<span class="tv-reserved-note">${esc(reservedSummary.labelText)}</span>` : "";
          const nextLegendHtml = `${keysHtml}${resNoteHtml}`;
          if (nextLegendHtml !== lastLegendHtml) {
            lastLegendHtml = nextLegendHtml;
            legendEl.innerHTML = nextLegendHtml;
          }
        }
        if (zonesEl) {
          const hasPcs = Boolean(state.status && Array.isArray(state.status.pcs) && state.status.pcs.length);
          const groups = computeZoneGroups(state.status, state.mapRenderer, state.i18n);
          const zonePillsHtml = groups.map((g) => {
            const countText = hasPcs ? `${esc(g.free)}/${esc(g.total)}` : `\u2014/${esc(g.total)}`;
            const availCls = hasPcs && g.free > 0 ? " is-avail" : "";
            return `<span class="tv-zpill${g.stream ? " tv-zpill--stream" : ""}${availCls}"><b>${esc(g.label)}:</b> <span>${countText}</span></span>`;
          }).join("");
          const nextZonesHtml = `${countersHtml(state)}${zonePillsHtml}`;
          if (nextZonesHtml !== lastZonesHtml) {
            lastZonesHtml = nextZonesHtml;
            zonesEl.innerHTML = nextZonesHtml;
          }
        }
        if (mapEl && state.mapReady) {
          const byNum = state.status ? state.mapRenderer.indexPcs(state.status.pcs) : /* @__PURE__ */ new Map();
          const nextMapSvg = state.mapRenderer.renderSvg(byNum, {
            interactive: false,
            svgClass: "tv-map__svg",
            labels: state.mapLabels
          });
          if (nextMapSvg !== lastMapSvgHtml) {
            lastMapSvgHtml = nextMapSvg;
            mapEl.innerHTML = nextMapSvg;
          }
        }
        if (updatedEl) {
          updatedEl.textContent = updatedText(state, state.status ? parseUpdatedDate(state.status.updated) : null);
        }
        if (!rootEl || !rightEl || !bannersEl || !qrRowEl) return;
        const slides = filterActiveSlides(state.activeSlides, state.kioskCfg, void 0, state.now.getTime(), state.timeZone);
        const cardsWithQr = [];
        for (const c of Array.isArray(state.cfg.qrCards) ? state.cfg.qrCards : []) {
          if (!isCardForScreen(c, state.kioskCfg.mode)) continue;
          const qrSrc = resolveQrSrc(c, state.kioskCfg, state.screenId, state.qrApi);
          if (!qrSrc) continue;
          cardsWithQr.push({ card: c, qrSrc });
          if (cardsWithQr.length >= 4) break;
        }
        const refSig = (v) => {
          const s = typeof v === "string" ? v : "";
          return s.length <= 48 ? s : `${s.length}:${s.slice(0, 24)}:${s.slice(-16)}`;
        };
        const cardsSig = cardsWithQr.map(
          ({ card: c }) => `${c.id}:${c.enabled}:${c.scope || "both"}:${c.label}:${c.sublabel}:${c.qrSource}:${c.qrText}:${c.bgType}:${c.bgColor}:${c.accentColor || ""}:${refSig(c.qrImageDataUrl)}:${refSig(c.bgImageDataUrl)}`
        ).join("|");
        const sig = `${state.scene.id}:${state.screenId}:${state.kioskCfg.siteUrl}:${state.cfg.lang}:${state.cfg.defaultSlideDurationSec}:${slideSignature(slides, cardsSig)}`;
        if (sig === lastRightSig) return;
        lastRightSig = sig;
        carousel.stop();
        if (!slides.length && !cardsWithQr.length) {
          rightEl.hidden = true;
          rootEl.classList.add("tv--map-only");
          bannersEl.innerHTML = "";
          qrRowEl.innerHTML = "";
          return;
        }
        rootEl.classList.remove("tv--map-only");
        rightEl.hidden = false;
        if (slides.length) {
          const slidesHtml = buildSlidesHtml(slides, state.kioskCfg);
          const dotsHtml = slides.length > 1 ? `<div class="tv-slide__dots">${slides.map((_, i) => `<span class="tv-slide__dot${i === 0 ? " is-active" : ""}"></span>`).join("")}</div>` : "";
          bannersEl.innerHTML = `${slidesHtml}${dotsHtml}<div class="tv-slide__bar-track"><div class="tv-slide__bar"></div></div>`;
          applySlideCrop(bannersEl, slides);
          const defaultSec = Math.min(30, Math.max(5, Number(state.cfg.defaultSlideDurationSec) || 8));
          carousel.start(slides, defaultSec);
        } else {
          bannersEl.innerHTML = `
          <div class="tv-promo-fallback">
            <img src="${esc(site.logo || "assets/logo.svg")}" alt="">
            <div class="tv-promo-fallback__name">${esc(site.name || "VADE")}</div>
            <div class="tv-promo-fallback__tag">${esc(state.i18n.t(site.tagline))}</div>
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
          qrRowEl.innerHTML = cardMeta.map(
            ({ card, qrSrc, bgImg }) => `
              <div class="tv-qr-card${bgImg ? " tv-qr-card--has-bg" : ""}">
                <div class="tv-qr-card__box">
                  ${qrSrc ? `<img src="${esc(qrSrc)}" alt="${esc(card.label || "QR")}">` : ""}
                </div>
                <div class="tv-qr-card__text">
                  <div class="tv-qr-card__label">${esc(card.label || "")}</div>
                  ${card.sublabel ? `<div class="tv-qr-card__sub">${esc(card.sublabel)}</div>` : ""}
                </div>
              </div>`
          ).join("");
          qrRowEl.querySelectorAll(".tv-qr-card").forEach((node, idx) => {
            const meta = cardMeta[idx];
            const el2 = node;
            if (!meta) return;
            el2.style.setProperty("--tv-accent", meta.accentColor);
            el2.style.backgroundColor = meta.bgColor;
            if (meta.accentColor !== "#161b26") el2.style.borderColor = meta.accentColor;
            if (meta.bgImg) el2.style.backgroundImage = `url("${meta.bgImg}")`;
          });
        } else {
          qrRowEl.hidden = true;
          qrRowEl.innerHTML = "";
        }
      },
      destroy() {
        carousel.stop();
        lastRightSig = "";
        lastLegendHtml = "";
        lastZonesHtml = "";
        lastMapSvgHtml = "";
      }
    };
  }

  // src/scenes/night.ts
  function createNightScene() {
    let lastSlidesSig = "";
    const carousel = createSlideCarousel(() => document.getElementById("tvSceneStage"));
    return {
      type: "night",
      render(state) {
        const stage = document.getElementById("tvSceneStage");
        if (!stage) return;
        const tag = state.scene.options?.slideTag?.trim() || "night";
        const rawDim = Number(state.scene.options?.dimOpacity);
        const dimOpacity = Number.isFinite(rawDim) ? Math.min(0.9, Math.max(0, rawDim)) : 0.58;
        const slides = filterActiveSlides(state.activeSlides, state.kioskCfg, tag, state.now.getTime(), state.timeZone);
        const sig = `${state.scene.id}:${tag}:${hudSig(state)}:${state.cfg.defaultSlideDurationSec}:${slideSignature(slides)}`;
        const hasPcs = Boolean(state.status && Array.isArray(state.status.pcs) && state.status.pcs.length);
        const groups = computeZoneGroups(state.status, state.mapRenderer, state.i18n);
        const zonesHtml = groups.map((g) => {
          const count = hasPcs ? `${esc(g.free)}/${esc(g.total)}` : `\u2014/${esc(g.total)}`;
          return `<span class="tv-night__pill"><b>${esc(g.label)}:</b> ${count}</span>`;
        }).join("");
        if (sig === lastSlidesSig && stage.querySelector(".tv-scene--night")) {
          const sceneEl2 = stage.querySelector(".tv-scene--night");
          if (sceneEl2) sceneEl2.style.setProperty("--night-dim", String(dimOpacity));
          const clockEl = stage.querySelector(".tv-night__clock");
          if (clockEl) clockEl.textContent = state.i18n.formatClubTime(state.now);
          const zonesBox = stage.querySelector(".tv-night__zones");
          if (zonesBox) zonesBox.innerHTML = zonesHtml;
          const kpisBox = stage.querySelector(".tv-night__kpis");
          if (kpisBox) kpisBox.innerHTML = countersHtml(state);
          return;
        }
        lastSlidesSig = sig;
        carousel.stop();
        const slidesHtml = slides.length ? buildSlidesHtml(slides, state.kioskCfg, { includeScrimText: false }) : "";
        const site = state.siteCfg.site ?? {};
        stage.innerHTML = `
        <div class="tv-scene tv-scene--night">
          ${slides.length ? `<div class="tv-night__bg">${slidesHtml}</div>` : ""}
          <div class="tv-night__veil" aria-hidden="true"></div>
          <div class="tv-night__content">
            <div class="tv-night__card">
              <div class="tv-night__eyebrow">${esc(site.name || "VADE")} \xB7 ${esc(state.i18n.ui("availability.scenes.nightMode"))}</div>
              ${clockHtml(state, "tv-night__clock")}
              <div class="tv-night__kpis">${countersHtml(state)}</div>
              <div class="tv-night__zones">${zonesHtml}</div>
            </div>
          </div>
        </div>`;
        applySlideCrop(stage, slides);
        const sceneEl = stage.querySelector(".tv-scene--night");
        if (sceneEl) sceneEl.style.setProperty("--night-dim", String(dimOpacity));
        if (slides.length) {
          const defaultSec = Math.min(30, Math.max(5, Number(state.cfg.defaultSlideDurationSec) || 8));
          carousel.start(slides, defaultSec);
        }
      },
      destroy() {
        carousel.stop();
        lastSlidesSig = "";
        const stage = document.getElementById("tvSceneStage");
        if (stage) stage.innerHTML = "";
      }
    };
  }

  // src/scenes/prices.ts
  function isObj(v) {
    return v !== null && typeof v === "object" && !Array.isArray(v);
  }
  function priceText(v) {
    if (typeof v === "number") return Number.isFinite(v) ? String(Math.round(v * 100) / 100) : "";
    if (typeof v === "string") return v.trim().slice(0, 16);
    return "";
  }
  function clip(text, max) {
    return text.length > max ? `${text.slice(0, max - 1)}\u2026` : text;
  }
  function createPricesScene() {
    let lastSig = "";
    return {
      type: "prices",
      render(state) {
        const stage = document.getElementById("tvSceneStage");
        if (!stage) return;
        const site = state.siteCfg.site ?? {};
        const content = state.siteContent;
        const zones = (Array.isArray(content?.zones) ? content.zones : []).filter(isObj);
        const packages = state.scene.options?.showPackages === false ? [] : (Array.isArray(content?.packages) ? content.packages : []).filter(isObj);
        const tx = (v, max = 80) => clip(state.i18n.t(v), max);
        const weekendNow = isWeekendTariffNow(state.i18n);
        const activeTariffLabel = clip(resolveActiveTariffLabel(content, state.i18n), 40);
        const activeBadgeText = state.i18n.ui("availability.scenes.activeNow", { tariff: activeTariffLabel });
        const perHourLabel = state.i18n.ui("availability.scenes.perHour");
        const zonesHtml = zones.slice(0, 6).map((z) => {
          const zName = tx(z.name, 40);
          const badge = z.badge ? tx(z.badge, 24) : "";
          const unit = z.unit ? tx(z.unit, 16) : perHourLabel;
          const rates = (Array.isArray(z.rates) ? z.rates : []).filter(isObj).slice(0, 4);
          let ratesHtml = "";
          if (rates.length) {
            ratesHtml = rates.map((r, idx) => {
              const isActive = rates.length >= 2 ? weekendNow ? idx === 1 : idx === 0 : true;
              return `
                  <div class="tv-price-rate${isActive ? " is-active-rate" : ""}">
                    <div class="tv-price-rate__days">
                      <strong>${esc(tx(r.days, 40))}</strong>
                      ${r.hours ? `<span>${esc(tx(r.hours, 60))}</span>` : ""}
                    </div>
                    <div class="tv-price-rate__val">${esc(priceText(r.price))} <small>${esc(unit)}</small></div>
                  </div>`;
            }).join("");
          } else if (priceText(z.price)) {
            ratesHtml = `
              <div class="tv-price-rate is-active-rate">
                <div class="tv-price-rate__days"><strong>${esc(zName)}</strong></div>
                <div class="tv-price-rate__val">${esc(priceText(z.price))} <small>${esc(unit)}</small></div>
              </div>`;
          }
          const specsHtml = (Array.isArray(z.specs) ? z.specs : []).slice(0, 4).map((sp) => `<span class="tv-price-spec">${esc(tx(sp, 40))}</span>`).join("");
          return `
            <article class="tv-price-card${z.featured ? " is-featured" : ""}">
              <div class="tv-price-card__head">
                <h2 class="tv-price-card__title">${esc(zName)}</h2>
                ${badge ? `<span class="tv-price-badge">${esc(badge)}</span>` : ""}
              </div>
              <div class="tv-price-card__rates">${ratesHtml}</div>
              ${specsHtml ? `<div class="tv-price-card__specs">${specsHtml}</div>` : ""}
            </article>`;
        }).join("");
        const packagesHtml = packages.length ? `
          <section class="tv-packages-section">
            <h3 class="tv-packages-title">${esc(state.i18n.ui("availability.scenes.packagesTitle"))}</h3>
            <div class="tv-packages-grid">
              ${packages.slice(0, 4).map((p) => {
          const unit = p.unit ? tx(p.unit, 16) : "z\u0142";
          const details = [tx(p.details), tx(p.hours), tx(p.bonus)].filter(Boolean).join(" \xB7 ");
          return `
                    <div class="tv-package-card">
                      <div class="tv-package-card__top">
                        <strong>${esc(tx(p.name, 40))}</strong>
                        <span class="tv-package-card__price">${esc(priceText(p.price))} ${esc(unit)}</span>
                      </div>
                      ${details ? `<div class="tv-package-card__meta">${esc(details)}</div>` : ""}
                    </div>`;
        }).join("")}
            </div>
          </section>` : "";
        const titleText = state.i18n.ui("availability.scenes.pricesTitle");
        const sig = `${state.scene.id}|${hudSig(state)}|${site.logo || ""}|${site.name || ""}|${titleText}|${activeBadgeText}|${zonesHtml}|${packagesHtml}`;
        if (sig === lastSig && stage.querySelector(".tv-scene--prices")) {
          const clockEl = stage.querySelector(".tv-clock");
          if (clockEl) clockEl.textContent = state.i18n.formatClubTime(state.now);
          return;
        }
        lastSig = sig;
        stage.innerHTML = `
        <div class="tv-scene tv-scene--prices">
          <header class="tv-top">
            <div class="tv-brand">
              <img class="tv-brand__logo" src="${esc(site.logo || "assets/logo.svg")}" alt="" width="54" height="54">
              <div class="tv-brand__text">
                <span class="tv-brand__name">${esc(site.name || "VADE")}</span>
                <h1 class="tv-brand__title">${esc(titleText)}</h1>
              </div>
            </div>
            <div class="tv-active-tariff-pill">${esc(activeBadgeText)}</div>
            ${clockHtml(state)}
          </header>
          <main class="tv-prices-main">
            <div class="tv-prices-grid">${zonesHtml}</div>
            ${packagesHtml}
          </main>
        </div>`;
      },
      destroy() {
        lastSig = "";
        const stage = document.getElementById("tvSceneStage");
        if (stage) stage.innerHTML = "";
      }
    };
  }

  // src/scenes/promoFull.ts
  function createPromoFullScene() {
    let lastSig = "";
    const carousel = createSlideCarousel(() => document.getElementById("tvSceneStage"));
    return {
      type: "promo_full",
      render(state) {
        const stage = document.getElementById("tvSceneStage");
        if (!stage) return;
        const showClock = hudOf(state).clock && state.scene.options?.showClock !== false;
        const counters = countersHtml(state, "tv-promofull__kpis");
        const clockEl = stage.querySelector(".tv-promofull__clock");
        const slides = filterActiveSlides(state.activeSlides, state.kioskCfg, void 0, state.now.getTime(), state.timeZone);
        const sig = `${state.scene.id}:${showClock}:${hudSig(state)}:${state.cfg.defaultSlideDurationSec}:${state.cfg.lang}:${slideSignature(slides)}`;
        if (sig === lastSig) {
          if (clockEl && showClock) clockEl.textContent = state.i18n.formatClubTime(state.now);
          const kpisEl = stage.querySelector(".tv-promofull__kpis");
          if (kpisEl && counters) kpisEl.outerHTML = counters;
          return;
        }
        lastSig = sig;
        carousel.stop();
        const site = state.siteCfg.site ?? {};
        const cornerHud = showClock || counters ? `<div class="tv-promofull__hud">
               <span class="tv-promofull__brand">${esc(site.name || "VADE")}</span>
               ${counters}
               ${showClock ? `<span class="tv-promofull__clock">${esc(state.i18n.formatClubTime(state.now))}</span>` : ""}
             </div>` : "";
        if (slides.length) {
          const slidesHtml = buildSlidesHtml(slides, state.kioskCfg, { largeText: true });
          const dotsHtml = slides.length > 1 ? `<div class="tv-slide__dots">${slides.map((_, i) => `<span class="tv-slide__dot${i === 0 ? " is-active" : ""}"></span>`).join("")}</div>` : "";
          stage.innerHTML = `
          <div class="tv-scene tv-scene--promo-full">
            <div class="tv-promofull__frame">
              ${slidesHtml}
              ${dotsHtml}
              <div class="tv-slide__bar-track"><div class="tv-slide__bar"></div></div>
              ${cornerHud}
            </div>
          </div>`;
          applySlideCrop(stage, slides);
          const defaultSec = Math.min(30, Math.max(5, Number(state.cfg.defaultSlideDurationSec) || 8));
          carousel.start(slides, defaultSec);
        } else {
          stage.innerHTML = `
          <div class="tv-scene tv-scene--promo-full">
            <div class="tv-promofull__frame">
              <div class="tv-promo-fallback">
                <img src="${esc(site.logo || "assets/logo.svg")}" alt="">
                <div class="tv-promo-fallback__name">${esc(site.name || "VADE")}</div>
                <div class="tv-promo-fallback__tag">${esc(state.i18n.ui("availability.scenes.noPromoSlides"))}</div>
              </div>
              ${cornerHud}
            </div>
          </div>`;
        }
      },
      destroy() {
        carousel.stop();
        lastSig = "";
        const stage = document.getElementById("tvSceneStage");
        if (stage) stage.innerHTML = "";
      }
    };
  }

  // src/scenes/stream.ts
  function activeSiteStreamUrl(state) {
    const live = state.siteContent?.liveStream;
    if (!live || typeof live !== "object" || live.active !== true || typeof live.url !== "string") return "";
    if (live.autoOffAt != null && live.autoOffAt !== "") {
      const off = typeof live.autoOffAt === "number" ? live.autoOffAt : Date.parse(String(live.autoOffAt));
      if (Number.isFinite(off) && off <= state.now.getTime()) return "";
    }
    return live.url;
  }
  function createStreamScene() {
    let renderedEmbedUrl = "";
    const buildHudHtml = (state) => {
      const hasPcs = Boolean(state.status && Array.isArray(state.status.pcs) && state.status.pcs.length);
      const groups = computeZoneGroups(state.status, state.mapRenderer, state.i18n);
      const pills = groups.map((g) => {
        const val = hasPcs ? `${esc(g.free)}/${esc(g.total)}` : `\u2014/${esc(g.total)}`;
        return `<span class="tv-zpill${g.stream ? " tv-zpill--stream" : ""}${hasPcs && g.free > 0 ? " is-avail" : ""}"><b>${esc(g.label)}:</b> <span>${val}</span></span>`;
      }).join("");
      return `
      <div class="tv-stream__hud-left">
        <span class="tv-stream__live-badge">${esc(state.i18n.ui("availability.scenes.live"))}</span>
        <span class="tv-stream__hud-title">${esc(state.scene.name || state.i18n.ui("availability.scenes.liveStreamTitle"))}</span>
      </div>
      <div class="tv-stream__hud-zones">${countersHtml(state, "tv-kpi-row tv-kpi-row--sm")}${pills}</div>
      ${clockHtml(state, "tv-clock tv-clock--sm")}`;
    };
    return {
      type: "stream",
      render(state) {
        const stage = document.getElementById("tvSceneStage");
        if (!stage) return;
        const rawUrl = (state.scene.options?.streamUrl || activeSiteStreamUrl(state) || "").trim();
        const parentHost = typeof location !== "undefined" && location.hostname ? location.hostname : "localhost";
        const muted = state.scene.options?.muted !== false;
        const embed = resolveClubStreamEmbedUrl(rawUrl, parentHost, muted);
        const twitchBlockedInLan = Boolean(embed && embed.provider === "twitch" && state.kioskCfg.mode === "lan");
        const activeEmbed = twitchBlockedInLan ? null : embed;
        const nextUrl = activeEmbed ? activeEmbed.embedUrl : "";
        if (nextUrl && nextUrl === renderedEmbedUrl && stage.querySelector("iframe.tv-stream__frame")) {
          const hudEl = stage.querySelector("#tvStreamHud");
          if (hudEl) hudEl.innerHTML = buildHudHtml(state);
          return;
        }
        renderedEmbedUrl = nextUrl;
        const site = state.siteCfg.site ?? {};
        if (activeEmbed) {
          stage.innerHTML = `
          <div class="tv-scene tv-scene--stream">
            <div class="tv-stream__viewport">
              <iframe
                class="tv-stream__frame"
                src="${esc(activeEmbed.embedUrl)}"
                title="${esc(state.scene.name || state.i18n.ui("availability.scenes.liveStreamTitle"))}"
                allow="autoplay; fullscreen; picture-in-picture"
                sandbox="allow-scripts allow-same-origin allow-presentation"
                allowfullscreen
                referrerpolicy="strict-origin-when-cross-origin"
              ></iframe>
              <div class="tv-stream__hud" id="tvStreamHud">${buildHudHtml(state)}</div>
            </div>
          </div>`;
        } else {
          const emptyMsg = twitchBlockedInLan ? state.i18n.ui("availability.scenes.twitchSiteOnly") : state.i18n.ui("availability.scenes.noActiveStream");
          stage.innerHTML = `
          <div class="tv-scene tv-scene--stream">
            <div class="tv-stream__empty">
              <img class="tv-brand__logo" src="${esc(site.logo || "assets/logo.svg")}" alt="" width="72" height="72">
              <h2 class="tv-stream__empty-title">${esc(state.i18n.ui("availability.scenes.liveStreamTitle"))}</h2>
              <p class="tv-stream__empty-desc">${esc(emptyMsg)}</p>
            </div>
            <div class="tv-stream__hud" id="tvStreamHud">${buildHudHtml(state)}</div>
          </div>`;
        }
      },
      destroy() {
        renderedEmbedUrl = "";
        const stage = document.getElementById("tvSceneStage");
        if (stage) stage.innerHTML = "";
      }
    };
  }

  // src/scenes/tournament.ts
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== void 0) node.textContent = text;
    return node;
  }
  function roundTitle(round, roundsTotal, state) {
    const remaining = roundsTotal - round;
    if (remaining === 0) return state.i18n.ui("availability.scenes.tournamentFinal");
    if (remaining === 1) return state.i18n.ui("availability.scenes.tournamentSemifinal");
    if (remaining === 2) return state.i18n.ui("availability.scenes.tournamentQuarterfinal");
    if (remaining === 3) return state.i18n.ui("availability.scenes.tournamentRoundOf16");
    return state.i18n.ui("availability.scenes.tournamentRound", { n: round });
  }
  function displayTeam(name, state) {
    if (!name) return state.i18n.ui("availability.scenes.tournamentTbd");
    if (name === BYE_PARTICIPANT) return "BYE";
    return name;
  }
  function renderMatchCard(m, state) {
    const card = el(
      "div",
      `tv-trn-match${m.status === "live" ? " tv-trn-match--live" : ""}${m.status === "done" ? " tv-trn-match--done" : ""}`
    );
    card.dataset.matchId = m.id;
    const meta = el("div", "tv-trn-match__meta");
    if (m.status === "live") {
      meta.appendChild(el("span", "tv-trn-match__live", state.i18n.ui("availability.scenes.tournamentLiveBadge")));
    }
    if (m.pcIds && m.pcIds.length > 0) {
      meta.appendChild(el("span", "tv-trn-match__pcs", `PC ${m.pcIds.join(", ")}`));
    }
    if (meta.childElementCount > 0) card.appendChild(meta);
    const mkRow = (team, score, isWin) => {
      const row = el("div", `tv-trn-team${isWin ? " tv-trn-team--win" : ""}${team === BYE_PARTICIPANT ? " tv-trn-team--bye" : ""}`);
      row.appendChild(el("span", "tv-trn-team__name", displayTeam(team, state)));
      row.appendChild(el("span", "tv-trn-team__score", score !== void 0 ? String(score) : "\u2013"));
      return row;
    };
    card.appendChild(mkRow(m.teamA, m.scoreA, Boolean(m.winner && m.winner === m.teamA)));
    card.appendChild(mkRow(m.teamB, m.scoreB, Boolean(m.winner && m.winner === m.teamB)));
    return card;
  }
  function renderBracket(t, state) {
    const rounds = /* @__PURE__ */ new Map();
    let maxRound = 0;
    for (const m of t.matches) {
      const r = Math.max(1, Number(m.round) || 1);
      if (r > maxRound) maxRound = r;
      const list = rounds.get(r) ?? [];
      list.push(m);
      rounds.set(r, list);
    }
    const size = resolveBracketSize(Math.max(t.participants.length, (rounds.get(1)?.length ?? 0) * 2));
    const roundsTotal = Math.max(maxRound, Math.round(Math.log2(size)));
    const grid = el("div", `tv-bracket tv-bracket--${size}`);
    for (let r = 1; r <= roundsTotal; r++) {
      const col = el("section", `tv-bracket__round tv-bracket__round--r${r}`);
      col.appendChild(el("h3", "tv-bracket__round-title", roundTitle(r, roundsTotal, state)));
      const listWrap = el("div", "tv-bracket__matches");
      const list = (rounds.get(r) ?? []).slice().sort((a, b) => a.slot - b.slot);
      for (const m of list) {
        listWrap.appendChild(renderMatchCard(m, state));
      }
      col.appendChild(listWrap);
      grid.appendChild(col);
    }
    return grid;
  }
  function renderStandingsView(t, state) {
    const wrap = el("div", "tv-trn-table-layout");
    const standings = computeTournamentStandings(t.participants, t.matches);
    const tableCard = el("section", "tv-trn-panel");
    tableCard.appendChild(el("h3", "tv-trn-panel__title", state.i18n.ui("availability.scenes.tournamentStandings")));
    const table = el("table", "tv-standings");
    const thead = document.createElement("thead");
    const hRow = document.createElement("tr");
    for (const colLabel of ["#", "", "P", "W", "D", "L", state.i18n.ui("availability.scenes.tournamentPts")]) {
      hRow.appendChild(el("th", void 0, colLabel));
    }
    thead.appendChild(hRow);
    table.appendChild(thead);
    const tbody = document.createElement("tbody");
    standings.forEach((s, idx) => {
      const tr = document.createElement("tr");
      tr.appendChild(el("td", "tv-standings__rank", String(idx + 1)));
      tr.appendChild(el("td", "tv-standings__name", s.participant));
      tr.appendChild(el("td", void 0, String(s.played)));
      tr.appendChild(el("td", void 0, String(s.wins)));
      tr.appendChild(el("td", void 0, String(s.draws)));
      tr.appendChild(el("td", void 0, String(s.losses)));
      tr.appendChild(el("td", "tv-standings__pts", String(s.points)));
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    tableCard.appendChild(table);
    wrap.appendChild(tableCard);
    const matchesCard = el("aside", "tv-trn-panel tv-trn-panel--matches");
    matchesCard.appendChild(el("h3", "tv-trn-panel__title", state.i18n.ui("availability.scenes.tournamentBracket")));
    const matchList = el("div", "tv-trn-match-list");
    const ordered = t.matches.slice().sort((a, b) => {
      const rank = (s) => s === "live" ? 0 : s === "pending" ? 1 : 2;
      return rank(a.status) - rank(b.status) || a.round - b.round || a.slot - b.slot;
    }).slice(0, 8);
    for (const m of ordered) {
      matchList.appendChild(renderMatchCard(m, state));
    }
    matchesCard.appendChild(matchList);
    wrap.appendChild(matchesCard);
    return wrap;
  }
  function createTournamentScene() {
    return {
      type: "tournament",
      render(state) {
        const stage = document.getElementById("tvSceneStage");
        if (!stage) return;
        const site = state.siteCfg.site ?? {};
        const tournament = state.tournament ?? state.cfg.activeTournament ?? null;
        stage.textContent = "";
        const root = el("div", "tv-scene tv-scene--tournament");
        const header = el("header", "tv-top");
        const brand = el("div", "tv-brand");
        const logo = document.createElement("img");
        logo.className = "tv-brand__logo";
        logo.src = site.logo || "assets/logo.svg";
        logo.alt = "";
        logo.width = 54;
        logo.height = 54;
        brand.appendChild(logo);
        const brandText = el("div", "tv-brand__text");
        brandText.appendChild(el("span", "tv-brand__name", tournament?.game || site.name || "VADE"));
        brandText.appendChild(
          el("h1", "tv-brand__title", tournament?.name || state.i18n.ui("availability.scenes.tournamentTitle"))
        );
        brand.appendChild(brandText);
        header.appendChild(brand);
        const metaBar = el("div", "tv-trn-meta");
        if (tournament) {
          const startDate = parseUpdatedDate(tournament.startAt);
          if (startDate) {
            metaBar.appendChild(el("span", "tv-zpill", state.i18n.formatClubTime(startDate)));
          }
          if (tournament.pcIds.length > 0) {
            metaBar.appendChild(
              el(
                "span",
                "tv-zpill tv-zpill--reserved",
                `${state.i18n.ui("availability.scenes.tournamentPcs")}: ${tournament.pcIds.join(", ")}`
              )
            );
          }
        }
        header.appendChild(metaBar);
        if (hudOf(state).clock) {
          const clockEl = el("div", "tv-clock", state.i18n.formatClubTime(state.now));
          clockEl.setAttribute("aria-live", "off");
          header.appendChild(clockEl);
        }
        root.appendChild(header);
        const body = el("main", "tv-trn-stage");
        if (!tournament) {
          const empty = el("div", "tv-trn-empty", state.i18n.ui("availability.scenes.tournamentNoActive"));
          body.appendChild(empty);
        } else {
          const nextMatch = findNextTournamentMatch(tournament.matches);
          if (nextMatch) {
            const nextBanner = el("div", "tv-trn-next");
            nextBanner.appendChild(
              el(
                "span",
                `tv-trn-next__badge${nextMatch.status === "live" ? " is-live" : ""}`,
                nextMatch.status === "live" ? state.i18n.ui("availability.scenes.tournamentLiveBadge") : state.i18n.ui("availability.scenes.tournamentNextMatch")
              )
            );
            nextBanner.appendChild(
              el(
                "span",
                "tv-trn-next__teams",
                `${displayTeam(nextMatch.teamA, state)}  vs  ${displayTeam(nextMatch.teamB, state)}`
              )
            );
            if (nextMatch.pcIds && nextMatch.pcIds.length > 0) {
              nextBanner.appendChild(
                el(
                  "span",
                  "tv-trn-next__pcs",
                  `${state.i18n.ui("availability.scenes.tournamentPcs")}: PC ${nextMatch.pcIds.join(", ")}`
                )
              );
            }
            body.appendChild(nextBanner);
          }
          if (tournament.format === "table") {
            body.appendChild(renderStandingsView(tournament, state));
          } else {
            body.appendChild(renderBracket(tournament, state));
          }
        }
        root.appendChild(body);
        stage.appendChild(root);
      },
      destroy() {
        const stage = document.getElementById("tvSceneStage");
        if (stage) stage.textContent = "";
      }
    };
  }

  // src/scenes/index.ts
  var VALID_TYPES = /* @__PURE__ */ new Set([
    "map_promo",
    "map_only",
    "promo_full",
    "prices",
    "stream",
    "announcement",
    "night",
    "tournament"
  ]);
  function createSceneModules() {
    return {
      map_promo: createMapPromoScene(),
      map_only: createMapOnlyScene(),
      promo_full: createPromoFullScene(),
      prices: createPricesScene(),
      stream: createStreamScene(),
      announcement: createAnnouncementScene(),
      night: createNightScene(),
      tournament: createTournamentScene()
    };
  }
  function resolveActiveScene(cfg, screenId, previewSceneId = null) {
    const rawScenes = Array.isArray(cfg.scenes) ? cfg.scenes : [];
    const validScenes = rawScenes.filter(
      (sc) => Boolean(sc && typeof sc.id === "string" && VALID_TYPES.has(sc.type))
    );
    const scenes = validScenes.length ? validScenes : [{ id: "map_promo", name: "Map + Promo", type: "map_promo" }];
    if (previewSceneId) {
      const byId = scenes.find((s) => s.id === previewSceneId);
      if (byId) return byId;
      if (VALID_TYPES.has(previewSceneId)) {
        const byType = scenes.find((s) => s.type === previewSceneId);
        if (byType) return byType;
        return { id: previewSceneId, name: previewSceneId, type: previewSceneId };
      }
    }
    const screens = Array.isArray(cfg.screens) ? cfg.screens : [];
    const screenRec = screens.find((scr) => scr && scr.id === screenId);
    if (screenRec?.sceneId) {
      const matched = scenes.find((s) => s.id === screenRec.sceneId);
      if (matched) return matched;
    }
    return scenes[0];
  }

  // src/ticker.ts
  var lastTickerSig = "";
  function pickTickerText(ticker, lang) {
    if (!ticker || !ticker.enabled || !ticker.text) return "";
    const norm = lang === "uk" ? "ua" : lang;
    const candidate = norm === "pl" ? ticker.text.pl : norm === "ua" ? ticker.text.ua : norm === "en" ? ticker.text.en : void 0;
    const text = (candidate || ticker.text.pl || ticker.text.ua || ticker.text.en || "").trim();
    return text;
  }
  function renderTicker(el2, ticker, lang) {
    const body = typeof document !== "undefined" ? document.body : null;
    if (!el2) return;
    const text = pickTickerText(ticker, lang);
    if (!text) {
      lastTickerSig = "";
      el2.hidden = true;
      el2.innerHTML = "";
      body?.classList?.remove("has-ticker");
      return;
    }
    const speed = Math.min(200, Math.max(20, Number(ticker?.speed) || 70));
    const sig = `${speed}:${text}`;
    el2.hidden = false;
    body?.classList?.add("has-ticker");
    if (sig === lastTickerSig) return;
    lastTickerSig = sig;
    const durationSec = Math.max(10, Math.min(90, Math.round((text.length * 14 + 900) / speed)));
    el2.style?.setProperty("--ticker-duration", `${durationSec}s`);
    const chunk = `<span class="tv-ticker__item">${esc(text)}</span>`;
    const groupHtml = `${chunk}${chunk}${chunk}`;
    el2.innerHTML = `<div class="tv-ticker__track"><div class="tv-ticker__group">${groupHtml}</div><div class="tv-ticker__group" aria-hidden="true">${groupHtml}</div></div>`;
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
    const previewSceneId = resolvePreviewSceneId(location.search);
    const previewAt = resolvePreviewAt(location.search);
    const clubTimeZone = typeof siteCfg.site?.timeZone === "string" && siteCfg.site.timeZone || "Europe/Warsaw";
    const i18n = createI18n(siteCfg, location.search);
    const mapRenderer = createMapRenderer(kioskCfg.layoutUrl, win.VADE_CLUB_MAP);
    const sceneModules = createSceneModules();
    const theme = siteCfg.theme ?? {};
    const rootStyle = document.documentElement.style;
    if (theme.accent) rootStyle.setProperty("--accent", theme.accent);
    if (theme.accentDeep) rootStyle.setProperty("--accent-deep", theme.accentDeep);
    if (theme.accent2) rootStyle.setProperty("--accent-2", theme.accent2);
    const rootEl = document.getElementById("tvRoot");
    const stageEl = document.getElementById("tvSceneStage");
    const tickerEl = document.getElementById("tvTicker");
    const seasonalCanvasEl = document.getElementById("tvSeasonalCanvas");
    const seasonalEffect = createSeasonalEffect(seasonalCanvasEl);
    const reconnectEl = document.getElementById("tvReconnect");
    const reconnectTextEl = document.getElementById("tvReconnectText");
    const identifyEl = document.getElementById("tvIdentify");
    const identifyIdEl = document.getElementById("tvIdentifyId");
    const identifyMetaEl = document.getElementById("tvIdentifyMeta");
    let mapLabels = {};
    let lastData = null;
    let lastTvConfig = {
      schemaVersion: 3,
      updatedAt: 0,
      slides: [],
      qrCards: [],
      scenes: [{ id: "map_promo", name: "Map + Promo", type: "map_promo" }],
      screens: []
    };
    let lastSiteContent = null;
    let lastTournament = null;
    let sseAnnouncement = void 0;
    let announceExpiryTimer = null;
    let activeSceneType = null;
    let mapLayoutSettled = false;
    let identifyTimer = null;
    function applyStaticLocaleTexts() {
      document.documentElement.lang = i18n.getLang();
      if (reconnectTextEl) reconnectTextEl.textContent = i18n.ui("availability.tv.reconnecting");
      document.title = `${site.fullName || site.name || "VADE"} \u2014 ${i18n.ui("availability.tv.title")}`;
      mapLabels = {
        entrance: i18n.ui("availability.map.entrance"),
        admin: i18n.ui("availability.map.admin"),
        wc: i18n.ui("availability.map.wc"),
        exit: i18n.ui("availability.map.exit"),
        bar: i18n.ui("availability.map.bar"),
        lounge: i18n.ui("availability.map.lounge"),
        console: i18n.ui("availability.map.console"),
        stairs: i18n.ui("availability.map.stairs"),
        playstation: i18n.ui("availability.map.playstation"),
        fridge: i18n.ui("availability.map.fridge"),
        regular: i18n.ui("availability.map.regular"),
        stream: i18n.ui("availability.map.stream"),
        mapAria: i18n.ui("availability.map.label")
      };
    }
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
      const configuredName = explicitName.trim() || (Array.isArray(lastTvConfig.screens) ? lastTvConfig.screens.find((s) => s && s.id === screenId)?.name || "" : "");
      identifyIdEl.textContent = configuredName || screenId;
      if (identifyMetaEl) {
        const { width, height } = getScreenDimensions();
        const resLabel = width > 0 && height > 0 ? `${width}\xD7${height}` : "";
        identifyMetaEl.textContent = [configuredName ? `ID: ${screenId}` : "", resLabel].filter(Boolean).join(" \xB7 ");
      }
      identifyEl.hidden = false;
      const ms = Math.min(3e4, Math.max(1e3, Number(durationMs) || 1e4));
      identifyTimer = setTimeout(() => {
        identifyTimer = null;
        if (identifyEl) identifyEl.hidden = true;
      }, ms);
    }
    function triggerEnterTransition(el2) {
      if (!el2 || !el2.classList) return;
      el2.classList.remove("tv-scene-enter");
      void el2.offsetWidth;
      el2.classList.add("tv-scene-enter");
    }
    function scheduleAnnouncementExpiry(ann, nowMs) {
      if (announceExpiryTimer !== null) {
        clearTimeout(announceExpiryTimer);
        announceExpiryTimer = null;
      }
      if (!ann || previewAt) return;
      const untilMs = Date.parse(ann.until);
      if (!Number.isFinite(untilMs) || untilMs <= nowMs) return;
      const delayMs = Math.min(2147483647, Math.max(50, untilMs - nowMs + 50));
      announceExpiryTimer = setTimeout(() => {
        announceExpiryTimer = null;
        if (sseAnnouncement && Date.parse(sseAnnouncement.until) <= Date.now()) {
          sseAnnouncement = void 0;
        }
        renderCurrentScene();
      }, delayMs);
    }
    function renderCurrentScene() {
      const nowDate = previewAt ?? /* @__PURE__ */ new Date();
      const resolved = resolveScreenState(lastTvConfig, screenId, nowDate, clubTimeZone);
      let activeScene = resolved.scene;
      let activeSlides = resolved.slides;
      if (previewSceneId) {
        activeScene = resolveActiveScene(lastTvConfig, screenId, previewSceneId);
        activeSlides = selectSceneSlides(
          lastTvConfig.slides,
          { type: activeScene.type, options: activeScene.options },
          nowDate,
          clubTimeZone
        );
      }
      const candidateAnn = sseAnnouncement !== void 0 ? sseAnnouncement : lastTvConfig.announcement ?? null;
      const activeAnnouncement = resolveActiveAnnouncement(candidateAnn, screenId, nowDate);
      if (!previewSceneId && activeAnnouncement) {
        activeScene = {
          id: "__emergency_announce__",
          name: "",
          type: "announcement"
        };
        scheduleAnnouncementExpiry(activeAnnouncement, nowDate.getTime());
      } else if (announceExpiryTimer !== null && !activeAnnouncement) {
        clearTimeout(announceExpiryTimer);
        announceExpiryTimer = null;
      }
      const mod = sceneModules[activeScene.type] || sceneModules.map_promo;
      if (activeSceneType !== mod.type) {
        if (activeSceneType) {
          sceneModules[activeSceneType]?.destroy?.();
        }
        activeSceneType = mod.type;
        const isDefaultLayout = mod.type === "map_promo";
        if (rootEl) rootEl.hidden = !isDefaultLayout;
        if (stageEl) stageEl.hidden = isDefaultLayout;
        triggerEnterTransition(isDefaultLayout ? rootEl : stageEl);
      }
      seasonalEffect.setTheme(resolved.seasonalTheme);
      renderTicker(tickerEl, lastTvConfig.ticker, i18n.getLang());
      mod.render({
        scene: activeScene,
        screenId,
        cfg: lastTvConfig,
        activeSlides,
        status: lastData,
        siteContent: lastSiteContent,
        announcement: activeAnnouncement,
        tournament: lastTournament ?? lastTvConfig.activeTournament ?? null,
        now: nowDate,
        hud: resolveTvHud(lastTvConfig, activeScene),
        timeZone: clubTimeZone,
        kioskCfg,
        siteCfg,
        i18n,
        mapRenderer,
        mapLabels,
        mapReady: mapLayoutSettled,
        qrApi: QR
      });
      notifyEmbedderReady();
    }
    let embedderNotified = false;
    function notifyEmbedderReady() {
      if (embedderNotified) return;
      embedderNotified = true;
      try {
        const parentWin = typeof window !== "undefined" ? window.parent : null;
        if (parentWin && parentWin !== window && typeof parentWin.postMessage === "function") {
          parentWin.postMessage({ type: "vade-kiosk-ready", screen: screenId }, "*");
        }
      } catch {
      }
    }
    function applyTvConfig(cfg) {
      if (!cfg || typeof cfg !== "object") return;
      lastTvConfig = cfg;
      sseAnnouncement = void 0;
      if (kioskCfg.mode === "site") {
        lastTournament = cfg.activeTournament ?? null;
      } else if (cfg.activeTournament !== void 0) {
        lastTournament = cfg.activeTournament ?? null;
      }
      if (i18n.setLangFromConfig(cfg.lang)) {
        applyStaticLocaleTexts();
      }
      renderCurrentScene();
    }
    applyStaticLocaleTexts();
    renderCurrentScene();
    mapRenderer.onLayoutChange(() => renderCurrentScene());
    mapRenderer.whenLayoutReady(1500).catch(() => void 0).then(() => {
      mapLayoutSettled = true;
      renderCurrentScene();
    });
    let inflight = false;
    async function pollStatus() {
      if (inflight) return;
      inflight = true;
      const controller = typeof AbortController === "function" ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), Math.max(4e3, kioskCfg.pollIntervalMs - 1e3)) : null;
      try {
        const res = await fetch(kioskCfg.statusUrl, {
          cache: "no-store",
          ...controller ? { signal: controller.signal } : {},
          headers: { Accept: "application/json" }
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (!data || !Array.isArray(data.pcs)) throw new Error("bad payload");
        lastData = data;
        if (reconnectEl) reconnectEl.hidden = true;
        renderCurrentScene();
      } catch (err) {
        if (siteCfg.debug) console.warn("[VADE TV] status:", err);
        if (reconnectEl) reconnectEl.hidden = false;
      } finally {
        if (timer !== null) clearTimeout(timer);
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
    let contentInflight = false;
    async function pollSiteContent() {
      if (contentInflight) return;
      contentInflight = true;
      const fetchJson = async (url) => {
        try {
          const res = await fetch(url, { cache: "no-store", headers: { Accept: "application/json" } });
          if (!res.ok) return null;
          const parsed = await res.json();
          if (!parsed || typeof parsed !== "object") return null;
          return parsed.content && typeof parsed.content === "object" ? parsed.content : parsed;
        } catch {
          return null;
        }
      };
      try {
        let next = null;
        if (kioskCfg.mode === "site") {
          const [defaults, overlay] = await Promise.all([
            fetchJson(kioskCfg.contentDefaultUrl),
            fetchJson(kioskCfg.contentUrl)
          ]);
          if (defaults || overlay) {
            next = {
              ...defaults ?? {},
              ...overlay ?? {}
            };
          }
        } else {
          next = await fetchJson(kioskCfg.contentUrl);
        }
        if (next) {
          lastSiteContent = next;
          renderCurrentScene();
        }
      } finally {
        contentInflight = false;
      }
    }
    let tournamentInflight = false;
    async function pollTournament() {
      if (kioskCfg.mode !== "lan" || tournamentInflight) return;
      tournamentInflight = true;
      try {
        const res = await fetch(kioskCfg.tournamentUrl, {
          cache: "no-store",
          headers: { Accept: "application/json" }
        });
        if (!res.ok) return;
        const parsed = await res.json();
        lastTournament = parsed && typeof parsed === "object" ? parsed : null;
        renderCurrentScene();
      } catch {
      } finally {
        tournamentInflight = false;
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
        `v=${encodeURIComponent(KIOSK_VERSION)}`,
        `b=${encodeURIComponent(KIOSK_BUILD)}`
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
          renderCurrentScene();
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
      es.addEventListener("content", (ev) => {
        try {
          const content = JSON.parse(ev.data);
          if (content && typeof content === "object") {
            lastSiteContent = content;
            renderCurrentScene();
          }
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
      es.addEventListener("announce", (ev) => {
        try {
          const raw = ev.data;
          const payload = raw ? JSON.parse(raw) : null;
          sseAnnouncement = payload && typeof payload === "object" ? payload : null;
          if (reconnectEl) reconnectEl.hidden = true;
          renderCurrentScene();
        } catch {
        }
      });
      es.addEventListener("tournament", (ev) => {
        try {
          const raw = ev.data;
          const payload = raw ? JSON.parse(raw) : null;
          lastTournament = payload && typeof payload === "object" ? payload : null;
          if (reconnectEl) reconnectEl.hidden = true;
          renderCurrentScene();
        } catch {
        }
      });
    }
    void pollStatus();
    void pollTvConfig();
    void pollSiteContent();
    void pollTournament();
    if (kioskCfg.mode === "lan") {
      connectLanEvents();
      setInterval(() => void pollStatus(), kioskCfg.pollIntervalMs);
    } else {
      setInterval(() => void pollStatus(), kioskCfg.pollIntervalMs);
      setInterval(() => void pollTvConfig(), kioskCfg.configPollIntervalMs);
      setInterval(() => void pollSiteContent(), 12e4);
      if (heartbeatScreenId) {
        void sendSiteHeartbeat();
        setInterval(() => void sendSiteHeartbeat(), kioskCfg.heartbeatIntervalMs);
      }
    }
    let scriptTag = null;
    async function checkKioskScript() {
      try {
        const r = await fetch(new URL("tv.js", location.href).toString(), { method: "HEAD", cache: "no-store" });
        const tag = r?.ok && (r.headers?.get?.("etag") || r.headers?.get?.("last-modified")) || "";
        if (!tag) return;
        if (scriptTag === null) scriptTag = tag;
        else if (tag !== scriptTag && !previewAt && !previewSceneId) location.reload();
      } catch {
      }
    }
    if (kioskCfg.mode === "site") {
      void checkKioskScript();
      setInterval(() => void checkKioskScript(), 10 * 6e4);
    }
    setInterval(renderCurrentScene, 5e3);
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
        void pollSiteContent();
      }
    });
  })();
})();
