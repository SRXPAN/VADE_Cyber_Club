import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import vm from "node:vm";

import { resetAuthRateLimitForTests } from "../functions/_lib/auth.js";
import * as siteContentFn from "../functions/api/site-content.js";
import * as versionsFn from "../functions/api/site-content/versions.js";
import * as rollbackFn from "../functions/api/site-content/rollback.js";

const ROOT = process.cwd();
const VADE_DIR = resolve(ROOT, "vade");

function createSiteContentMockDb() {
  let siteContentRow = null;
  let nextVersionId = 1;
  let versions = [];

  function makeStmt(sql) {
    let params = [];
    const stmt = {
      _isSelect: /^\s*SELECT/i.test(sql),
      bind(...args) {
        params = args;
        return stmt;
      },
      async run() {
        const s = sql.trim();
        if (s.startsWith("CREATE TABLE")) {
          return { success: true, meta: { changes: 0 } };
        }
        if (s.startsWith("INSERT INTO site_content ")) {
          siteContentRow = { id: 1, json: params[0], updated_at: params[1] };
          return { success: true, meta: { changes: 1 } };
        }
        if (s.startsWith("INSERT INTO site_content_versions")) {
          versions.push({
            id: nextVersionId++,
            json: params[0],
            created_at: params[1],
            note: params[2] ?? "",
          });
          return { success: true, meta: { changes: 1 } };
        }
        if (s.startsWith("DELETE FROM site_content_versions")) {
          const keep = Number(params[0]) || 30;
          const sorted = [...versions].sort((a, b) => b.id - a.id);
          const keepIds = new Set(sorted.slice(0, keep).map((v) => v.id));
          const before = versions.length;
          versions = versions.filter((v) => keepIds.has(v.id));
          return { success: true, meta: { changes: before - versions.length } };
        }
        throw new Error(`Unexpected run SQL in mock DB: ${s}`);
      },
      async all() {
        const s = sql.trim();
        if (s.startsWith("SELECT json, updated_at FROM site_content WHERE id = 1")) {
          return { results: siteContentRow ? [{ json: siteContentRow.json, updated_at: siteContentRow.updated_at }] : [] };
        }
        if (s.includes("FROM site_content_versions WHERE id = ?1")) {
          const found = versions.find((v) => v.id === params[0]);
          return { results: found ? [{ ...found }] : [] };
        }
        if (s.includes("FROM site_content_versions") && s.includes("ORDER BY id DESC")) {
          const limit = Number(params[0]) || 30;
          const ordered = [...versions]
            .sort((a, b) => b.id - a.id)
            .slice(0, limit)
            .map((v) => ({
              id: v.id,
              created_at: v.created_at,
              note: v.note,
              bytes: v.json.length,
            }));
          return { results: ordered };
        }
        throw new Error(`Unexpected all SQL in mock DB: ${s}`);
      },
      async first() {
        const res = await stmt.all();
        return res.results?.[0] ?? null;
      },
    };
    return stmt;
  }

  return {
    _versions: () => versions,
    prepare(sql) {
      return makeStmt(sql);
    },
    async batch(stmts) {
      const out = [];
      for (const s of stmts) {
        out.push(s._isSelect ? await s.all() : await s.run());
      }
      return out;
    },
  };
}

function makeEnv(overrides = {}) {
  return {
    DB: createSiteContentMockDb(),
    ADMIN_TOKEN: "admin-secret-token",
    VADE_TOKEN: "vade-launcher-token",
    AGENT_TOKEN: "legacy-agent-token",
    ...overrides,
  };
}

function makeCtx(request, env) {
  const pending = [];
  return {
    request,
    env,
    waitUntil(p) {
      pending.push(Promise.resolve(p));
    },
    async flush() {
      await Promise.all(pending);
    },
  };
}

