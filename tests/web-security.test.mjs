import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { resolve, join } from "node:path";
import vm from "node:vm";
import { parseHeadersFile, parseCsp, validateHeaders } from "../scripts/check-headers.mjs";

const ROOT = process.cwd();
const VADE_DIR = resolve(ROOT, "vade");

function collectTextFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      results.push(...collectTextFiles(full));
    } else if (/\.(?:html|js|css|json)$/i.test(entry) || entry === "_headers") {
      results.push(full);
    }
  }
  return results;
}

function makeMockElement(id = "") {
  const listeners = new Map();
  const attrs = new Map();
  const classes = new Set();
  const styleProps = new Map();
  const styleObj = {
    setProperty(k, v) {
      styleProps.set(k, String(v));
    },
    getPropertyValue(k) {
      return styleProps.get(k) || "";
    },
    backgroundColor: "",
    backgroundImage: "",
    borderColor: "",
    height: "",
    transition: "",
    width: "",
  };
  let html = "";
  const children = [];

  const el = {
    id,
    tagName: "DIV",
    hidden: false,
    href: "",
    src: "",
    alt: "",
    textContent: "",
    dataset: {},
    style: styleObj,
    styleProps,
    children,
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
    setAttribute(k, v) {
      attrs.set(k, String(v));
    },
    getAttribute(k) {
      return attrs.has(k) ? attrs.get(k) : null;
    },
    removeAttribute(k) {
      attrs.delete(k);
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatchEvent(evt) {
      for (const fn of listeners.get(evt.type) || []) fn(evt);
    },
    appendChild(child) {
      children.push(child);
      return child;
    },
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

function runAppInSandbox({ configOverride = {}, storedConsent = null } = {}) {
  const baseConfig = vm.runInNewContext(
    `${readFileSync(resolve(VADE_DIR, "config.js"), "utf8")}; window.VADE_CONFIG;`,
    { window: {} }
  );
  const config = structuredClone(baseConfig);
  Object.assign(config, configOverride);
  if (configOverride.tracking) config.tracking = { ...baseConfig.tracking, ...configOverride.tracking };
  if (configOverride.booking) config.booking = { ...baseConfig.booking, ...configOverride.booking };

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

  const headScripts = [];
  const headEl = {
    appendChild(node) {
      headScripts.push(node);
      return node;
    },
  };
  const storage = new Map();
  if (storedConsent !== null) {
    storage.set("vade_consent_v1", JSON.stringify(storedConsent));
  }

  const docEl = makeMockElement("html");
  const bodyEl = makeMockElement("body");
  const document = {
    readyState: "loading",
    documentElement: docEl,
    body: bodyEl,
    head: headEl,
    title: "VADE",
    createElement(tag) {
      const node = makeMockElement();
      node.tagName = String(tag).toUpperCase();
      return node;
    },
    getElementsByTagName() {
      return [{ parentNode: { insertBefore: (n) => headScripts.push(n) } }];
    },
    querySelector(sel) {
      if (sel.startsWith("#")) return elementsById.get(sel.slice(1)) || null;
      return null;
    },
    querySelectorAll() {
      return [];
    },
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
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    fetch: () => Promise.resolve({ ok: false }),
    matchMedia: () => ({ matches: false }),
    requestAnimationFrame: (cb) => cb(),
    addEventListener() {},
    history: { state: null, replaceState() {} },
    location: { href: "https://vade-cyberclub.pages.dev/", search: "", origin: "https://vade-cyberclub.pages.dev" },
    navigator: { userAgent: "Mozilla/5.0", language: "pl-PL", languages: ["pl-PL"], serviceWorker: { register: () => Promise.resolve() } },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
    },
    sessionStorage: {
      getItem: () => null,
      setItem: () => {},
    },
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

  return { sandbox, elementsById, headScripts };
}

test("1. vade/_headers passes strict CSP & security header checks", () => {
  const raw = readFileSync(resolve(VADE_DIR, "_headers"), "utf8");
  const blocks = parseHeadersFile(raw);
  const errors = validateHeaders(blocks);
  assert.deepEqual(errors, []);

  const csp = parseCsp(blocks["/*"]["content-security-policy"]);
  assert.equal((csp.get("script-src") || []).includes("'unsafe-inline'"), false);
  assert.equal((csp.get("style-src") || []).includes("'unsafe-inline'"), false);
  assert.equal(blocks["/*"]["cross-origin-opener-policy"], "same-origin");
  assert.equal(blocks["/*"]["cross-origin-resource-policy"], "same-origin");
  assert.equal(blocks["/*"]["x-permitted-cross-domain-policies"], "none");
  assert.match(blocks["/*"]["content-security-policy-report-only"], /require-trusted-types-for\s+'script'/i);
  assert.match(blocks["/api/*"]["cache-control"], /\bno-store\b/i);

  // Негативна перевірка: unsafe-inline має відхилятися валідатором
  const broken = parseHeadersFile(raw.replace("style-src 'self'", "style-src 'self' 'unsafe-inline'"));
  assert.ok(validateHeaders(broken).length > 0);

  // TV stream scene (task 13): frame-src lists exactly the Twitch player and privacy-enhanced YouTube, nothing wider
  const frameSrc = csp.get("frame-src") || [];
  assert.ok(frameSrc.includes("https://player.twitch.tv"));
  assert.ok(frameSrc.includes("https://www.youtube-nocookie.com"));
  assert.equal(frameSrc.some((t) => t === "*" || t === "https:" || /^http:|\*/.test(t)), false);
  for (const bad of ["*", "https:", "http://player.twitch.tv", "https://*.twitch.tv"]) {
    const wide = parseHeadersFile(raw.replace("frame-src https://www.google.com", `frame-src ${bad} https://www.google.com`));
    assert.ok(validateHeaders(wide).length > 0, bad);
  }
  const noTwitch = parseHeadersFile(raw.replace(" https://player.twitch.tv", ""));
  assert.ok(validateHeaders(noTwitch).some((e) => /player\.twitch\.tv/.test(e)));
});

test("2. No inline style= attributes in vade/*.html or app.js/tv.js templates, and local qr.js is wired", () => {
  for (const htmlFile of ["index.html", "tv.html"]) {
    const html = readFileSync(resolve(VADE_DIR, htmlFile), "utf8");
    assert.equal(/\bstyle\s*=/i.test(html), false, `${htmlFile} must not contain inline style=`);
  }

  for (const jsFile of ["app.js", "tv.js", "club-map.js"]) {
    const js = readFileSync(resolve(VADE_DIR, jsFile), "utf8");
    assert.equal(/\bstyle\s*=\s*["'`]/i.test(js), false, `${jsFile} must not generate inline style="..." attributes`);
  }

  const indexHtml = readFileSync(resolve(VADE_DIR, "index.html"), "utf8");
  const qrPos = indexHtml.indexOf('<script src="qr.js"');
  const appPos = indexHtml.indexOf('<script src="app.js"');
  assert.ok(qrPos !== -1 && appPos !== -1 && qrPos < appPos, "index.html must load qr.js before app.js");

  const stylesCss = readFileSync(resolve(VADE_DIR, "styles.css"), "utf8");
  for (let i = 0; i <= 5; i += 1) {
    assert.ok(stylesCss.includes(`.slide__ph--${i}`), `styles.css must define .slide__ph--${i}`);
  }
});

test("3. No cdnjs references anywhere in vade/", () => {
  for (const file of collectTextFiles(VADE_DIR)) {
    const content = readFileSync(file, "utf8");
    assert.equal(/cdnjs/i.test(content), false, `Found cdnjs reference in ${file}`);
  }
});

test("4. Service Worker (vade/sw.js) enforces allow-list and cache exclusions", async () => {
  const swListeners = new Map();
  const cacheStore = new Map();
  const openCacheMock = {
    async addAll() {},
    async put(req, res) {
      const key = typeof req === "string" ? req : req.url;
      cacheStore.set(key, res);
    },
    async match() {
      return undefined;
    },
  };

  let nextFetchResponse = null;
  const swSandbox = {
    URL,
    Request: class MockRequest {
      constructor(url, opts = {}) {
        this.url = url;
        this.method = opts.method || "GET";
        this.mode = opts.mode || "cors";
        this.headers = new Map(Object.entries(opts.headers || {}));
      }
    },
    Response: class MockResponse {
      constructor(body = "", init = {}) {
        this.body = body;
        this.status = init.status ?? 200;
        this.type = init.type ?? "basic";
        this.headers = new Map(Object.entries(init.headers || {}));
      }
      clone() {
        return new swSandbox.Response(this.body, {
          status: this.status,
          type: this.type,
          headers: Object.fromEntries(this.headers.entries()),
        });
      }
      static error() {
        return new swSandbox.Response("", { status: 0, type: "error" });
      }
    },
    Promise,
    Set,
    Map,
    RegExp,
    Error,
    setTimeout,
    clearTimeout,
    caches: {
      open: async () => openCacheMock,
      keys: async () => [],
      delete: async () => true,
    },
    fetch: async () => nextFetchResponse,
    self: null,
  };
  swSandbox.self = {
    location: { origin: "https://vade-cyberclub.pages.dev" },
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
    addEventListener(type, fn) {
      swListeners.set(type, fn);
    },
  };

  const swCode = readFileSync(resolve(VADE_DIR, "sw.js"), "utf8");
  vm.runInNewContext(swCode, swSandbox, { filename: "sw.js" });

  const dispatchFetch = async ({ url, method = "GET", mode = "cors" }) => {
    let handledPromise = null;
    const req = new swSandbox.Request(url, { method, mode });
    swListeners.get("fetch")({
      request: req,
      respondWith(p) {
        handledPromise = p;
      },
    });
    if (!handledPromise) return { intercepted: false, response: null };
    return { intercepted: true, response: await handledPromise };
  };

  // Виключені методи та маршрути
  assert.equal((await dispatchFetch({ url: "https://vade-cyberclub.pages.dev/index.html", method: "POST" })).intercepted, false);
  assert.equal((await dispatchFetch({ url: "https://vade-cyberclub.pages.dev/api/status" })).intercepted, false);
  assert.equal((await dispatchFetch({ url: "https://vade-cyberclub.pages.dev/admin" })).intercepted, false);
  assert.equal((await dispatchFetch({ url: "https://vade-cyberclub.pages.dev/admin/panel" })).intercepted, false);
  assert.equal((await dispatchFetch({ url: "https://vade-cyberclub.pages.dev/book" })).intercepted, false);
  assert.equal((await dispatchFetch({ url: "https://vade-cyberclub.pages.dev/book/12" })).intercepted, false);
  assert.equal((await dispatchFetch({ url: "https://evil.example/app.js" })).intercepted, false);
  assert.equal((await dispatchFetch({ url: "https://vade-cyberclub.pages.dev/unknown-path" })).intercepted, false);

  // Allow-list працює для qr.js, tv.js, assets/*
  nextFetchResponse = new swSandbox.Response("ok", { status: 200, type: "basic" });
  assert.equal((await dispatchFetch({ url: "https://vade-cyberclub.pages.dev/qr.js" })).intercepted, true);
  assert.ok(cacheStore.has("https://vade-cyberclub.pages.dev/qr.js"));

  nextFetchResponse = new swSandbox.Response("ok", { status: 200, type: "basic" });
  assert.equal((await dispatchFetch({ url: "https://vade-cyberclub.pages.dev/tv.js" })).intercepted, true);
  assert.ok(cacheStore.has("https://vade-cyberclub.pages.dev/tv.js"));

  // Заборонені відповіді (non-200, opaque, no-store, private) не потрапляють до кешу
  for (const bad of [
    new swSandbox.Response("err", { status: 500, type: "basic" }),
    new swSandbox.Response("", { status: 200, type: "opaque" }),
    new swSandbox.Response("secret", { status: 200, type: "basic", headers: { "Cache-Control": "no-store" } }),
    new swSandbox.Response("user", { status: 200, type: "basic", headers: { "Cache-Control": "private, max-age=60" } }),
  ]) {
    cacheStore.clear();
    nextFetchResponse = bad;
    await dispatchFetch({ url: "https://vade-cyberclub.pages.dev/config.js" });
    assert.equal(cacheStore.size, 0, `Response status=${bad.status} type=${bad.type} cc=${bad.headers.get("Cache-Control")} must not be cached`);
  }
});

test("5. Consent-first analytics blocks gtag/gtm scripts until user accepts", () => {
  // Без збереженої згоди — жодних скриптів googletagmanager.com
  const initial = runAppInSandbox({
    configOverride: { tracking: { ga4: "G-TEST12345", gtm: "GTM-TEST99", consentRequired: true } },
    storedConsent: null,
  });

  const loadedBefore = initial.headScripts.map((s) => s.src);
  assert.equal(loadedBefore.some((src) => /googletagmanager\.com/i.test(src)), false);

  const consentDefaults = Array.from(initial.sandbox.dataLayer).map((item) => Array.from(item));
  assert.ok(
    consentDefaults.some(
      (args) =>
        args[0] === "consent" &&
        args[1] === "default" &&
        args[2]?.analytics_storage === "denied" &&
        args[2]?.ad_storage === "denied"
    ),
    "Consent Mode default must deny storage before user choice"
  );

  // Натискання Accept запускає завантаження GA4 та GTM
  const consentEl = initial.elementsById.get("consent");
  consentEl.dispatchEvent({
    type: "click",
    target: { closest: (sel) => (sel === "[data-consent]" ? { dataset: { consent: "all" } } : null) },
  });

  const loadedAfter = initial.headScripts.map((s) => s.src);
  assert.ok(loadedAfter.some((src) => src.includes("https://www.googletagmanager.com/gtag/js?id=G-TEST12345")));
  assert.ok(loadedAfter.some((src) => src.includes("https://www.googletagmanager.com/gtm.js?id=GTM-TEST99")));

  // Зі збереженою згодою на старті скрипти підвантажуються одразу
  const returning = runAppInSandbox({
    configOverride: { tracking: { ga4: "G-TEST12345", gtm: "GTM-TEST99", consentRequired: true } },
    storedConsent: { analytics: true, marketing: false },
  });
  const loadedReturning = returning.headScripts.map((s) => s.src);
  assert.ok(loadedReturning.some((src) => src.includes("gtag/js?id=G-TEST12345")));
  assert.ok(loadedReturning.some((src) => src.includes("gtm.js?id=GTM-TEST99")));
});

test("6. safeHref sanitizes dangerous schemes and preserves safe URLs across app.js", () => {
  const { elementsById } = runAppInSandbox({
    configOverride: {
      booking: { url: "javascript:alert(1)", title: "Book" },
      links: [
        { id: "bad1", url: "data:text/html,<script>alert(1)</script>", title: "Bad Data" },
        { id: "bad2", url: "vbscript:msgbox(1)", title: "Bad VBS" },
        { id: "bad3", url: "//evil.example/phish", title: "Bad ProtoRel" },
        { id: "good1", url: "https://vade.pl/book", title: "Good HTTPS" },
        { id: "good2", url: "tel:+48515588475", title: "Good Tel" },
        { id: "good3", url: "mailto:club@vade.pl", title: "Good Mail" },
        { id: "good4", url: "/tv", title: "Good Rel" },
        { id: "good5", url: "tv.html?lang=uk", title: "Good Page" },
      ],
    },
  });

  const headerBook = elementsById.get("headerBook");
  assert.equal(headerBook.href, "#");

  const mainHtml = elementsById.get("main").innerHTML;
  assert.equal(/javascript:|data:text\/html|vbscript:|\/\/evil\.example/i.test(mainHtml), false);
  assert.ok(mainHtml.includes('href="https://vade.pl/book"'));
  assert.ok(mainHtml.includes('href="tel:+48515588475"'));
  assert.ok(mainHtml.includes('href="mailto:club@vade.pl"'));
  assert.ok(mainHtml.includes('href="/tv"'));
  assert.ok(mainHtml.includes('href="tv.html?lang=uk"'));

  const appCode = readFileSync(resolve(VADE_DIR, "app.js"), "utf8");
  assert.ok(appCode.includes('href="${esc(safeHref(item.href))}"'), "Navigation links must use esc(safeHref(item.href))");
});

test("7. tv.js applies QR card styles via CSSOM without inline style= or SVG backgrounds", async () => {
  const createdCards = [];
  const qrRowEl = makeMockElement("tvQrRow");
  qrRowEl.querySelectorAll = (sel) => {
    if (sel !== ".tv-qr-card") return [];
    createdCards.length = 0;
    const count = (qrRowEl.innerHTML.match(/class="tv-qr-card(?:"|\s)/g) || []).length;
    for (let i = 0; i < count; i += 1) createdCards.push(makeMockElement());
    return createdCards;
  };

  const tvElements = {
    tvRoot: makeMockElement("tvRoot"),
    tvLogo: makeMockElement("tvLogo"),
    tvBrand: makeMockElement("tvBrand"),
    tvTitle: makeMockElement("tvTitle"),
    tvZones: makeMockElement("tvZones"),
    tvMap: makeMockElement("tvMap"),
    tvLegend: makeMockElement("tvLegend"),
    tvClock: makeMockElement("tvClock"),
    tvReconnect: makeMockElement("tvReconnect"),
    tvReconnectText: makeMockElement("tvReconnectText"),
    tvUpdated: makeMockElement("tvUpdated"),
    tvRight: makeMockElement("tvRight"),
    tvBanners: makeMockElement("tvBanners"),
    tvQrRow: qrRowEl,
  };

  const baseConfig = vm.runInNewContext(
    `${readFileSync(resolve(VADE_DIR, "config.js"), "utf8")}; window.VADE_CONFIG;`,
    { window: {} }
  );

  const tvSandbox = {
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
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 0,
    fetch: (url) => {
      if (String(url).includes("/api/tv-config")) {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            updatedAt: 123,
            slides: [],
            qrCards: [
              {
                id: "c1",
                enabled: true,
                label: "PNG BG",
                bgType: "image",
                bgImageDataUrl: "data:image/png;base64,iVBORw0KGgo=",
                bgColor: "#112233",
                qrText: "https://vade.pl",
              },
              {
                id: "c2",
                enabled: true,
                label: "SVG Blocked",
                bgType: "image",
                bgImageDataUrl: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
                bgColor: "#223344",
                qrText: "https://vade.pl",
              },
              {
                id: "c3",
                enabled: true,
                label: "Local Asset",
                bgType: "image",
                bgImageDataUrl: "assets/og-image.jpg",
                bgColor: "#334455",
                qrText: "https://vade.pl",
              },
              {
                id: "c4-lan",
                enabled: true,
                label: "Hall Door",
                scope: "lan",
                bgColor: "#111111",
                qrText: "DOOR-777",
              },
              {
                id: "c5-wifi",
                enabled: true,
                label: "WiFi",
                scope: "public",
                bgColor: "#111111",
                qrText: "WIFI:T:WPA;S:VADE;P:Secret;;",
              },
            ],
          }),
        });
      }
      return Promise.resolve({ ok: false });
    },
    location: { search: "" },
    navigator: {},
    document: {
      documentElement: makeMockElement("html"),
      title: "",
      getElementById: (id) => tvElements[id] || null,
      addEventListener() {},
    },
    VADE_CONFIG: baseConfig,
    VADE_CLUB_MAP: {
      normState: (s) => s || "offline",
      indexPcs: () => new Map(),
      renderSvg: () => "<svg></svg>",
    },
    VADE_QR: {
      toDataUrl: () => "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
    },
  };
  tvSandbox.window = tvSandbox;

  vm.runInNewContext(readFileSync(resolve(VADE_DIR, "tv.js"), "utf8"), tvSandbox, { filename: "tv.js" });

  await new Promise((r) => setTimeout(r, 20));
  assert.equal(/\bstyle\s*=/i.test(qrRowEl.innerHTML), false);
  assert.equal(createdCards.length, 3);
  assert.equal(createdCards[0].style.backgroundImage, 'url("data:image/png;base64,iVBORw0KGgo=")');
  assert.equal(createdCards[0].style.getPropertyValue("--tv-accent"), "#112233");
  assert.equal(createdCards[1].style.backgroundImage, "", "SVG backgroundImage must be blocked on QR cards");
  assert.equal(createdCards[2].style.backgroundImage, 'url("assets/og-image.jpg")');
});