function req(url, { method = "GET", token, headers = {}, body } = {}) {
  const h = new Headers(headers);
  if (token) h.set("Authorization", `Bearer ${token}`);
  if (body !== undefined && typeof body !== "string" && !h.has("Content-Type")) {
    h.set("Content-Type", "application/json");
  }
  return new Request(url, {
    method,
    headers: h,
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
}

function makeMockElement(id = "") {
  const listeners = new Map();
  const attrs = new Map();
  const classes = new Set();
  const styleProps = new Map();
  let html = "";
  const el = {
    id,
    tagName: "DIV",
    hidden: false,
    href: "",
    src: "",
    textContent: "",
    dataset: {},
    style: {
      setProperty: (k, v) => styleProps.set(k, String(v)),
      getPropertyValue: (k) => styleProps.get(k) || "",
      height: "",
    },
    classList: {
      add: (...c) => c.forEach((x) => classes.add(x)),
      remove: (...c) => c.forEach((x) => classes.delete(x)),
      toggle: (c, force) => {
        if (force === undefined) {
          if (classes.has(c)) classes.delete(c);
          else classes.add(c);
        } else if (force) classes.add(c);
        else classes.delete(c);
      },
      contains: (c) => classes.has(c),
    },
    setAttribute: (k, v) => attrs.set(k, String(v)),
    getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
    removeAttribute: (k) => attrs.delete(k),
    addEventListener: (type, fn) => {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatchEvent: (evt) => {
      for (const fn of listeners.get(evt.type) || []) fn(evt);
    },
    appendChild: (c) => c,
    querySelector: () => null,
    querySelectorAll: () => [],
    closest: () => null,
    matches: () => false,
    set innerHTML(val) {
      html = String(val);
    },
    get innerHTML() {
      return html;
    },
  };
  return el;
}

// Date із зафіксованим "зараз" (new Date() без аргументів і Date.now()) для детермінованих тестів app.js.
function fixedNowDate(nowMs) {
  return class FixedNowDate extends Date {
    constructor(...args) {
      if (args.length) super(...args);
      else super(nowMs);
    }
    static now() {
      return nowMs;
    }
  };
}

function runAppWithFetch(fetchImpl, { nowMs } = {}) {
  const baseConfig = vm.runInNewContext(
    `${readFileSync(resolve(VADE_DIR, "config.js"), "utf8")}; window.VADE_CONFIG;`,
    { window: {} }
  );
  const config = structuredClone(baseConfig);
  const elementsById = new Map();
  for (const id of [
    "brandLink",
    "siteNav",
    "headerBook",
    "navToggle",
    "navDrawer",
    "navBackdrop",
    "langSwitch",
    "shareBtn",
    "hero",
    "main",
    "footer",
    "actionBar",
    "pcSheet",
    "consent",
    "share",
    "toast",
  ]) {
    elementsById.set(id, makeMockElement(id));
  }
  const statusTextEl = makeMockElement("statusText");
  const statusEl = makeMockElement("status");
  statusEl.querySelector = (sel) => (sel === "[data-status-text]" ? statusTextEl : null);
  const headEl = { appendChild: (n) => n };
  const docEl = makeMockElement("html");
  const bodyEl = makeMockElement("body");

  const document = {
    readyState: "loading",
    documentElement: docEl,
    body: bodyEl,
    head: headEl,
    title: "VADE",
    createElement(tag) {
      const n = makeMockElement();
      n.tagName = String(tag).toUpperCase();
      return n;
    },
    getElementsByTagName: () => [{ parentNode: { insertBefore: (n) => n } }],
    querySelector: (sel) => (sel.startsWith("#") ? elementsById.get(sel.slice(1)) || null : null),
    querySelectorAll: (sel) => (sel === "[data-status]" ? [statusEl] : []),
    addEventListener() {},
  };

  const sandbox = {
    console,
    AbortController,
    URL,
    URLSearchParams,
    Intl,
    JSON,
    Math,
    Date: nowMs === undefined ? Date : fixedNowDate(nowMs),
    Set,
    Map,
    Array,
    Object,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    Promise,
    encodeURIComponent,
    decodeURIComponent,
    HTMLDetailsElement: class {},
    window: null,
    isSecureContext: true,
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval: () => {},
    fetch: fetchImpl,
    matchMedia: () => ({ matches: false }),
    requestAnimationFrame: (cb) => cb(),
    addEventListener() {},
    history: { state: null, replaceState() {} },
    location: { href: "https://vade-cyberclub.pages.dev/", search: "", origin: "https://vade-cyberclub.pages.dev" },
    navigator: { userAgent: "Mozilla/5.0", language: "pl-PL", languages: ["pl-PL"], serviceWorker: { register: () => Promise.resolve() } },
    localStorage: { getItem: () => null, setItem: () => {} },
    sessionStorage: { getItem: () => null, setItem: () => {} },
    document,
    VADE_CONFIG: config,
    VADE_CLUB_MAP: {
      normState: (s) => s || "offline",
      extractNum: (p) => p?.num,
      indexPcs: () => new Map(),
      renderSvg: () => "<svg></svg>",
    },
    VADE_QR: {
      encodeMatrix: () => ({ size: 21, modules: new Array(441).fill(false) }),
    },
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;

  const appCode = readFileSync(resolve(VADE_DIR, "app.js"), "utf8");
  vm.runInNewContext(appCode, sandbox, { filename: "app.js" });
  return { sandbox, elementsById, statusTextEl };
}

// Запускає app.js із content.default.json + віддаленим оверлеєм /api/site-content і зафіксованим часом.
async function renderAppAt(nowMs, remotePayload) {
  const defaultJson = JSON.parse(readFileSync(resolve(VADE_DIR, "content.default.json"), "utf8"));
  const run = runAppWithFetch(
    async (url) => {
      if (String(url).includes("content.default.json")) return { ok: true, json: async () => structuredClone(defaultJson) };
      if (String(url).includes("/api/site-content")) return { ok: true, json: async () => structuredClone(remotePayload) };
      return { ok: false };
    },
    { nowMs }
  );
  await new Promise((r) => setTimeout(r, 20));
  return {
    hero: run.elementsById.get("hero").innerHTML,
    main: run.elementsById.get("main").innerHTML,
    status: run.statusTextEl.innerHTML,
  };
}

test.beforeEach(() => {
  resetAuthRateLimitForTests();
});

test("sanitizeSiteContent drops junk keys, enforces types, lengths, and https-only URLs", () => {
  const defaultJson = JSON.parse(readFileSync(resolve(VADE_DIR, "content.default.json"), "utf8"));
  const cleanDefault = siteContentFn.sanitizeSiteContent(defaultJson);
  assert.deepEqual(cleanDefault, defaultJson);

  const dirty = {
    schemaVersion: 1,
    junkTop: "evil",
    tracking: { ga4: "G-EVIL" },
    site: { name: "HACKED" },
    hours: {
      mon: "12:00-00:00",
      tue: "not-valid-hours",
      evilDay: "24h",
      exceptions: [
        { date: "2026-12-24", hours: "12:00-18:00", note: { pl: "Wigilia", evilLang: "drop" }, extra: 1 },
        { date: "2026-02-31", hours: "closed" }, // invalid calendar date dropped
        { date: "bad-date", hours: "closed" },
      ],
    },
    zones: [
      {
        name: { pl: "VIP", extra: "dropped" },
        price: 15,
        rates: [{ days: "Pn-Pt", price: 12, badField: true }],
        specs: ["RTX 5090", "", 123],
        evilKey: "x",
      },
      { name: "", price: 10 }, // empty name dropped
    ],
    liveStream: {
      active: true,
      url: "http://insecure.example/stream", // non-https dropped -> url="" & active=false
      autoOffAt: "2026-12-31T23:59:00Z",
      text: "Live",
      secret: "drop",
    },
    booking: {
      url: "javascript:alert(1)",
      title: "Book",
    },
    games: ["CS2", "A".repeat(100), 42],
    highlights: ["RTX 5070", "x".repeat(120)],
    reviews: {
      rating: 5,
      count: 10,
      url: "http://bad.example",
      writeUrl: "https://g.page/r/vade",
      quotes: [{ author: "Alex", stars: 9, text: "Great", extra: "no" }],
    },
    faq: [{ q: "Q1", a: "A1", hack: true }, { q: "", a: "no question" }],
    socials: [
      { network: "instagram", url: "https://instagram.com/vade" },
      { network: "instagram", url: "http://instagram.com/vade" },
      { network: "unknownnet", url: "https://evil.example" },
    ],
    links: [
      { id: "bad1", url: "java\tscript:alert(1)", title: "Bad" },
      { id: "ok1", url: "https://vade.pl/menu", title: "Menu", unknown: 123 },
    ],
    promoBar: {
      enabled: true,
      text: { pl: "Turniej CS2!" },
      url: "http://not-https.example",
      startAt: "2026-12-01T00:00:00Z",
      endAt: "2026-12-10T00:00:00Z",
      injected: "drop",
    },
  };

  const clean = siteContentFn.sanitizeSiteContent(dirty);
  assert.equal("junkTop" in clean, false);
  assert.equal("tracking" in clean, false);
  assert.equal("site" in clean, false);
  assert.equal(clean.hours.mon, "12:00-00:00");
  assert.equal("tue" in clean.hours, false);
  assert.equal("evilDay" in clean.hours, false);
  assert.equal(clean.hours.exceptions.length, 1);
  assert.deepEqual(clean.hours.exceptions[0], { date: "2026-12-24", hours: "12:00-18:00", note: { pl: "Wigilia" } });
  assert.equal(clean.zones.length, 1);
  assert.equal("evilKey" in clean.zones[0], false);
  assert.equal(clean.zones[0].rates[0].badField, undefined);
  assert.equal(clean.liveStream.url, "");
  assert.equal(clean.liveStream.active, false);
  assert.equal(clean.booking.url, "");
  assert.equal(clean.games.length, 2);
  assert.equal(clean.games[1].length, 60);
  assert.equal(clean.highlights[1].length, 80);
  assert.equal(clean.reviews.url, "");
  assert.equal(clean.reviews.writeUrl, "https://g.page/r/vade");
  assert.equal(clean.reviews.quotes[0].stars, 5);
  assert.equal("extra" in clean.reviews.quotes[0], false);
  assert.equal(clean.faq.length, 1);
  assert.equal("hack" in clean.faq[0], false);
  assert.equal(clean.socials.length, 1);
  assert.equal(clean.links[0].url, "");
  assert.equal(clean.links[1].url, "https://vade.pl/menu");
  assert.equal("unknown" in clean.links[1], false);
  assert.equal(clean.promoBar.url, "");
  assert.equal(clean.promoBar.enabled, true);
  assert.equal("injected" in clean.promoBar, false);

  assert.equal(siteContentFn.sanitizeSiteContent(null), null);
  assert.equal(siteContentFn.sanitizeSiteContent({ schemaVersion: 2 }), null);
});

test("POST /api/site-content enforces auth, schemaVersion, 64KB limit, 30-version retention, and rollback", async () => {
  const env = makeEnv();
  const baseDoc = JSON.parse(readFileSync(resolve(VADE_DIR, "content.default.json"), "utf8"));

  // Empty DB GET returns schemaVersion: 1, updatedAt: 0 with public max-age=15
  const emptyGet = await siteContentFn.onRequestGet(makeCtx(req("https://vade.club/api/site-content"), env));
  assert.equal(emptyGet.status, 200);
  assert.equal(emptyGet.headers.get("Cache-Control"), "public, max-age=15");
  assert.deepEqual(await emptyGet.json(), { schemaVersion: 1, updatedAt: 0 });

  // Auth checks on POST, GET /versions, POST /rollback
  for (const call of [
    () => siteContentFn.onRequestPost(makeCtx(req("https://vade.club/api/site-content", { method: "POST", body: baseDoc }), env)),
    () => versionsFn.onRequestGet(makeCtx(req("https://vade.club/api/site-content/versions"), env)),
    () => rollbackFn.onRequestPost(makeCtx(req("https://vade.club/api/site-content/rollback", { method: "POST", body: { id: 1 } }), env)),
  ]) {
    assert.equal((await call()).status, 401);
  }
  assert.equal(
    (await siteContentFn.onRequestPost(makeCtx(req("https://vade.club/api/site-content", { method: "POST", token: env.AGENT_TOKEN, body: baseDoc }), env))).status,
    403
  );
  assert.equal(
    (await versionsFn.onRequestGet(makeCtx(req("https://vade.club/api/site-content/versions", { token: env.AGENT_TOKEN }), env))).status,
    403
  );

  // Bad schemaVersion rejected with 400
  const badVer = await siteContentFn.onRequestPost(
    makeCtx(req("https://vade.club/api/site-content", { method: "POST", token: env.VADE_TOKEN, body: { ...baseDoc, schemaVersion: 99 } }), env)
  );
  assert.equal(badVer.status, 400);
  assert.equal((await badVer.json()).code, "bad_schema_version");

  // >64KB rejected with 413
  const bigBody = JSON.stringify({ ...baseDoc, games: Array.from({ length: 1500 }, (_, i) => `GameName_${i}_${"x".repeat(50)}`) });
  assert.ok(Buffer.byteLength(bigBody, "utf8") > 64 * 1024);
  const tooBig = await siteContentFn.onRequestPost(
    makeCtx(req("https://vade.club/api/site-content", { method: "POST", token: env.VADE_TOKEN, body: bigBody }), env)
  );
  assert.equal(tooBig.status, 413);

  // Save 35 versions -> keeps only 30 latest
  for (let i = 1; i <= 35; i += 1) {
    const doc = {
      ...baseDoc,
      promoBar: {
        enabled: true,
        text: { pl: `Promo v${i}` },
        url: "https://vade.pl",
        startAt: null,
        endAt: null,
      },
      note: `edit-${i}`,
    };
    const res = await siteContentFn.onRequestPost(
      makeCtx(req("https://vade.club/api/site-content", { method: "POST", token: env.VADE_TOKEN, body: doc }), env)
    );
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("Cache-Control"), "no-store");
  }

  const verRes = await versionsFn.onRequestGet(
    makeCtx(req("https://vade.club/api/site-content/versions", { token: env.VADE_TOKEN }), env)
  );
  assert.equal(verRes.status, 200);
  assert.equal(verRes.headers.get("Cache-Control"), "no-store");
  const verJson = await verRes.json();
  assert.equal(verJson.versions.length, 30);
  assert.equal(verJson.versions[0].id, 35);
  assert.equal(verJson.versions[29].id, 6);

  // Rollback to pruned version (id 1) -> 404; invalid id -> 400
  const badRb = await rollbackFn.onRequestPost(
    makeCtx(req("https://vade.club/api/site-content/rollback", { method: "POST", token: env.VADE_TOKEN, body: { id: "abc" } }), env)
  );
  assert.equal(badRb.status, 400);
  const missingRb = await rollbackFn.onRequestPost(
    makeCtx(req("https://vade.club/api/site-content/rollback", { method: "POST", token: env.VADE_TOKEN, body: { id: 1 } }), env)
  );
  assert.equal(missingRb.status, 404);

  // Rollback to version id 10 -> GET /api/site-content serves Promo v10
  const okRb = await rollbackFn.onRequestPost(
    makeCtx(req("https://vade.club/api/site-content/rollback", { method: "POST", token: env.VADE_TOKEN, body: { id: 10 } }), env)
  );
  assert.equal(okRb.status, 200);
  assert.equal((await okRb.json()).rolledBackTo, 10);

  const afterRbGet = await siteContentFn.onRequestGet(makeCtx(req("https://vade.club/api/site-content"), env));
  assert.equal(afterRbGet.status, 200);
  const afterRbJson = await afterRbGet.json();
  assert.equal(afterRbJson.promoBar.text.pl, "Promo v10");
});

test("vade/app.js overlays /api/site-content onto content.default.json, escapes HTML, and times out API at <=1.5s", async () => {
  const defaultJson = JSON.parse(readFileSync(resolve(VADE_DIR, "content.default.json"), "utf8"));

  // 1. No D1 overrides -> renders identical content to content.default.json
  const baseline = runAppWithFetch(async (url) => {
    if (String(url).includes("content.default.json")) {
      return { ok: true, json: async () => structuredClone(defaultJson) };
    }
    if (String(url).includes("/api/site-content")) {
      return { ok: true, json: async () => ({ schemaVersion: 1, updatedAt: 0 }) };
    }
    return { ok: false };
  });
  await new Promise((r) => setTimeout(r, 20));
  const baselineMain = baseline.elementsById.get("main").innerHTML;
  const baselineHero = baseline.elementsById.get("hero").innerHTML;
  assert.ok(baselineMain.includes("Pakiet nocny"));
  assert.ok(baselineMain.includes("RTX 5070") || baselineHero.includes("RTX 5070"));
  assert.equal(baselineHero.includes("promo-bar"), false);

  // 2. Remote overlay: replaces arrays wholesale, ignores junk keys, escapes HTML, renders promoBar & exceptions, hides expired autoOffAt
  const remotePayload = {
    schemaVersion: 1,
    junkKey: "ignored",
    tracking: { ga4: "G-HACKED" },
    games: ["<script>alert(1)</script>"],
    promoBar: {
      enabled: true,
      text: { pl: '<img src=x onerror="alert(1)"> Promo' },
      url: "https://vade.pl/promo",
      startAt: Date.now() - 60_000,
      endAt: Date.now() + 60_000,
    },
    liveStream: {
      active: true,
      url: "https://twitch.tv/vade",
      autoOffAt: Date.now() - 1000, // expired -> must NOT render
      text: { pl: "Live" },
    },
    hours: {
      mon: "10:00-22:00",
      exceptions: [{ date: "2099-12-24", hours: "closed", note: { pl: "<b>Wigilia</b>" } }],
    },
  };

  const overlaid = runAppWithFetch(async (url) => {
    if (String(url).includes("content.default.json")) {
      return { ok: true, json: async () => structuredClone(defaultJson) };
    }
    if (String(url).includes("/api/site-content")) {
      return { ok: true, json: async () => remotePayload };
    }
    return { ok: false };
  });
  await new Promise((r) => setTimeout(r, 20));
  const heroHtml = overlaid.elementsById.get("hero").innerHTML;
  const mainHtml = overlaid.elementsById.get("main").innerHTML;

  assert.equal("junkKey" in overlaid.sandbox.VADE_CONFIG, false);
  assert.equal(overlaid.sandbox.VADE_CONFIG.tracking.ga4, "G-3D5BRPD5SB");
  assert.ok(mainHtml.includes("&lt;script&gt;alert(1)&lt;/script&gt;") || heroHtml.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
  assert.equal(heroHtml.includes("<script>"), false);
  assert.equal(mainHtml.includes("<script>"), false);
  assert.equal(heroHtml.includes("CS2"), false, "games array must be replaced wholesale");
  assert.ok(heroHtml.includes("promo-bar"));
  assert.ok(heroHtml.includes("&lt;img src=x onerror=&quot;alert(1)&quot;&gt; Promo"));
  assert.equal(heroHtml.includes("live__badge"), false, "expired liveStream.autoOffAt must hide live button");
  assert.ok(mainHtml.includes("2099-12-24"));
  assert.ok(mainHtml.includes("&lt;b&gt;Wigilia&lt;/b&gt;"));

  // 3. Hanging /api/site-content never blocks render longer than 1.5s
  const startMs = Date.now();
  const slow = runAppWithFetch((url) => {
    if (String(url).includes("content.default.json")) {
      return Promise.resolve({ ok: true, json: async () => structuredClone(defaultJson) });
    }
    if (String(url).includes("/api/site-content")) {
      return new Promise(() => {}); // hangs forever, ignores signal
    }
    return Promise.resolve({ ok: false });
  });
  await new Promise((r) => setTimeout(r, 1600));
  const elapsed = Date.now() - startMs;
  assert.ok(elapsed < 2200);
  assert.ok(slow.elementsById.get("main").innerHTML.includes("Pakiet nocny"));
});

test("sanitizeSiteContent reads date-times without zone as Europe/Warsaw (winter, summer, DST days); explicit zones kept", () => {
  const promoAt = (startAt, endAt = null) =>
    siteContentFn.sanitizeSiteContent({ promoBar: { enabled: true, text: { pl: "Promo" }, startAt, endAt } }).promoBar;
  const liveOff = (autoOffAt) =>
    siteContentFn.sanitizeSiteContent({ liveStream: { active: true, url: "https://twitch.tv/vade", autoOffAt } }).liveStream
      .autoOffAt;

  // Зима: CET = UTC+1
  assert.equal(promoAt("2026-12-24T18:00").startAt, "2026-12-24T17:00:00.000Z");
  assert.equal(promoAt("2026-12-24 18:00:30").startAt, "2026-12-24T17:00:30.000Z");
  assert.equal(promoAt("2026-01-01T00:30").startAt, "2025-12-31T23:30:00.000Z");
  // Літо: CEST = UTC+2
  assert.equal(promoAt("2026-07-15T18:00").startAt, "2026-07-15T16:00:00.000Z");
  assert.equal(liveOff("2026-07-15T23:59:59.5"), "2026-07-15T21:59:59.500Z");
  // Дні переходу: 29.03.2026 02:00 CET → 03:00 CEST; 25.10.2026 03:00 CEST → 02:00 CET
  assert.equal(promoAt("2026-03-29T01:30").startAt, "2026-03-29T00:30:00.000Z");
  assert.equal(promoAt("2026-03-29T03:30").startAt, "2026-03-29T01:30:00.000Z");
  assert.equal(promoAt("2026-10-25T01:30").startAt, "2026-10-24T23:30:00.000Z");
  assert.equal(promoAt("2026-10-25T04:00").startAt, "2026-10-25T03:00:00.000Z");
  // Лише дата — північ у клубі
  assert.equal(promoAt("2026-12-24").startAt, "2026-12-23T23:00:00.000Z");

  // Явний пояс — без змін
  assert.equal(promoAt("2026-12-24T18:00:00Z").startAt, "2026-12-24T18:00:00.000Z");
  assert.equal(promoAt("2026-07-15T18:00+05:00").startAt, "2026-07-15T13:00:00.000Z");
  assert.equal(promoAt("2026-12-24T18:00", "2026-12-24T20:00:00-01:00").endAt, "2026-12-24T21:00:00.000Z");

  // Некоректні дати без поясу — відкидаються
  assert.equal(promoAt("2026-02-30T10:00").startAt, null);
  assert.equal(promoAt("2026-12-24T24:00").startAt, null);
});

test("vade/sw.js includes content.default.json in CORE and increments VERSION", () => {
  const swCode = readFileSync(resolve(VADE_DIR, "sw.js"), "utf8");
  assert.match(swCode, /const\s+VERSION\s*=\s*"vade-v12"/);
  assert.match(swCode, /"content\.default\.json"/);
  assert.match(swCode, /"\/content\.default\.json"/);
});

test("Task 08: promoBar (Europe/Warsaw, UTM, promo_click GA4/Meta/TikTok, a11y), hours.exceptions, zones price chip, and 4-lang UI", async () => {
  const baseConfig = vm.runInNewContext(
    `${readFileSync(resolve(VADE_DIR, "config.js"), "utf8")}; window.VADE_CONFIG;`,
    { window: {} }
  );
  for (const langCode of ["pl", "en", "uk", "ru"]) {
    assert.ok(baseConfig.ui.promo.badge[langCode]);
    assert.ok(baseConfig.ui.promo.label[langCode]);
    assert.ok(baseConfig.ui.hours.exceptions[langCode]);
  }

  const defaultJson = JSON.parse(readFileSync(resolve(VADE_DIR, "content.default.json"), "utf8"));

  // Format today's date in Europe/Warsaw for exception override test
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Warsaw",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date());
  const getP = (t) => parts.find((p) => p.type === t)?.value;
  const todayYmd = `${getP("year")}-${getP("month")}-${getP("day")}`;
  const todayDdMm = `${getP("day")}.${getP("month")}`;

  // Naive Warsaw startAt/endAt bracketing now
  const warsawWall = (offsetMs) => {
    const p = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/Warsaw",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date(Date.now() + offsetMs));
    const g = (t) => p.find((x) => x.type === t)?.value;
    return `${g("year")}-${g("month")}-${g("day")}T${g("hour")}:${g("minute")}:${g("second")}`;
  };

  const docListeners = new Map();
  const statusEls = [makeMockElement("s1"), makeMockElement("s2")];
  statusEls.forEach((el) => {
    el._textEl = makeMockElement("st");
  });

  const utmLinks = [];
  const heroEl = makeMockElement("hero");
  const mainEl = makeMockElement("main");
  const elementsById = new Map(
    [
      "brandLink",
      "siteNav",
      "headerBook",
      "navToggle",
      "navDrawer",
      "navBackdrop",
      "langSwitch",
      "shareBtn",
      "footer",
      "actionBar",
      "pcSheet",
      "consent",
      "share",
      "toast",
    ].map((id) => [id, makeMockElement(id)])
  );
  elementsById.set("hero", heroEl);
  elementsById.set("main", mainEl);

  const gaEvents = [];
  const fbqCalls = [];
  const ttqCalls = [];

  const config = structuredClone(baseConfig);
  config.tracking = { ...config.tracking, ga4: "G-TEST1", metaPixel: "12345", tiktokPixel: "TT123", consentRequired: false };

  const sandbox = {
    console,
    AbortController,
    URL,
    URLSearchParams,
    Intl,
    JSON,
    Math,
    Date,
    Set,
    Map,
    Array,
    Object,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    Promise,
    encodeURIComponent,
    decodeURIComponent,
    HTMLDetailsElement: class {},
    window: null,
    isSecureContext: true,
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval: () => {},
    fetch: async (url) => {
      if (String(url).includes("content.default.json")) {
        return { ok: true, json: async () => structuredClone(defaultJson) };
      }
      if (String(url).includes("/api/site-content")) {
        return {
          ok: true,
          json: async () => ({
            schemaVersion: 1,
            hours: {
              ...defaultJson.hours,
              exceptions: [{ date: todayYmd, hours: "12:00-18:00", note: { pl: "Turniej", en: "Tournament", uk: "Турнір", ru: "Турнир" } }],
            },
            zones: [{ name: { pl: "Standard", en: "Standard", uk: "Стандарт", ru: "Стандарт" }, price: 5 }],
            promoBar: {
              enabled: true,
              text: { pl: "Noc za 49 zł", en: "Night 49 PLN", uk: "Ніч за 49 zł", ru: "Ночь за 49 zł" },
              url: "https://vade.pl/promo",
              startAt: warsawWall(-60 * 60 * 1000),
              endAt: warsawWall(60 * 60 * 1000),
            },
          }),
        };
      }
      return { ok: false };
    },
    matchMedia: () => ({ matches: false }),
    requestAnimationFrame: (cb) => cb(),
    addEventListener() {},
    history: { state: null, replaceState() {} },
    location: {
      href: "https://vade-cyberclub.pages.dev/?utm_source=ig&utm_medium=bio",
      search: "?utm_source=ig&utm_medium=bio",
      origin: "https://vade-cyberclub.pages.dev",
    },
    navigator: { userAgent: "Mozilla/5.0", language: "pl-PL", languages: ["pl-PL"], serviceWorker: { register: () => Promise.resolve() } },
    localStorage: { getItem: () => null, setItem: () => {} },
    sessionStorage: { getItem: () => null, setItem: () => {} },
    document: {
      readyState: "loading",
      documentElement: makeMockElement("html"),
      body: makeMockElement("body"),
      head: { appendChild: (n) => n },
      title: "VADE",
      createElement: (tag) => ({ ...makeMockElement(), tagName: String(tag).toUpperCase() }),
      getElementsByTagName: () => [{ parentNode: { insertBefore: (n) => n } }],
      querySelector(sel) {
        if (sel.startsWith("#")) return elementsById.get(sel.slice(1)) || null;
        if (sel === "[data-status-text]") return statusEls[0]._textEl;
        return null;
      },
      querySelectorAll(sel) {
        if (sel === "[data-status]") return statusEls;
        if (sel === "a[href]") {
          const m = heroEl.innerHTML.match(/href="(https:\/\/vade\.pl\/promo[^"]*)"/);
          if (m) {
            if (!utmLinks.length) {
              const linkMock = makeMockElement();
              linkMock.getAttribute = (k) => (k === "href" ? linkMock._href : null);
              linkMock.setAttribute = (k, v) => {
                if (k === "href") linkMock._href = v;
              };
              linkMock._href = m[1];
              linkMock.closest = () => null;
              utmLinks.push(linkMock);
            }
            return utmLinks;
          }
        }
        return [];
      },
      addEventListener(type, fn) {
        if (!docListeners.has(type)) docListeners.set(type, []);
        docListeners.get(type).push(fn);
      },
    },
    VADE_CONFIG: config,
    VADE_CLUB_MAP: { normState: (s) => s || "offline", extractNum: (p) => p?.num, indexPcs: () => new Map(), renderSvg: () => "<svg></svg>" },
    VADE_QR: { encodeMatrix: () => ({ size: 21, modules: new Array(441).fill(false) }) },
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;

  // Override querySelector for [data-status-text] inside each statusEl
  for (const sEl of statusEls) {
    sEl._textEl.innerHTML = "";
    sEl.querySelector = (sel) => (sel === "[data-status-text]" ? sEl._textEl : null);
  }

  vm.runInNewContext(readFileSync(resolve(VADE_DIR, "app.js"), "utf8"), sandbox, { filename: "app.js" });
  await new Promise((r) => setTimeout(r, 30));

  // 1. promoBar rendered above booking button (.cta) + accessible aria-label + UTM forwarded
  const promoIdx = heroEl.innerHTML.indexOf('class="promo-bar');
  const ctaIdx = heroEl.innerHTML.indexOf('class="cta');
  assert.ok(
    promoIdx !== -1 && ctaIdx !== -1 && promoIdx < ctaIdx,
    `promoBar must appear above booking CTA (promoIdx=${promoIdx}, ctaIdx=${ctaIdx}):\n${heroEl.innerHTML}`
  );
  assert.ok(heroEl.innerHTML.includes('aria-label="Oferta promocyjna: Noc za 49 zł"'));
  assert.ok(utmLinks[0]._href.includes("utm_source=ig"));
  assert.ok(utmLinks[0]._href.includes("utm_medium=bio"));

  // 2. Price chip "od 5 zł/h" & zones section computed from new zones data
  assert.ok(heroEl.innerHTML.includes("<b>5 zł/h</b>"), "Price chip must reflect updated zone price (5 zł/h)");
  assert.ok(mainEl.innerHTML.includes("5 <small>zł/h</small>"));

  // 3. hours.exceptions overrides status and shows formatted DD.MM — HH:MM – HH:MM + note
  const statusHtml = statusEls[0]._textEl.innerHTML;
  assert.ok(statusHtml.includes(`${todayDdMm} — 12:00 – 18:00 (Turniej)`), `Unexpected status HTML: ${statusHtml}`);
  assert.ok(mainEl.innerHTML.includes(`<b>${todayDdMm}</b> — 12:00 – 18:00`));
  assert.ok(mainEl.innerHTML.includes("Wyjątki w grafiku"));

  // 4. promo_click analytics fires on GA4, Meta, TikTok
  const origFbq = sandbox.window.fbq;
  const origTtqTrack = sandbox.window.ttq.track.bind(sandbox.window.ttq);
  sandbox.window.fbq = (...args) => {
    fbqCalls.push(args);
    return origFbq(...args);
  };
  sandbox.window.ttq.track = (...args) => {
    ttqCalls.push(args);
    return origTtqTrack(...args);
  };
  const dlLenBefore = sandbox.window.dataLayer.length;
  for (const fn of docListeners.get("click") || []) {
    fn({
      type: "click",
      target: {
        closest: (sel) =>
          sel === "[data-track]"
            ? {
                dataset: { track: "promo", id: "promo_bar", label: "Noc za 49 zł" },
                getAttribute: () => "https://vade.pl/promo?utm_source=ig",
                textContent: "Noc za 49 zł",
              }
            : null,
      },
    });
  }
  const newGaEvents = Array.from(sandbox.window.dataLayer).slice(dlLenBefore).map((item) => Array.from(item));
  assert.ok(newGaEvents.some((a) => a[0] === "event" && a[1] === "promo_click"));
  assert.ok(fbqCalls.some((a) => a[0] === "trackCustom" && a[1] === "promo_click"));
  assert.ok(ttqCalls.some((a) => a[0] === "ClickButton" && a[1]?.description === "promo_click"));
});

test("Task 08 review: clubDateKey uses calendar-day arithmetic, so yesterday's exception applies right after a DST change", async () => {
  // Пн 30.03.2026 00:30 CEST (= 2026-03-29T22:30Z), першу добу після переходу на літній час (23 год).
  // Мінус 24 год дало б 28.03 замість 29.03, і нічний виняток неділі не застосувався б.
  const springNow = Date.parse("2026-03-29T22:30:00Z");
  const spring = await renderAppAt(springNow, {
    schemaVersion: 1,
    hours: { exceptions: [{ date: "2026-03-29", hours: "18:00-03:00", note: { pl: "Turniej" } }] },
  });
  assert.match(spring.status, /<b>Otwarte<\/b>/, `status: ${spring.status}`);
  assert.ok(spring.status.includes("03:00"), `status: ${spring.status}`);

  // Нд 25.10.2026 00:30 CEST (= 2026-10-24T22:30Z), доба переходу на зимовий час (25 год).
  // Плюс 24 год дало б знову 25.10 (23:30 CET), і "завтра" (пн 26.10) не знайшлося б.
  const autumnNow = Date.parse("2026-10-24T22:30:00Z");
  const autumn = await renderAppAt(autumnNow, {
    schemaVersion: 1,
    hours: {
      exceptions: [
        { date: "2026-10-24", hours: "12:00-22:00" },
        { date: "2026-10-25", hours: "closed" },
      ],
    },
  });
  assert.match(autumn.status, /<b>Zamknięte<\/b>/,`status: ${autumn.status}`);
  assert.ok(autumn.status.includes("otwieramy jutro o 12:00"), `status: ${autumn.status}`);
});

test("Task 08 review: week table — an exception on another day of the current week replaces that day's row", async () => {
  // Ср 09.12.2026 12:00 CET. Тиждень: пн 07.12 … нд 13.12.
  const now = Date.parse("2026-12-09T11:00:00Z");
  const out = await renderAppAt(now, {
    schemaVersion: 1,
    hours: {
      mon: "12:00-00:00",
      tue: "12:00-00:00",
      wed: "12:00-00:00",
      thu: "12:00-00:00",
      fri: "12:00-06:00",
      sat: "12:00-06:00",
      sun: "12:00-00:00",
      exceptions: [
        { date: "2026-12-07", hours: "14:00-20:00", note: { pl: "Serwis" } },
        { date: "2026-12-11", hours: "closed", note: { pl: "Inwentaryzacja" } },
        { date: "2026-12-14", hours: "10:00-11:00", note: { pl: "Następny tydzień" } },
      ],
    },
  });
  const week = out.main.match(/<ul class="hours">([\s\S]*?)<\/ul>/);
  assert.ok(week, "week table rendered");
  const rows = week[1].split("</li>").filter((r) => r.includes("<li"));
  assert.equal(rows.length, 7);
  // Пн (минулий день цього тижня) і пт (майбутній) — з винятків, з приміткою
  assert.ok(rows[0].includes("14:00 – 20:00") && rows[0].includes("Serwis"), rows[0]);
  assert.ok(rows[4].includes("Nieczynne") && rows[4].includes("Inwentaryzacja"), rows[4]);
  assert.equal(rows[4].includes("12:00 – 06:00"), false, rows[4]);
  // Сьогодні (ср) і решта днів — звичайний графік; виняток наступного тижня рядок пн не чіпає
  assert.ok(rows[2].includes("is-today") && rows[2].includes("12:00 – 00:00"), rows[2]);
  assert.ok(rows[1].includes("12:00 – 00:00") && !rows[1].includes("hours__note"), rows[1]);
  assert.ok(rows[5].includes("12:00 – 06:00"), rows[5]);
  assert.equal(week[1].includes("Następny tydzień"), false);
  assert.equal(week[1].includes("10:00 – 11:00"), false);
});

test("Task 08 review: promo bar shows only between startAt and endAt; past liveStream.autoOffAt hides the live button", async () => {
  // 24.12.2026 18:00 CET = 17:00Z. Межі задано і як локальний час клубу без поясу, і як ISO з Z.
  const promo = (startAt, endAt) => ({
    schemaVersion: 1,
    promoBar: { enabled: true, text: { pl: "Wigilijna promocja" }, url: "https://vade.pl/promo", startAt, endAt },
  });
  const at = (iso) => Date.parse(iso);
  const naive = promo("2026-12-24T18:00", "2026-12-24T20:00");
  const iso = promo("2026-12-24T17:00:00Z", "2026-12-24T19:00:00Z");
  for (const payload of [naive, iso]) {
    const before = await renderAppAt(at("2026-12-24T16:59:00Z"), payload);
    assert.equal(before.hero.includes("promo-bar"), false, "hidden before startAt");
    const inside = await renderAppAt(at("2026-12-24T18:00:00Z"), payload);
    assert.ok(inside.hero.includes("promo-bar") && inside.hero.includes("Wigilijna promocja"), "shown inside the window");
    const after = await renderAppAt(at("2026-12-24T19:01:00Z"), payload);
    assert.equal(after.hero.includes("promo-bar"), false, "hidden after endAt");
  }

  // «Na żywo»: autoOffAt у майбутньому — кнопка є; у минулому — немає (і як мс, і як ISO, і як час клубу без поясу).
  const now = at("2026-07-15T16:00:00Z"); // 18:00 CEST
  const live = (autoOffAt) => ({
    schemaVersion: 1,
    liveStream: { active: true, url: "https://twitch.tv/vade", autoOffAt, text: { pl: "Turniej" } },
  });
  for (const future of [now + 60_000, "2026-07-15T16:01:00Z", "2026-07-15T18:01"]) {
    const out = await renderAppAt(now, live(future));
    assert.ok(out.hero.includes("live__badge") && out.hero.includes("Na żywo"), `live shown for autoOffAt=${future}`);
  }
  for (const past of [now - 60_000, "2026-07-15T15:59:00Z", "2026-07-15T17:59"]) {
    const out = await renderAppAt(now, live(past));
    assert.equal(out.hero.includes("live__badge"), false, `live hidden for autoOffAt=${past}`);
  }
});
