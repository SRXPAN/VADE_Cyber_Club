/* VADE — логіка сторінки: рендер з config.js, чотири мови (PL/EN/UA/RU), графік роботи, галерея,
   «Поділитися», банер cookies, аналітика з UTM-мітками, кнопка трансляції, галерея з Google Таблиці і PWA.
   Контент, переклади та ID трекерів змінюються в config.js. */
(() => {
  "use strict";

  const C = window.VADE_CONFIG;
  if (!C) {
    console.error("VADE: не завантажився config.js");
    return;
  }

  const site = C.site || {};
  const contacts = C.contacts || {};
  const T = C.tracking || {};
  const U = C.ui || {};

  /* ================= Утиліти ================= */

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (ch) => ESC[ch]);
  const icon = (name, cls = "") => `<svg class="ico ${cls}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
  const SAFE_REL_HREF_RE = /^(?:#[^\s]*|\/(?!\/)[^\s]*|[a-zA-Z0-9._-]+(?:\.html)?(?:[?#][^\s]*)?)$/;
  const SAFE_PROTOCOLS = new Set(["https:", "http:", "tel:", "mailto:"]);
  function safeHref(href) {
    if (typeof href !== "string") return "#";
    const trimmed = href.trim();
    if (!trimmed || /[\u0000-\u001f\u007f]/.test(trimmed)) return "#";
    if (/^(?:javascript|data|vbscript):/i.test(trimmed)) return "#";
    if (SAFE_REL_HREF_RE.test(trimmed)) return trimmed;
    try {
      const parsed = new URL(trimmed);
      if (SAFE_PROTOCOLS.has(parsed.protocol)) return trimmed;
    } catch {
      return "#";
    }
    return "#";
  }
  const SAFE_HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
  const SAFE_CSS_VAR_RE = /^var\(--[a-zA-Z0-9_-]+\)$/;
  function safeCssColor(val) {
    const s = String(val ?? "").trim();
    return SAFE_HEX_COLOR_RE.test(s) || SAFE_CSS_VAR_RE.test(s) ? s : "";
  }
  function applyAccentStyles(root = document) {
    $$("[data-brand-color]", root).forEach((el) => {
      const val = safeCssColor(el.dataset.brandColor);
      if (val) el.style.setProperty("--brand", val);
    });
    $$("[data-accent-color]", root).forEach((el) => {
      const val = safeCssColor(el.dataset.accentColor);
      if (val) el.style.setProperty("--c", val);
    });
  }
  const isWeb = (url) => /^https?:\/\//i.test(safeHref(url));
  const targetAttrs = (url) => (isWeb(url) ? ' target="_blank" rel="noopener"' : "");
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const store = {
    get(key) {
      try {
        return JSON.parse(localStorage.getItem(key));
      } catch {
        return null;
      }
    },
    set(key, value) {
      try {
        localStorage.setItem(key, JSON.stringify(value));
      } catch {
        /* приватний режим або заблоковане сховище — просто не запам'ятовуємо */
      }
    },
  };

  /* ================= Мови ================= */

  const LANG_KEY = "vade_lang";
  const LANGS = (C.languages?.list || []).filter((l) => l && l.code);
  if (!LANGS.length) LANGS.push({ code: "pl", label: "PL", name: "Polski", locale: "pl-PL" });
  const CODES = LANGS.map((l) => l.code);
  const DEFAULT_LANG = CODES.includes(C.languages?.default) ? C.languages.default : CODES[0];
  // «UA» — код країни, а не мови. Приймаємо його як синонім «uk», якщо хтось напише ?lang=ua
  const LANG_ALIASES = { ua: "uk" };
  // Пошуковим роботам — основна мова, щоб Google індексував польську версію, а не мову свого браузера
  const IS_BOT = /googlebot|google-inspectiontool|bingbot|yandex|duckduckbot|baiduspider|applebot|petalbot|facebookexternalhit|crawler|spider/i.test(
    navigator.userAgent
  );

  function normLang(tag) {
    if (typeof tag !== "string" || !tag.trim()) return null;
    const base = tag.trim().toLowerCase().split(/[-_]/)[0];
    const code = LANG_ALIASES[base] || base;
    return CODES.includes(code) ? code : null;
  }

  // Порядок: ?lang= у посиланні → вибір відвідувача (localStorage) → мови браузера → основна мова
  function detectLanguage() {
    const fromUrl = normLang(new URLSearchParams(location.search).get("lang"));
    if (fromUrl) return fromUrl;
    const saved = normLang(store.get(LANG_KEY));
    if (saved) return saved;
    if (!IS_BOT) {
      const preferred = navigator.languages?.length ? navigator.languages : [navigator.language];
      for (const tag of preferred) {
        const code = normLang(tag);
        if (code) return code;
      }
    }
    return DEFAULT_LANG;
  }

  let lang = detectLanguage();
  const langInfo = () => LANGS.find((l) => l.code === lang) || LANGS[0];

  const warned = new Set();
  const warnOnce = (message) => {
    if (warned.has(message)) return;
    warned.add(message);
    console.warn("[VADE] " + message);
  };

  const isDict = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

  // Значення з config: звичайний рядок (однаковий для всіх мов) або { pl, en, uk, ru }
  function tr(value, code = lang) {
    if (!isDict(value)) return value ?? "";
    if (value[code] != null) return value[code];
    if (T.debug) warnOnce(`немає перекладу «${code}» для ${JSON.stringify(value).slice(0, 80)}`);
    return value[DEFAULT_LANG] ?? Object.values(value).find((v) => v != null) ?? "";
  }

  // {phone}, {address} і {name} працюють у будь-якому тексті; решту змінних передає код
  const VARS = { name: site.name || "", phone: contacts.phoneLabel || contacts.phone || "", address: contacts.address || "" };
  const fill = (text, vars) => String(text ?? "").replace(/\{(\w+)\}/g, (match, key) => String(vars?.[key] ?? VARS[key] ?? match));

  // Текст із config поточною мовою (або мовою code)
  const t = (value, vars, code) => fill(tr(value, code), vars);

  // Текст інтерфейсу з config.ui за шляхом, напр. ui("status.open")
  const lookup = (path) => path.split(".").reduce((node, key) => (node == null ? undefined : node[key]), U);
  function ui(path, vars, code) {
    const value = lookup(path);
    if (value == null) {
      warnOnce(`у config.js немає тексту ui.${path}`);
      return path;
    }
    return fill(tr(value, code), vars);
  }
  const uiList = (path) => {
    const value = tr(lookup(path));
    return Array.isArray(value) ? value : [];
  };

  // Підписи для аналітики — завжди основною мовою, щоб одна кнопка не дробилась у звітах на чотири назви
  const tDef = (value) => t(value, null, DEFAULT_LANG);
  const uiDef = (path) => ui(path, null, DEFAULT_LANG);

  function formatNumber(value) {
    if (typeof value !== "number") return String(value);
    try {
      return new Intl.NumberFormat(langInfo().locale || lang).format(value);
    } catch {
      return String(value);
    }
  }

  // Рейтинг з одним знаком після коми за правилами мови: 5,0 / 5.0
  function formatRating(value) {
    try {
      return new Intl.NumberFormat(langInfo().locale || lang, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(value);
    } catch {
      return Number(value).toFixed(1);
    }
  }

  // Множина за правилами мови: 1 opinia / 2 opinie / 5 opinii
  function pluralText(path, n, vars) {
    const forms = tr(lookup(path));
    const values = { n: formatNumber(n), ...vars };
    if (!isDict(forms)) return fill(forms, values);
    let category = "other";
    try {
      category = new Intl.PluralRules(langInfo().locale || lang).select(n);
    } catch {
      /* старий браузер — лишається "other" */
    }
    return fill(forms[category] ?? forms.other ?? forms.many ?? Object.values(forms)[0], values);
  }

  /* ================= Дані ================= */

  const phoneHref = contacts.phone ? "tel:" + contacts.phone.replace(/[^\d+]/g, "") : "";
  const mapsQuery = contacts.mapsQuery || contacts.address || "";
  const pageUrl = site.url || location.href.split(/[?#]/)[0];
  // З ID місця Google Maps веде маршрут точно до клубу, а не просто до будинку
  const routeUrl =
    "https://www.google.com/maps/dir/?api=1&destination=" +
    encodeURIComponent(mapsQuery) +
    (contacts.mapsPlaceId ? "&destination_place_id=" + encodeURIComponent(contacts.mapsPlaceId) : "");

  /* ================= UTM-мітки ================= */

  // Мітки з адреси сторінки (?utm_source=instagram&utm_medium=bio) переносимо на зовнішні посилання
  // (онлайн-бронювання тощо), щоб система бронювання бачила, звідки прийшов клієнт.
  // Запам'ятовуємо їх на сесію: після перезавантаження без міток атрибуція не губиться.
  const UTM_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "utm_id"];
  const UTM_KEY = "vade_utm";

  const utm = (() => {
    if (T.utmPassthrough === false) return {};
    const params = new URLSearchParams(location.search);
    const found = {};
    UTM_KEYS.forEach((key) => {
      const value = params.get(key);
      if (value) found[key] = value.slice(0, 200);
    });
    try {
      if (Object.keys(found).length) sessionStorage.setItem(UTM_KEY, JSON.stringify(found));
      else return JSON.parse(sessionStorage.getItem(UTM_KEY)) || {};
    } catch {
      /* сховище заблоковане — працюємо лише з поточною адресою */
    }
    return found;
  })();
  const hasUtm = Object.keys(utm).length > 0;

  // Мітки, які вже є в посиланні, не перезаписуємо
  function withUtm(url) {
    if (!hasUtm || !isWeb(url)) return url;
    try {
      const target = new URL(url);
      UTM_KEYS.forEach((key) => {
        if (utm[key] && !target.searchParams.has(key)) target.searchParams.set(key, utm[key]);
      });
      return target.href;
    } catch {
      return url;
    }
  }

  // Після кожного рендеру: усі зовнішні http(s)-посилання, крім позначених data-no-utm
  // (кнопки «Поділитися» та Google Maps — там мітки не потрібні)
  function applyUtm(root = document) {
    if (!hasUtm) return;
    $$("a[href]", root).forEach((a) => {
      if (a.closest("[data-no-utm]")) return;
      const href = a.getAttribute("href");
      if (!isWeb(href)) return;
      const next = withUtm(href);
      if (next !== href) a.setAttribute("href", next);
    });
  }

  // Кольори іконок — лише з палітри бренду (бірюза / маджента), без «брендових» кольорів соцмереж:
  // так сторінка виглядає цілісно. Власний колір для кнопки — поле color у config.js → links.
  const MINT = "var(--accent)";
  const MAG = "var(--accent-2)";
  const NETWORKS = {
    instagram: ["Instagram", MAG],
    tiktok: ["TikTok", MINT],
    telegram: ["Telegram", MINT],
    discord: ["Discord", MAG],
    youtube: ["YouTube", MAG],
    facebook: ["Facebook", MINT],
    whatsapp: ["WhatsApp", MINT],
    viber: ["Viber", MAG],
    x: ["X", MINT],
  };
  const ICON_COLORS = {
    phone: MINT,
    utensils: MAG,
    trophy: MINT,
    handshake: MAG,
    "map-pin": MINT,
    "gamepad-2": MINT,
    monitor: MINT,
    link: MAG,
  };
  const colorFor = (item) => item.color || NETWORKS[item.icon]?.[1] || ICON_COLORS[item.icon] || MINT;

  /* ================= Аналітика та згода на cookies ================= */

  const CONSENT_KEY = "vade_consent_v1";
  const hasTrackers = Boolean(T.ga4 || T.gtm || T.metaPixel || T.tiktokPixel || T.clarity);
  const needsConsentUi = hasTrackers && T.consentRequired !== false;
  const ANALYTICS_TOOLS = [T.ga4 && "Google Analytics", T.gtm && "Google Tag Manager", T.clarity && "Microsoft Clarity"].filter(Boolean);
  const MARKETING_TOOLS = [(T.ga4 || T.gtm) && "Google Ads", T.metaPixel && "Meta Pixel", T.tiktokPixel && "TikTok Pixel"].filter(Boolean);

  let consent = T.consentRequired === false ? { analytics: true, marketing: true } : store.get(CONSENT_KEY);
  const loaded = { ga4: false, gtm: false, meta: false, tiktok: false, clarity: false };
  const granted = (kind) => Boolean(consent && consent[kind]);

  window.dataLayer = window.dataLayer || [];
  function gtag() {
    window.dataLayer.push(arguments);
  }
  window.gtag = window.gtag || gtag;

  const googleConsent = () => {
    const ads = granted("marketing") ? "granted" : "denied";
    return {
      analytics_storage: granted("analytics") ? "granted" : "denied",
      ad_storage: ads,
      ad_user_data: ads,
      ad_personalization: ads,
    };
  };

  function loadScript(src, integrity) {
    const script = document.createElement("script");
    script.async = true;
    if (integrity) {
      script.integrity = integrity;
      script.crossOrigin = "anonymous";
    }
    script.src = src;
    document.head.appendChild(script);
    return script;
  }

  function loadGa4() {
    if (!T.ga4 || loaded.ga4) return;
    loaded.ga4 = true;
    loadScript(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(T.ga4)}`);
    gtag("js", new Date());
    gtag("config", T.ga4, T.debug ? { debug_mode: true } : {});
  }

  function loadGtm() {
    if (!T.gtm || loaded.gtm) return;
    loaded.gtm = true;
    window.dataLayer.push({ "gtm.start": Date.now(), event: "gtm.js" });
    loadScript(`https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(T.gtm)}`);
  }

  function initAnalytics() {
    // Consent-first: за замовчуванням усе відхилено, сторонні скрипти не вантажаться до явної згоди
    window.dataLayer = window.dataLayer || [];
    gtag("consent", "default", {
      analytics_storage: "denied",
      ad_storage: "denied",
      ad_user_data: "denied",
      ad_personalization: "denied",
      wait_for_update: 500,
    });

    if (granted("analytics") || granted("marketing")) {
      gtag("consent", "update", googleConsent());
    }
    applyConsent();
  }

  function loadMeta() {
    /* Офіційний код Meta Pixel */
    !(function (f, b, e, v, n, t, s) {
      if (f.fbq) return;
      n = f.fbq = function () {
        n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments);
      };
      if (!f._fbq) f._fbq = n;
      n.push = n;
      n.loaded = !0;
      n.version = "2.0";
      n.queue = [];
      t = b.createElement(e);
      t.async = !0;
      t.src = v;
      s = b.getElementsByTagName(e)[0];
      s.parentNode.insertBefore(t, s);
    })(window, document, "script", "https://connect.facebook.net/en_US/fbevents.js");
    window.fbq("init", T.metaPixel);
    window.fbq("track", "PageView");
    loaded.meta = true;
  }

  function loadTikTok() {
    /* Офіційний код TikTok Pixel */
    !(function (w, d, t) {
      w.TiktokAnalyticsObject = t;
      const ttq = (w[t] = w[t] || []);
      ttq.methods = ["page", "track", "identify", "instances", "debug", "on", "off", "once", "ready", "alias", "group", "enableCookie", "disableCookie", "holdConsent", "revokeConsent", "grantConsent"];
      ttq.setAndDefer = function (obj, method) {
        obj[method] = function () {
          obj.push([method].concat(Array.prototype.slice.call(arguments, 0)));
        };
      };
      for (let i = 0; i < ttq.methods.length; i++) ttq.setAndDefer(ttq, ttq.methods[i]);
      ttq.instance = function (id) {
        const inst = ttq._i[id] || [];
        for (let n = 0; n < ttq.methods.length; n++) ttq.setAndDefer(inst, ttq.methods[n]);
        return inst;
      };
      ttq.load = function (id, opts) {
        const url = "https://analytics.tiktok.com/i18n/pixel/events.js";
        ttq._i = ttq._i || {};
        ttq._i[id] = [];
        ttq._i[id]._u = url;
        ttq._t = ttq._t || {};
        ttq._t[id] = +new Date();
        ttq._o = ttq._o || {};
        ttq._o[id] = opts || {};
        const s = d.createElement("script");
        s.type = "text/javascript";
        s.async = true;
        s.src = url + "?sdkid=" + id + "&lib=" + t;
        const first = d.getElementsByTagName("script")[0];
        first.parentNode.insertBefore(s, first);
      };
      ttq.load(T.tiktokPixel);
      ttq.page();
    })(window, document, "ttq");
    loaded.tiktok = true;
  }

  function loadClarity() {
    /* Офіційний код Microsoft Clarity */
    (function (c, l, a, r, i, t, y) {
      c[a] =
        c[a] ||
        function () {
          (c[a].q = c[a].q || []).push(arguments);
        };
      t = l.createElement(r);
      t.async = 1;
      t.src = "https://www.clarity.ms/tag/" + i;
      y = l.getElementsByTagName(r)[0];
      y.parentNode.insertBefore(t, y);
    })(window, document, "clarity", "script", T.clarity);
    loaded.clarity = true;
  }

  // Вмикає/вимикає трекери відповідно до поточної згоди
  function applyConsent() {
    const analytics = granted("analytics");
    const marketing = granted("marketing");

    if (analytics) {
      loadGa4();
      loadGtm();
    }
    if (T.clarity) {
      if (analytics && !loaded.clarity) loadClarity();
      if (loaded.clarity) window.clarity("consent", analytics);
    }
    if (T.metaPixel) {
      if (marketing && !loaded.meta) loadMeta();
      else if (loaded.meta) window.fbq("consent", marketing ? "grant" : "revoke");
    }
    if (T.tiktokPixel) {
      if (marketing && !loaded.tiktok) loadTikTok();
      else if (loaded.tiktok) marketing ? window.ttq.grantConsent() : window.ttq.revokeConsent();
    }
  }

  function saveConsent(choice) {
    consent = { analytics: Boolean(choice.analytics), marketing: Boolean(choice.marketing), ts: Date.now() };
    store.set(CONSENT_KEY, consent);
    gtag("consent", "update", googleConsent());
    applyConsent();
    window.dataLayer.push({ event: "vade_consent_update", consent_analytics: consent.analytics, consent_marketing: consent.marketing });
    $("#consent").hidden = true;
    updateActionBar(); // банер зник — нижня панель дій знову може з'явитись
  }

  // Назви подій для GA4 / GTM і відповідники стандартних подій Meta та TikTok
  const EVENT_NAMES = {
    booking: "booking_click",
    phone: "phone_click",
    social: "social_click",
    link: "link_click",
    route: "route_click",
    map: "map_open",
    share: "share",
    share_open: "share_open",
    copy_address: "copy_address",
    qr_download: "qr_download",
    gallery: "gallery_interact",
    language: "language_switch",
    live: "live_click",
    promo: "promo_click",
    review: "review_click",
    faq: "faq_open",
  };
  const META_EVENTS = { booking: "Lead", phone: "Contact", route: "FindLocation", map: "FindLocation" };
  const TIKTOK_EVENTS = { booking: "ClickButton", phone: "Contact", social: "ClickButton", link: "ClickButton", route: "ClickButton", live: "ClickButton", promo: "ClickButton" };

  function track(type, info = {}) {
    const name = EVENT_NAMES[type] || type;
    const params = { site_language: lang };
    if (info.id) params.link_id = info.id;
    if (info.label) params.link_text = info.label;
    if (info.url) params.link_url = info.url;
    if (type === "share" && info.id) params.method = info.id;

    if (T.debug) console.info("[VADE] подія:", name, params);

    if (T.ga4 && loaded.ga4) gtag("event", name, params);
    // Конверсія в GA4: натискання головної кнопки бронювання — це лід
    if (type === "booking" && T.ga4 && loaded.ga4 && typeof gtag === "function") {
      gtag("event", "generate_lead", { event_category: "booking", event_label: "Booking Button Clicked" });
    }
    if (T.gtm && loaded.gtm) window.dataLayer.push({ event: "vade_" + name, ...params });
    // Натискання «Забронювати» йде в Meta як стандартна подія Lead (конверсія), див. META_EVENTS
    if (loaded.meta && typeof window.fbq === "function") {
      if (META_EVENTS[type]) window.fbq("track", META_EVENTS[type], { content_name: info.label || name });
      else window.fbq("trackCustom", name, params);
    }
    if (loaded.tiktok && TIKTOK_EVENTS[type]) {
      // content_type у TikTok зарезервований під товари, тому тип кнопки передаємо в description
      window.ttq.track(TIKTOK_EVENTS[type], { content_name: info.label || name, description: name });
    }
    if (loaded.clarity) window.clarity("event", name);
  }

  function onTrackedClick(event) {
    if (event.type === "auxclick" && event.button !== 1) return;
    const el = event.target.closest("[data-track]");
    if (!el) return;
    const href = el.getAttribute("href");
    track(el.dataset.track, { id: el.dataset.id, label: el.dataset.label || el.textContent.trim(), url: href || undefined });
  }

  /* ================= Графік роботи ================= */

  const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
  const DAYS_EN = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]; // для schema.org

  const toMin = (hhmm) => {
    const [h, m] = hhmm.trim().split(":").map(Number);
    return h * 60 + (m || 0);
  };
  const fmt = (min) => `${String(Math.floor(min / 60) % 24).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

  function parseDay(value) {
    const v = String(value || "").trim().toLowerCase();
    if (!v || v === "closed") return null;
    if (v === "24h") return { open: 0, close: 1440, allDay: true };
    const [from, to] = v.split("-");
    if (!to) return null;
    const open = toMin(from);
    const close = toMin(to);
    return { open, close, allDay: open === 0 && close === 1440 };
  }

  const ALLOWED_CONTENT_KEYS = [
    "hours",
    "zones",
    "packages",
    "liveStream",
    "booking",
    "games",
    "highlights",
    "gallery",
    "reviews",
    "faq",
    "socials",
    "links",
    "promoBar",
  ];
  const CONTENT_DEFAULT_URL = "content.default.json";
  const CONTENT_API_URL = "/api/site-content";
  const CONTENT_API_TIMEOUT_MS = 1500;

  let schedule = [];
  let hasSchedule = false;
  let hoursExceptions = [];
  let exceptionByDate = new Map();

  function rebuildSchedule() {
    const hours = C.hours || {};
    schedule = DAYS.map((day) => parseDay(hours[day]));
    hoursExceptions = Array.isArray(hours.exceptions)
      ? hours.exceptions
          .filter(
            (e) =>
              e &&
              typeof e.date === "string" &&
              /^\d{4}-\d{2}-\d{2}$/.test(e.date.trim()) &&
              typeof e.hours === "string"
          )
          .map((e) => ({ date: e.date.trim(), hours: e.hours.trim(), parsed: parseDay(e.hours), note: e.note }))
      : [];
    exceptionByDate = new Map(hoursExceptions.map((e) => [e.date, e]));
    hasSchedule = schedule.some(Boolean) || hoursExceptions.length > 0;
  }

  // Дата клубу (YYYY-MM-DD) зі зсувом у днях. Арифметика — над календарною датою (Date.UTC(y, m-1, d+n)),
  // а не ±24 год: у дні переходу на літній/зимовий час доба має 23 або 25 годин.
  function clubDateKey(offsetDays = 0) {
    const now = new Date(Date.now());
    let y;
    let m;
    let d;
    try {
      const parts = new Intl.DateTimeFormat("en-GB", {
        timeZone: site.timeZone || undefined,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).formatToParts(now);
      y = Number(parts.find((p) => p.type === "year")?.value);
      m = Number(parts.find((p) => p.type === "month")?.value);
      d = Number(parts.find((p) => p.type === "day")?.value);
    } catch {
      /* запасний варіант за локальним часом нижче */
    }
    if (!(y > 0 && m > 0 && d > 0)) {
      y = now.getFullYear();
      m = now.getMonth() + 1;
      d = now.getDate();
    }
    const target = new Date(Date.UTC(y, m - 1, d + offsetDays));
    return `${target.getUTCFullYear()}-${String(target.getUTCMonth() + 1).padStart(2, "0")}-${String(target.getUTCDate()).padStart(2, "0")}`;
  }

  // Поточний день (0 = понеділок) і хвилини — за часом клубу, а не відвідувача
  function clubNow() {
    try {
      const parts = new Intl.DateTimeFormat("en-GB", {
        timeZone: site.timeZone || undefined,
        weekday: "short",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      }).formatToParts(new Date());
      const get = (type) => parts.find((p) => p.type === type)?.value;
      const day = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(get("weekday"));
      return { day, min: Number(get("hour")) * 60 + Number(get("minute")) };
    } catch {
      const d = new Date();
      return { day: (d.getDay() + 6) % 7, min: d.getHours() * 60 + d.getMinutes() };
    }
  }

  function formatExceptionDate(ymd) {
    const m = String(ymd || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return m ? `${m[3]}.${m[2]}` : String(ymd || "");
  }

  function getStatus() {
    const { day, min } = clubNow();
    const todayEx = exceptionByDate.get(clubDateKey(0));
    const yesterdayEx = exceptionByDate.get(clubDateKey(-1));
    const today = todayEx ? todayEx.parsed : schedule[day];
    const yesterday = yesterdayEx ? yesterdayEx.parsed : schedule[(day + 6) % 7];

    const exNote = todayEx ? t(todayEx.note) : "";
    const exSuffix = todayEx
      ? ` · ${formatExceptionDate(todayEx.date)} — ${dayText(todayEx.parsed)}${exNote ? ` (${exNote})` : ""}`
      : "";
    const withEx = (open, text) => ({ open, text: text ? `${text}${exSuffix}` : exSuffix.replace(/^ · /, "") });

    if (schedule.every((d) => d && d.allDay) && !hoursExceptions.length) return { open: true, text: ui("status.always") };
    // нічна зміна, що почалась учора
    if (yesterday && !yesterday.allDay && yesterday.close <= yesterday.open && min < yesterday.close) {
      return withEx(true, ui("status.until", { time: fmt(yesterday.close) }));
    }
    if (today) {
      if (today.allDay) return withEx(true, ui("status.allDay"));
      const overnight = today.close <= today.open;
      if (min >= today.open && (overnight || min < today.close)) return withEx(true, ui("status.until", { time: fmt(today.close) }));
      if (min < today.open) return withEx(false, ui("status.opensAt", { time: fmt(today.open) }));
    }
    for (let i = 1; i <= 7; i++) {
      const index = (day + i) % 7;
      const futureEx = exceptionByDate.get(clubDateKey(i));
      const next = futureEx ? futureEx.parsed : schedule[index];
      if (!next) continue;
      const time = fmt(next.open);
      return withEx(
        false,
        i === 1 ? ui("status.opensTomorrow", { time }) : ui("status.opensOn", { day: uiList("daysOn")[index] || DAYS_EN[index], time })
      );
    }
    return withEx(false, "");
  }

  function renderStatus() {
    if (!hasSchedule) return;
    const status = getStatus();
    $$("[data-status]").forEach((el) => {
      el.hidden = false;
      el.dataset.state = status.open ? "open" : "closed";
      $("[data-status-text]", el).innerHTML = `<b>${esc(ui(status.open ? "status.open" : "status.closed"))}</b>${status.text ? " · " + esc(status.text) : ""}`;
    });
  }

  const dayText = (d) => (!d ? ui("hours.dayOff") : d.allDay ? ui("hours.allDay") : `${fmt(d.open)} – ${fmt(d.close)}`);

  /* ================= Розмітка ================= */

  const section = (id, title, body) => `
    <section class="section rise" id="${id}" aria-labelledby="${id}-title">
      <h2 class="section__title" id="${id}-title">${esc(title)}</h2>
      ${body}
    </section>`;

  function zonedWallTimeToMs(y, m, d, hh, mm, ss, timeZone = site.timeZone || "Europe/Warsaw") {
    const utcGuess = Date.UTC(y, m - 1, d, hh, mm, ss);
    try {
      const fmtParts = (ms) => {
        const parts = new Intl.DateTimeFormat("en-GB", {
          timeZone,
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          hourCycle: "h23",
        }).formatToParts(new Date(ms));
        const get = (type) => Number(parts.find((p) => p.type === type)?.value);
        return Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
      };
      const candidate = utcGuess - (fmtParts(utcGuess) - utcGuess);
      return utcGuess - (fmtParts(candidate) - candidate);
    } catch {
      return utcGuess;
    }
  }

  function parseTimeMs(val) {
    if (typeof val === "number" && Number.isFinite(val) && val > 0) {
      return val > 1e11 ? val : val * 1000;
    }
    if (typeof val === "string" && val.trim()) {
      const s = val.trim();
      if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(s)) {
        const ms = Date.parse(s);
        return Number.isNaN(ms) ? null : ms;
      }
      const naive = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
      if (naive) {
        return zonedWallTimeToMs(
          Number(naive[1]),
          Number(naive[2]),
          Number(naive[3]),
          Number(naive[4] ?? "0"),
          Number(naive[5] ?? "0"),
          Number(naive[6] ?? "0")
        );
      }
      const ms = Date.parse(s);
      return Number.isNaN(ms) ? null : ms;
    }
    return null;
  }

  function isPromoBarActive() {
    const p = C.promoBar || {};
    if (p.enabled !== true || !t(p.text)) return false;
    const now = Date.now();
    const startMs = parseTimeMs(p.startAt);
    const endMs = parseTimeMs(p.endAt);
    if (startMs !== null && now < startMs) return false;
    if (endMs !== null && now > endMs) return false;
    return true;
  }

  function promoBarHtml() {
    if (!isPromoBarActive()) return "";
    const p = C.promoBar || {};
    const text = t(p.text);
    const badge = ui("promo.badge");
    const label = ui("promo.label");
    const safeUrl = p.url ? safeHref(p.url) : "";
    const inner = `
      <span class="promo-bar__badge">${icon("tag", "promo-bar__ico")}${esc(badge)}</span>
      <span class="promo-bar__text">${esc(text)}</span>`;
    if (safeUrl && safeUrl !== "#") {
      return `
        <a class="promo-bar rise" href="${esc(safeHref(p.url))}"${targetAttrs(safeUrl)} data-track="promo" data-id="promo_bar" data-label="${esc(tDef(p.text))}" aria-label="${esc(label)}: ${esc(text)}">
          ${inner}
          ${icon("arrow-up-right", "promo-bar__arrow")}
        </a>`;
    }
    return `
      <div class="promo-bar promo-bar--static rise" role="region" aria-label="${esc(label)}">
        ${inner}
      </div>`;
  }

  function heroHtml() {
    const socials = (C.socials || []).filter((s) => s.url && NETWORKS[s.network]);
    const tagline = t(site.tagline);
    const rightCol = liveHtml() + promoBarHtml() + ctaHtml() + kitHtml();
    return `
      <div class="hero-grid rise">
        <div class="hero__intro">
          <div class="hero__identity">
            <div class="hero__logo"><img src="${esc(site.logo || "assets/logo.svg")}" alt="${esc(ui("hero.logoAlt"))}" width="96" height="96" loading="eager" fetchpriority="high" decoding="async"></div>
            <div class="hero__titles">
              <h1 class="hero__name">${esc(site.name)}</h1>
              ${tagline ? `<p class="hero__tagline">${esc(tagline)}</p>` : ""}
            </div>
          </div>
          <div class="hero__badges">
            <p class="status" data-status hidden><span class="status__dot"></span><span data-status-text></span></p>
            ${availChipHtml()}
            ${priceChipHtml()}
            ${ratingChipHtml()}
          </div>
          ${heroAddressHtml()}
          ${
            socials.length
              ? `<ul class="socials" aria-label="${esc(ui("hero.socials"))}">${socials
                  .map(({ network, url }) => {
                    const [label, color] = NETWORKS[network];
                    return `<li><a class="social" href="${esc(safeHref(url))}" target="_blank" rel="noopener" aria-label="${label}" title="${label}" data-brand-color="${esc(safeCssColor(color))}" data-track="social" data-id="${network}" data-label="${label}">${icon(network)}</a></li>`;
                  })
                  .join("")}</ul>`
              : ""
          }
        </div>
        ${rightCol ? `<div class="hero__panel">${rightCol}</div>` : ""}
      </div>`;
  }

  // «od 5 zł/h» — найнижча ціна з зон; натиск прокручує до цін
  function priceChipHtml() {
    const price = priceFrom();
    if (!price) return "";
    const text = esc(ui("hero.priceFrom", { price: "%PRICE%" })).replace("%PRICE%", `<b>${esc(price)}</b>`);
    return `<a class="status status--chip" href="#zones" data-track="link" data-id="price_hero" data-label="${esc(uiDef("hero.priceHint"))}" title="${esc(ui("hero.priceHint"))}">${text}</a>`;
  }

  // Рейтинг Google — лише коли відгуків достатньо (reviews.showRatingFrom), інакше 5,0 з двох виглядає непереконливо
  function ratingChipHtml() {
    const r = C.reviews || {};
    if (!r.url || !r.rating || !(Number(r.count) >= Number(r.showRatingFrom ?? 15))) return "";
    const rating = formatRating(r.rating);
    const count = pluralText("reviews.count", Number(r.count));
    return `<a class="status status--chip" href="${esc(safeHref(r.url))}" target="_blank" rel="noopener" data-no-utm data-track="review" data-id="rating_hero" data-label="Google rating" aria-label="${esc(ui("reviews.ratingLabel", { rating }))}, ${esc(count)}">${icon("star", "star")}<b>${esc(rating)}</b><span aria-hidden="true">·</span>${esc(count)}</a>`;
  }

  // Адреса в шапці: одним натиском — маршрут у Google Maps
  function heroAddressHtml() {
    const street = contacts.postal?.street || contacts.address;
    if (!street) return "";
    return `
      <a class="hero__address" href="${esc(safeHref(routeUrl))}" target="_blank" rel="noopener" data-no-utm data-track="route" data-id="route_hero" data-label="${esc(uiDef("location.route"))}">
        ${icon("map-pin")}<span class="hero__street">${esc(street)}</span>
        <span class="hero__route">${icon("navigation")}${esc(ui("location.route"))}</span>
      </a>`;
  }

  // Смужка «залізо» та ряд ігор під кнопкою бронювання
  function kitHtml() {
    const specs = (C.highlights || []).map((s) => t(s)).filter(Boolean);
    const games = (C.games || []).map((g) => t(g)).filter(Boolean);
    if (!specs.length && !games.length) return "";
    return `
      <div class="kit rise">
        ${
          specs.length
            ? `<p class="kit__specs">${icon("monitor")}<span><span class="sr-only">${esc(ui("kit.label"))}: </span>${specs.map(esc).join('<span class="kit__sep" aria-hidden="true">·</span>')}</span></p>`
            : ""
        }
        ${games.length ? `<ul class="kit__games" aria-label="${esc(ui("kit.games"))}">${games.map((g) => `<li>${esc(g)}</li>`).join("")}</ul>` : ""}
      </div>`;
  }

  // Червона кнопка трансляції — лише коли liveStream.active === true, є посилання й не минув autoOffAt
  function isLiveActive() {
    const live = C.liveStream || {};
    if (live.active !== true || !live.url) return false;
    const offMs = parseTimeMs(live.autoOffAt);
    if (offMs !== null && Date.now() >= offMs) return false;
    return true;
  }

  function liveHtml() {
    if (!isLiveActive()) return "";
    const live = C.liveStream || {};
    const subtitle = t(live.subtitle);
    return `
      <a class="live rise" href="${esc(safeHref(live.url))}"${targetAttrs(live.url)} data-track="live" data-id="live_stream" data-label="${esc(tDef(live.text))}">
        <span class="live__badge"><span class="live__dot" aria-hidden="true"></span>${esc(ui("live.badge"))}</span>
        <span class="live__text">
          <span class="live__title">${esc(t(live.text))}</span>
          ${subtitle ? `<span class="live__sub">${esc(subtitle)}</span>` : ""}
        </span>
        ${icon("arrow-up-right", "live__arrow")}
      </a>`;
  }

  function ctaHtml() {
    const b = C.booking || {};
    if (!b.url) return "";
    const subtitle = t(b.subtitle);
    return `
      <a class="cta rise" href="${esc(safeHref(b.url))}"${targetAttrs(b.url)} data-track="booking" data-id="booking" data-label="${esc(tDef(b.title))}">
        <span class="cta__icon">${icon("calendar-check")}</span>
        <span class="cta__text">
          <span class="cta__title">${esc(t(b.title))}</span>
          ${subtitle ? `<span class="cta__sub">${esc(subtitle)}</span>` : ""}
        </span>
        ${icon("arrow-up-right", "cta__arrow")}
      </a>`;
  }

  function fullSiteHtml() {
    const f = C.fullSite || {};
    if (!f.url) return "";
    const subtitle = t(f.subtitle);
    return `
      <a class="cta cta--site rise" href="${esc(safeHref(f.url))}"${targetAttrs(f.url)} data-track="link" data-id="full_site" data-label="${esc(tDef(f.title))}">
        <span class="cta__icon">${icon("globe")}</span>
        <span class="cta__text">
          <span class="cta__title">${esc(t(f.title))}</span>
          ${subtitle ? `<span class="cta__sub">${esc(subtitle)}</span>` : ""}
        </span>
        ${icon("arrow-up-right", "cta__arrow")}
      </a>`;
  }

  function linksHtml() {
    const links = (C.links || [])
      .map((link) => {
        if (link.type === "phone") {
          return { ...link, url: link.url || phoneHref, subtitle: link.subtitle || contacts.phoneLabel, icon: link.icon || "phone" };
        }
        return link;
      })
      .filter((link) => link.url);
    if (!links.length) return "";

    return `
      <ul class="links rise">${links
        .map((link) => {
          const subtitle = t(link.subtitle);
          return `
        <li>
          <a class="link" href="${esc(safeHref(link.url))}"${targetAttrs(link.url)} data-track="${esc(link.type || "link")}" data-id="${esc(link.id || tDef(link.title))}" data-label="${esc(tDef(link.title))}">
            <span class="link__icon" data-accent-color="${esc(safeCssColor(colorFor(link)))}">${icon(link.icon || "link")}</span>
            <span class="link__body">
              <span class="link__title">${esc(t(link.title))}</span>
              ${subtitle ? `<span class="link__sub">${esc(subtitle)}</span>` : ""}
            </span>
            ${icon("arrow-up-right", "link__arrow")}
          </a>
        </li>`;
        })
        .join("")}
      </ul>`;
  }

  const PH_VARIANTS = 6;
  const placeholderHtml = (item, i) => `<div class="slide__ph slide__ph--${i % PH_VARIANTS}">${icon(item.icon || "gamepad-2")}</div>`;

  // Відео — за розширенням у шляху, тож ?параметри в посиланні не заважають (….mp4?raw=1)
  const isVideo = (src) => {
    try {
      return /\.(mp4|mov|webm)$/i.test(new URL(src, location.href).pathname);
    } catch {
      return false;
    }
  };

  // Більше фото — замість крапок лічильник «3 / 12»: ряд з десятків крапок не влазить у ширину телефона
  const MAX_DOTS = 8;

  function galleryHtml() {
    const items = C.gallery || [];
    if (!items.length) return "";
    const total = items.length;
    const slides = items
      .map((item, i) => {
        const caption = t(item.caption);
        return `
        <figure class="slide" role="group" aria-roledescription="${esc(ui("gallery.slide"))}" aria-label="${esc(ui("gallery.slideOf", { n: i + 1, total }))}" data-ph-index="${i}">
          ${
            item.src
              ? (item.isVideo || isVideo(item.src)
                ? `<video src="${esc(item.src)}" autoplay loop muted playsinline width="800" height="600"></video>`
                : `<img src="${esc(item.src)}" alt="${esc(caption || site.name)}" width="800" height="600" loading="lazy" decoding="async">`)
              : placeholderHtml(item, i)
          }
          ${caption ? `<figcaption>${esc(caption)}</figcaption>` : ""}
        </figure>`;
      })
      .join("");
    const nav =
      total > 1
        ? `
        <div class="carousel__nav">
          <button class="icon-btn icon-btn--sm carousel__arrow" type="button" data-dir="-1" aria-label="${esc(ui("gallery.prev"))}">${icon("chevron-left")}</button>
          ${
            total <= MAX_DOTS
              ? `<div class="dots">${items
                  .map((_, i) => `<button class="dot" type="button" aria-label="${esc(ui("gallery.photo", { n: i + 1 }))}" aria-current="${i === slideIndex}"></button>`)
                  .join("")}</div>`
              : `<span class="carousel__count" aria-hidden="true"><b data-count>${Math.min(slideIndex, total - 1) + 1}</b> / ${total}</span>`
          }
          <button class="icon-btn icon-btn--sm carousel__arrow" type="button" data-dir="1" aria-label="${esc(ui("gallery.next"))}">${icon("chevron-right")}</button>
        </div>`
        : "";
    return section(
      "gallery",
      ui("gallery.title"),
      `<div class="carousel" role="region" aria-roledescription="${esc(ui("gallery.carousel"))}" aria-label="${esc(ui("gallery.label"))}">
        <div class="carousel__rail" tabindex="0">${slides}</div>
        ${nav}
      </div>`
    );
  }

  // Зона без ціни не показується; поки цін немає зовсім — секція прихована
  const filled = (price) => price !== "" && price != null;
  // Тарифи зони за днями тижня (rates) — лише рядки з ціною
  const zoneRates = (zone) => (zone && Array.isArray(zone.rates) ? zone.rates.filter((r) => r && filled(r.price)) : []);
  const hasPrice = (zone) => Boolean(zone) && (filled(zone.price) || zoneRates(zone).length > 0);
  // Усі числові ціни зони: одна price або кілька з rates
  const zonePrices = (zone) =>
    [zone.price, ...zoneRates(zone).map((r) => r.price)].filter(filled).map(Number).filter(Number.isFinite);

  function zonesHtml() {
    const zones = (C.zones || []).filter(hasPrice);
    const packages = (C.packages || []).filter((p) => p && filled(p.price));
    if (!zones.length && !packages.length) return "";
    const currency = t(site.currency);
    const cards = zones
      .map((z) => {
        const badge = t(z.badge);
        const specs = (tr(z.specs) || []).map((s) => t(s)).filter(Boolean);
        const unit = t(z.unit) || ui("zones.unit");
        const per = currency ? `${currency}/${unit}` : unit;
        const rates = zoneRates(z);
        const price = rates.length
          ? `<ul class="zone__rates">${rates
              .map((r) => {
                const hours = t(r.hours);
                return `
              <li class="rate">
                <span class="rate__days">${esc(t(r.days))}</span>
                <span class="rate__price">${esc(formatNumber(r.price))} <small>${esc(per)}</small></span>
                ${hours ? `<span class="rate__hours">${esc(hours)}</span>` : ""}
              </li>`;
              })
              .join("")}</ul>`
          : `<p class="zone__price">${esc(formatNumber(z.price))} <small>${esc(per)}</small></p>`;
        return `
        <li class="zone${z.featured ? " zone--featured" : ""}">
          <div class="zone__top">
            <h3 class="zone__name">${esc(t(z.name))}</h3>
            ${badge ? `<span class="zone__badge">${esc(badge)}</span>` : ""}
          </div>
          ${price}
          ${specs.length ? `<ul class="zone__specs">${specs.map((s) => `<li>${esc(s)}</li>`).join("")}</ul>` : ""}
        </li>`;
      })
      .join("");
    // Пакети (напр. нічний): широка картка з ціною за пакет і подарунком у комплекті
    const packs = packages
      .map((p) => {
        const unit = t(p.unit);
        const details = t(p.details);
        const hours = t(p.hours);
        const bonus = t(p.bonus);
        return `
        <li class="pack">
          <div class="pack__body">
            <div class="pack__info">
              <h3 class="pack__name">${icon("moon")}${esc(t(p.name))}</h3>
              ${details ? `<p class="pack__details">${esc(details)}</p>` : ""}
              ${hours ? `<p class="pack__hours">${esc(hours)}</p>` : ""}
            </div>
            <p class="pack__price">${esc(formatNumber(p.price))} <small>${esc([currency, unit].filter(Boolean).join(" / "))}</small></p>
          </div>
          ${bonus ? `<p class="pack__bonus">${esc(bonus)}</p>` : ""}
        </li>`;
      })
      .join("");
    const note = t(C.zonesNote);
    return section(
      "zones",
      ui("zones.title"),
      `${cards ? `<ul class="zones">${cards}</ul>` : ""}${packs ? `<ul class="packs">${packs}</ul>` : ""}${note ? `<p class="section__note">${esc(note)}</p>` : ""}`
    );
  }

  // Найнижча ціна серед зон: «5 zł/h» — для шапки та {priceFrom} у FAQ. Немає цін — порожньо
  function priceFrom() {
    const zones = (C.zones || []).filter((z) => hasPrice(z) && zonePrices(z).length);
    if (!zones.length) return "";
    const lowest = (z) => Math.min(...zonePrices(z));
    const cheapest = zones.reduce((a, b) => (lowest(b) < lowest(a) ? b : a));
    const currency = t(site.currency);
    const unit = t(cheapest.unit) || ui("zones.unit");
    return `${formatNumber(lowest(cheapest))} ${currency ? `${currency}/${unit}` : unit}`;
  }

  // Відгуки: справжні цитати з Google і кнопка «Wystaw opinię» — так відгуки збираються швидше
  function reviewsHtml() {
    const r = C.reviews || {};
    const quotes = (r.quotes || []).map((q) => ({ ...q, body: t(q.text) })).filter((q) => q.body);
    if (!quotes.length && !r.writeUrl) return "";
    const stars = (n) => `<span class="stars" role="img" aria-label="${esc(ui("reviews.starsLabel", { n }))}">${icon("star").repeat(Math.max(0, Math.min(5, Math.round(n))))}</span>`;
    const cards = quotes
      .map((q) => {
        // Є переклад мовою сторінки — показуємо його з позначкою; інакше — оригінал мовою відгуку
        const translated = Boolean(q.lang && q.lang !== lang && isDict(q.text) && q.text[lang]);
        const text = translated ? q.text[lang] : isDict(q.text) && q.lang ? q.text[q.lang] ?? q.body : q.body;
        const note = translated ? t(q.translated) : "";
        return `
        <figure class="review">
          ${q.stars ? stars(q.stars) : ""}
          <blockquote class="review__text"${!translated && q.lang ? ` lang="${esc(q.lang)}"` : ""}>${esc(text)}</blockquote>
          <figcaption class="review__by">${esc(q.author)} · Google${note ? `<span class="review__note">${esc(note)}</span>` : ""}</figcaption>
        </figure>`;
      })
      .join("");
    const actions =
      r.writeUrl || r.url
        ? `
        <div class="reviews__actions">
          ${r.writeUrl ? `<a class="btn btn--primary" href="${esc(safeHref(r.writeUrl))}" target="_blank" rel="noopener" data-no-utm data-track="review" data-id="review_write" data-label="${esc(uiDef("reviews.write"))}">${icon("star")}${esc(ui("reviews.write"))}</a>` : ""}
          ${r.url ? `<a class="btn btn--text" href="${esc(safeHref(r.url))}" target="_blank" rel="noopener" data-no-utm data-track="review" data-id="review_all" data-label="${esc(uiDef("reviews.all"))}">${esc(ui("reviews.all"))}</a>` : ""}
        </div>
        ${r.writeUrl ? `<p class="section__note">${esc(ui("reviews.writeHint"))}</p>` : ""}`
        : "";
    return section("reviews", ui("reviews.title"), `${cards ? `<div class="reviews">${cards}</div>` : ""}${actions}`);
  }

  // Часті питання: показуються лише ті, що мають відповідь. {priceFrom} без цін — питання ховається
  const faqOpen = new Set(); // відкриті питання не згортаються при зміні мови
  function faqItems(code) {
    const vars = { priceFrom: priceFrom() || undefined };
    return (C.faq || [])
      .map((item, i) => ({ id: "faq_" + (i + 1), q: t(item.q, vars, code), a: t(item.a, vars, code) }))
      .filter((item) => item.q && item.a && !item.a.includes("{priceFrom}"));
  }

  function faqHtml() {
    const items = faqItems();
    if (!items.length) return "";
    const labels = Object.fromEntries(faqItems(DEFAULT_LANG).map((item) => [item.id, item.q]));
    return section(
      "faq",
      ui("faq.title"),
      `<div class="faq">${items
        .map(
          (item) => `
        <details class="faq__item" data-faq="${item.id}" data-label="${esc(labels[item.id] || item.q)}"${faqOpen.has(item.id) ? " open" : ""}>
          <summary>${esc(item.q)}${icon("chevron-down", "faq__chev")}</summary>
          <p>${esc(item.a)}</p>
        </details>`
        )
        .join("")}</div>`
    );
  }

  function onFaqToggle(event) {
    const item = event.target;
    if (!(item instanceof HTMLDetailsElement) || !item.dataset.faq) return;
    if (item.open) {
      faqOpen.add(item.dataset.faq);
      track("faq", { id: item.dataset.faq, label: item.dataset.label });
    } else {
      faqOpen.delete(item.dataset.faq);
    }
  }

  function locationHtml() {
    if (!hasSchedule && !contacts.address) return "";
    const today = clubNow().day;
    const todayKey = clubDateKey(0);
    const todayEx = exceptionByDate.get(todayKey);
    const days = uiList("days");

    const upcomingEx = hoursExceptions
      .filter((e) => e.date >= todayKey)
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(0, 5);

    const hours = hasSchedule
      ? `
        <div class="status-row" data-status hidden><span class="status__dot"></span><span data-status-text></span></div>
        <ul class="hours">${schedule
          .map((d, i) => {
            // Рядок дня поточного тижня (пн–нд) підміняє виняток на дату цього дня, не лише сьогоднішній.
            const dayEx = i === today ? todayEx : today >= 0 ? exceptionByDate.get(clubDateKey(i - today)) : undefined;
            const effective = dayEx ? dayEx.parsed : d;
            const note = dayEx ? t(dayEx.note) : "";
            return `
          <li${i === today ? ' class="is-today"' : ""}>
            <span>${esc(days[i] || DAYS_EN[i])}${i === today ? `<span class="hours__tag">${esc(ui("hours.today"))}</span>` : ""}</span>
            <span class="hours__time">${esc(dayText(effective))}${note ? ` <small class="hours__note">(${esc(note)})</small>` : ""}</span>
          </li>`;
          })
          .join("")}
        </ul>${
          upcomingEx.length
            ? `<div class="hours-exceptions">
                <p class="hours-exceptions__title">${esc(ui("hours.exceptions"))}</p>
                <ul class="hours hours--exceptions">${upcomingEx
                  .map((ex) => {
                    const note = t(ex.note);
                    return `
                <li class="hours__exception" data-date="${esc(ex.date)}">
                  <span><b>${esc(formatExceptionDate(ex.date))}</b> — ${esc(dayText(ex.parsed))}</span>
                  ${note ? `<span class="hours__note">${esc(note)}</span>` : ""}
                </li>`;
                  })
                  .join("")}</ul>
              </div>`
            : ""
        }`
      : "";

    const copyLabel = ui("location.copyAddress");
    const place = contacts.address
      ? `
        <div class="address">
          ${icon("map-pin")}
          <span class="address__text">${esc(contacts.address)}</span>
          <button class="icon-btn icon-btn--sm" type="button" data-copy="${esc(contacts.address)}" data-copy-msg="${esc(ui("location.addressCopied"))}" data-track="copy_address" data-id="copy_address" data-label="${esc(uiDef("location.copyAddress"))}" aria-label="${esc(copyLabel)}" title="${esc(copyLabel)}">${icon("copy")}</button>
        </div>
        <div class="map" id="map">${
          mapLoaded
            ? mapFrameHtml()
            : `
          <button class="map__facade" type="button" id="mapLoad">
            <span class="map__pin">${icon("map-pin")}</span>
            <span class="map__label">${esc(ui("location.showMap"))}</span>
          </button>`
        }
        </div>
        <div class="card__actions">
          <a class="btn btn--primary" href="${esc(safeHref(routeUrl))}" target="_blank" rel="noopener" data-no-utm data-track="route" data-id="route" data-label="${esc(uiDef("location.route"))}">${icon("navigation")}${esc(ui("location.route"))}</a>
          ${phoneHref ? `<a class="btn btn--ghost" href="${esc(safeHref(phoneHref))}" data-track="phone" data-id="phone_card" data-label="${esc(uiDef("location.call"))}">${icon("phone")}${esc(ui("location.call"))}</a>` : ""}
        </div>`
      : "";

    const hoursBlock = hours ? `<div class="location__hours">${hours}</div>` : "";
    const placeBlock = place ? `<div class="location__place">${place}</div>` : "";
    return section("location", ui("location.title"), `<div class="card location-grid${hours && place ? " location-grid--split" : ""}">${hoursBlock}${placeBlock}</div>`);
  }

  function footerHtml() {
    const privacyUrl = t(site.privacyUrl);
    const cookieBtn = needsConsentUi ? `<button class="linklike" type="button" id="cookieSettings">${esc(ui("consent.settings"))}</button>` : "";
    const privacy = privacyUrl ? `<a href="${esc(safeHref(privacyUrl))}"${targetAttrs(privacyUrl)}>${esc(ui("footer.privacy"))}</a>` : "";
    return `
      <p>© ${new Date().getFullYear()} ${esc(site.fullName || site.name)}</p>
      ${cookieBtn || privacy ? `<p class="footer__links">${cookieBtn}${privacy}</p>` : ""}`;
  }

  /* ================= Вільні ПК (агент на комп'ютерах → /api/status) ================= */

  // Дані приходять з functions/api/status.js. Поки їх немає (функцію не налаштовано, сайт відкрито
  // не з Cloudflare, жоден ПК ще не звітував) — бейдж і секція просто не показуються.
  const AV = C.availability || {};
  let pcData = null;
  let pcView = "map"; // "map" (за замовчуванням) | "list"
  let selectedPcNum = null;
  let tooltipPcNum = null;
  let mobileSheetPcNum = null;
  let mapSwiped = false;
  const isMobileViewport = () => window.matchMedia("(max-width: 767px)").matches;

  const M = window.VADE_CLUB_MAP;
  if (typeof M.onLayoutChange === "function") {
    M.onLayoutChange(() => {
      if (pcData) renderAvailability();
    });
  }
  const normPcState = (state) => M.normState(state);
  const extractPcNum = (pc) => M.extractNum(pc);
  const pcsOnline = () => (pcData ? pcData.pcs.filter((pc) => normPcState(pc.state) !== "offline") : []);
  const pcMapByNum = () => (pcData ? M.indexPcs(pcData.pcs) : new Map());
  // Перший рендер карти чекає схему з /api/map-layout (не довше 1,5 с), щоб запасна схема не блимала й не зсувала обраний ПК
  let mapLayoutGate = null;
  const waitMapLayout = () => {
    if (!mapLayoutGate) {
      mapLayoutGate = typeof M.whenLayoutReady === "function" ? M.whenLayoutReady(1500).catch(() => {}) : Promise.resolve();
    }
    return mapLayoutGate;
  };

  function bookingUrlForPc(pc) {
    const base = C.booking?.url || phoneHref;
    if (!base) return "";
    if (!isWeb(base)) return base;
    try {
      const target = new URL(base);
      if (pc?.num && !target.searchParams.has("pc")) target.searchParams.set("pc", String(pc.num));
      if (pc?.zone && !target.searchParams.has("zone")) target.searchParams.set("zone", pc.zone);
      return withUtm(target.href);
    } catch {
      return withUtm(base);
    }
  }

  function availChipHtml() {
    if (!pcData || !pcsOnline().length) return `<a class="status status--chip avail" data-avail hidden></a>`;
    const free = pcData.free;
    const text = free > 0 ? pluralText("availability.free", free) : ui("availability.none");
    const n = esc(formatNumber(free));
    const html = free > 0 ? esc(text).replace(n, `<b>${n}</b>`) : esc(text);
    const href = AV.showGrid === false ? "" : ' href="#pcs"';
    return `<a class="status status--chip avail" data-avail data-state="${free > 0 ? "open" : "closed"}"${href} data-track="link" data-id="pcs_hero" data-label="${esc(uiDef("availability.label"))}" title="${esc(ui("availability.label"))}"><span class="status__dot"></span><span>${html}</span></a>`;
  }

  function clock(sec) {
    try {
      return new Intl.DateTimeFormat(langInfo().locale || lang, { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Warsaw" }).format(new Date(sec * 1000));
    } catch {
      const d = new Date(sec * 1000);
      return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    }
  }

  // Назву зони з агента (напр. "Standard") показуємо перекладом із zones у config.js, якщо така зона там є
  function zoneTitle(zone) {
    if (!zone) return "";
    const key = zone.trim().toLowerCase();
    const match = (C.zones || []).find((z) => [tDef(z.name), t(z.name), z.id].some((v) => v && String(v).trim().toLowerCase() === key));
    return match ? t(match.name) : zone;
  }

  function clubMapHtml(byNum) {
    const svg = M.renderSvg(byNum, {
      interactive: true,
      selectedNum: selectedPcNum,
      svgClass: "club-map__svg",
      labels: {
        entrance: ui("availability.map.entrance"),
        admin: ui("availability.map.admin"),
        wc: ui("availability.map.wc"),
        exit: ui("availability.map.exit"),
        bar: ui("availability.map.bar"),
        lounge: ui("availability.map.lounge"),
        console: ui("availability.map.console"),
        stairs: ui("availability.map.stairs"),
        playstation: ui("availability.map.playstation"),
        fridge: ui("availability.map.fridge"),
        regular: ui("availability.map.regular"),
        stream: ui("availability.map.stream"),
        mapAria: ui("availability.map.label"),
      },
      formatAria: (pc, slot, state) =>
        [ui("availability.map.pcLabel", { n: slot.num }), zoneTitle(pc.zone || slot.zone), ui(`availability.state.${state}`)].filter(Boolean).join(" · "),
    });

    return `
      <div class="club-map${mapSwiped ? " is-scrolled" : ""}" data-club-map>
        <p class="club-map__hint" aria-hidden="true">${esc(ui("availability.map.scrollHint"))}</p>
        <div class="club-map__viewport" data-map-viewport>
          ${svg}
        </div>
        <div class="club-map__tooltip" data-map-tooltip hidden role="tooltip"></div>
      </div>`;
  }

  function bookBarHtml(byNum) {
    if (selectedPcNum == null) return "";
    const pc = byNum.get(selectedPcNum);
    if (!pc || pc.state !== "free") return "";
    const pcLabel = ui("availability.map.pcLabel", { n: pc.num });
    const zLabel = zoneTitle(pc.zone);
    const stateText = ui("availability.state.free");
    const href = bookingUrlForPc(pc);
    const isTel = /^tel:/i.test(href);
    const bookText = ui("availability.map.bookPc", { n: pc.num });
    return `
      <div class="pcs__bookbar">
        <div class="pcs__bookinfo">
          <span class="pcs__bookdot" aria-hidden="true"></span>
          <span class="pcs__bookmeta">
            <b>${esc(pcLabel)}</b>
            <small>${esc([zLabel, stateText].filter(Boolean).join(" · "))}</small>
          </span>
        </div>
        <div class="pcs__bookactions">
          ${
            href
              ? `<a class="btn btn--primary btn--sm" href="${esc(safeHref(href))}"${targetAttrs(href)} data-track="booking" data-id="booking_pc_${pc.num}" data-label="${esc(ui("availability.map.bookPc", { n: pc.num }, DEFAULT_LANG))}">${icon(isTel ? "phone" : "calendar-check")}${esc(bookText)}</a>`
              : ""
          }
          <button class="icon-btn icon-btn--sm" type="button" data-pc-clear aria-label="${esc(ui("share.close"))}">${icon("close")}</button>
        </div>
      </div>`;
  }

  function pcsHtml() {
    if (AV.showGrid === false || !pcData || !pcsOnline().length) return "";
    const byNum = pcMapByNum();
    // Якщо обраний ПК уже не вільний — знімаємо виділення
    if (selectedPcNum != null && byNum.get(selectedPcNum)?.state !== "free") selectedPcNum = null;

    const groups = [];
    pcData.pcs.forEach((raw) => {
      const pc = { ...raw, num: extractPcNum(raw), state: normPcState(raw.state) };
      const key = pc.zone || "";
      let group = groups.find((g) => g.key === key);
      if (!group) groups.push((group = { key, pcs: [] }));
      group.pcs.push(pc);
    });

    const zonesBar = groups.length
      ? `<div class="pcs__zones-bar">${groups
          .map((g) => {
            const free = g.pcs.filter((pc) => pc.state === "free").length;
            const total = g.pcs.length;
            const isStream = /stream/i.test(g.key);
            return `<span class="pcs__zpill${isStream ? " pcs__zpill--stream" : ""}${free > 0 ? " is-avail" : ""}"><b>${esc(zoneTitle(g.key) || ui("availability.otherZone"))}:</b> <span>${esc(free)}/${esc(total)}</span></span>`;
          })
          .join("")}</div>`
      : "";

    const listBody = () => {
      const tile = (pc) => {
        const stateText = ui(`availability.state.${pc.state}`);
        const sinceText = pc.state !== "offline" && pc.since ? ui(`availability.since.${pc.state}`, { time: clock(pc.since) }) : "";
        const isFree = pc.state === "free" && pc.num != null;
        const isSelected = isFree && selectedPcNum === pc.num;
        return `<li class="pc pc--${esc(pc.state)}${isFree ? " is-selectable" : ""}${isSelected ? " is-selected" : ""}"${isFree ? ` data-pc-num="${pc.num}" tabindex="0" role="button" aria-pressed="${isSelected}"` : ""} title="${esc([pc.name, stateText, sinceText].filter(Boolean).join(" · "))}">
            <span class="pc__name">${esc(pc.name)}</span>
            <span class="pc__state">${esc(stateText)}</span>
          </li>`;
      };
      return groups
        .map((g) => {
          const free = g.pcs.filter((pc) => pc.state === "free").length;
          const total = g.pcs.length;
          const head =
            groups.length > 1 || g.key
              ? `<h3 class="pcs__zone">${esc(zoneTitle(g.key) || ui("availability.otherZone"))}<span>${esc(free)}/${esc(total)}</span></h3>`
              : "";
          return `<div class="pcs__group">${head}<ul class="pcs">${g.pcs.map(tile).join("")}</ul></div>`;
        })
        .join("");
    };

    const body = pcView === "list" ? listBody() : clubMapHtml(byNum);
    const bookBar = `<div data-bookbar-slot>${isMobileViewport() ? "" : bookBarHtml(byNum)}</div>`;

    // «Заброньовано» та «Обслуговування» (лише від Vade Launcher) у легенді — тільки коли такий ПК зараз є
    const legend = ["free", "busy", "reserved", "maintenance", "offline"]
      .filter((s) => (s !== "maintenance" && s !== "reserved") || pcData.pcs.some((pc) => normPcState(pc.state) === s))
      .map((s) => `<span class="pcs__key pc--${s}"><i aria-hidden="true"></i>${esc(ui(`availability.state.${s}`))}</span>`)
      .join("");
    const note = `<p class="section__note pcs__note"><span class="pcs__legend">${legend}</span><span>${esc(ui("availability.updated", { time: clock(pcData.updated) }))}</span></p>`;

    return `
      <section class="section rise" id="pcs" aria-labelledby="pcs-title">
        <div class="pcs__head">
          <h2 class="section__title" id="pcs-title">${esc(ui("availability.title"))}</h2>
          <div class="pcs__toggle" role="group" aria-label="${esc(ui("availability.view.label"))}">
            <button class="pcs__toggle-btn" type="button" data-pc-view="map" aria-pressed="${pcView === "map"}">${icon("map")}<span>${esc(ui("availability.view.map"))}</span></button>
            <button class="pcs__toggle-btn" type="button" data-pc-view="list" aria-pressed="${pcView === "list"}">${icon("layout-grid")}<span>${esc(ui("availability.view.list"))}</span></button>
          </div>
        </div>
        ${zonesBar}
        ${body}
        ${bookBar}
        ${note}
      </section>`;
  }

  const pcsSlotHtml = () => `<div id="pcsSlot">${pcsHtml()}</div>`;

  // Оновлюємо лише бейдж, карту й навігацію — решта сторінки (галерея, відкриті FAQ) не перемальовується
  function renderAvailability() {
    const chip = $("[data-avail]");
    if (chip) chip.outerHTML = availChipHtml();
    const slot = $("#pcsSlot");
    if (slot) {
      const prevScroll = $("[data-map-viewport]", slot)?.scrollLeft || 0;
      const html = pcsHtml();
      // Секція з'являється з анімацією лише першого разу, далі тихо оновлюється
      if (slot.innerHTML && html) slot.classList.add("no-anim");
      slot.innerHTML = html;
      const viewport = $("[data-map-viewport]", slot);
      if (viewport && prevScroll) viewport.scrollLeft = prevScroll;
      applyUtm(slot);
    }
    renderPcSheet();
    renderHeader();
  }

  function renderPcSheet() {
    const sheet = $("#pcSheet");
    if (!sheet) return;
    if (mobileSheetPcNum == null || !pcData || !isMobileViewport()) {
      sheet.hidden = true;
      sheet.classList.remove("is-open");
      updateActionBar();
      return;
    }
    const pc = pcMapByNum().get(mobileSheetPcNum);
    if (!pc) {
      mobileSheetPcNum = null;
      sheet.hidden = true;
      sheet.classList.remove("is-open");
      updateActionBar();
      return;
    }
    const state = pc.state;
    const pcLabel = ui("availability.map.pcLabel", { n: pc.num });
    const zLabel = zoneTitle(pc.zone);
    const stateText = ui(`availability.state.${state}`);
    const sinceText = state !== "offline" && pc.since ? ui(`availability.since.${state}`, { time: clock(pc.since) }) : "";
    const href = state === "free" ? bookingUrlForPc(pc) : "";
    const isTel = /^tel:/i.test(href);
    const bookText = ui("availability.map.bookPc", { n: pc.num });

    sheet.className = `pc-sheet pc-sheet--${state} is-open`;
    sheet.innerHTML = `
      <div class="pc-sheet__head">
        <div class="pc-sheet__info">
          <span class="pc-sheet__dot" aria-hidden="true"></span>
          <div class="pc-sheet__meta">
            <div class="pc-sheet__title">
              <b>${esc(pcLabel)}</b>
              <span class="pc-sheet__badge">${esc(stateText)}</span>
            </div>
            <small>${esc([zLabel, sinceText].filter(Boolean).join(" · "))}</small>
          </div>
        </div>
        <button class="icon-btn" type="button" data-pc-sheet-close aria-label="${esc(ui("share.close"))}">${icon("close")}</button>
      </div>
      ${
        href
          ? `<a class="btn btn--primary pc-sheet__cta" href="${esc(safeHref(href))}"${targetAttrs(href)} data-track="booking" data-id="booking_pc_${pc.num}" data-label="${esc(ui("availability.map.bookPc", { n: pc.num }, DEFAULT_LANG))}">${icon(isTel ? "phone" : "calendar-check")}${esc(bookText)}</a>`
          : ""
      }`;
    sheet.hidden = false;
    applyUtm(sheet);
    updateActionBar();
  }

  function closePcSheet() {
    if (mobileSheetPcNum == null) return;
    mobileSheetPcNum = null;
    selectedPcNum = null;
    syncSelectedPcUi();
    renderPcSheet();
  }

  function showMapTooltip(el) {
    if (isMobileViewport()) return;
    const mapRoot = el?.closest("[data-club-map]");
    if (!mapRoot || !pcData) return;
    const tip = $("[data-map-tooltip]", mapRoot);
    if (!tip) return;
    const num = Number(el.dataset.pcNum);
    const pc = pcMapByNum().get(num);
    if (!pc) return;
    tooltipPcNum = num;

    const state = pc.state;
    const pcLabel = ui("availability.map.pcLabel", { n: num });
    const zLabel = zoneTitle(pc.zone);
    const stateText = ui(`availability.state.${state}`);
    const sinceText = state !== "offline" && pc.since ? ui(`availability.since.${state}`, { time: clock(pc.since) }) : "";

    tip.className = `club-map__tooltip club-map__tooltip--${state}`;
    tip.innerHTML = `
      <div class="club-map__tip-top">
        <b>${esc(pcLabel)}</b>
        <span class="club-map__tip-badge">${esc(stateText)}</span>
      </div>
      <div class="club-map__tip-meta">${esc([zLabel, sinceText].filter(Boolean).join(" · "))}</div>`;
    tip.hidden = false;

    const mapRect = mapRoot.getBoundingClientRect();
    const elRect = el.getBoundingClientRect();
    const tipRect = tip.getBoundingClientRect();
    const pad = 8;
    const centerX = elRect.left - mapRect.left + elRect.width / 2;
    const left = Math.max(pad, Math.min(mapRect.width - tipRect.width - pad, centerX - tipRect.width / 2));
    let top = elRect.top - mapRect.top - tipRect.height - 8;
    let placedBelow = false;
    if (top < 6) {
      top = elRect.bottom - mapRect.top + 8;
      placedBelow = true;
    }
    tip.style.left = `${Math.round(left)}px`;
    tip.style.top = `${Math.round(top)}px`;
    tip.classList.toggle("is-below", placedBelow);
  }

  function hideMapTooltip() {
    tooltipPcNum = null;
    const tip = $("[data-map-tooltip]");
    if (tip) tip.hidden = true;
  }

  function syncSelectedPcUi() {
    const slot = $("#pcsSlot");
    if (!slot) return;
    const byNum = pcMapByNum();
    $$("[data-pc-num]", slot).forEach((el) => {
      const n = Number(el.dataset.pcNum);
      const active = selectedPcNum === n && byNum.get(n)?.state === "free";
      el.classList.toggle("is-selected", active);
      if (el.hasAttribute("aria-pressed")) el.setAttribute("aria-pressed", String(active));
    });
    const bookSlot = $("[data-bookbar-slot]", slot);
    if (bookSlot) {
      bookSlot.innerHTML = isMobileViewport() ? "" : bookBarHtml(byNum);
      applyUtm(bookSlot);
    }
  }

  function handlePcActivate(el) {
    const num = Number(el.dataset.pcNum);
    const pc = pcMapByNum().get(num);
    if (!pc) return;
    if (isMobileViewport()) {
      hideMapTooltip();
      mobileSheetPcNum = mobileSheetPcNum === num ? null : num;
      selectedPcNum = mobileSheetPcNum != null && pc.state === "free" ? num : null;
      syncSelectedPcUi();
      renderPcSheet();
      return;
    }
    if (el.closest("[data-club-map]")) showMapTooltip(el);
    if (pc.state === "free") {
      selectedPcNum = selectedPcNum === num ? null : num;
      syncSelectedPcUi();
    } else if (selectedPcNum != null) {
      selectedPcNum = null;
      syncSelectedPcUi();
    }
  }

  async function fetchAvailability() {
    if (!AV.enabled || !AV.endpoint || document.hidden) return;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(AV.endpoint, { cache: "no-store", signal: controller.signal, headers: { Accept: "application/json" } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (!data || !Array.isArray(data.pcs)) throw new Error("bad data");
      await waitMapLayout();
      pcData = data;
    } catch (err) {
      if (C.debug) console.warn("[VADE] /api/status:", err);
      // Поки немає зв'язку, показуємо останні дані не довше 5 хвилин, потім ховаємо
      if (pcData && Date.now() / 1000 - pcData.updated > 300) pcData = null;
    } finally {
      clearTimeout(timer);
    }
    renderAvailability();
  }

  function initAvailability() {
    if (!AV.enabled || !AV.endpoint) return;
    fetchAvailability();
    const every = Math.max(15, Number(AV.refreshSeconds) || 60) * 1000;
    setInterval(fetchAvailability, every);
    // Повернулись на вкладку — одразу свіжі дані, а не через хвилину
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) fetchAvailability();
    });
  }

  function render() {
    $("#hero").innerHTML = heroHtml();
    $("#main").innerHTML =
      pcsSlotHtml() + linksHtml() + fullSiteHtml() + galleryHtml() + zonesHtml() + reviewsHtml() + locationHtml() + faqHtml();
    $("#footer").innerHTML = footerHtml();
    applyAccentStyles();
    $$(".rise").forEach((el, i) => el.style.setProperty("--i", i));
    renderHeader();
    applyUtm();

    // Якщо логотип не завантажився — підставляємо стандартний, щоб не було «битої» картинки
    $(".hero__logo img")?.addEventListener(
      "error",
      (e) => {
        e.currentTarget.src = "assets/logo.svg";
      },
      { once: true }
    );
  }

  /* ================= Галерея ================= */

  // Стан галереї переживає перемальовування: зміна мови не скидає поточне фото й автопрокрутку
  let slideIndex = 0;
  let autoplayOff = reduceMotion;
  let galleryReported = false;
  let autoplayTimer = 0;
  let galleryObserver = null;

  let carouselAbort = new AbortController(); // знімає слухачі window від попередньої каруселі

  function initCarousel() {
    clearInterval(autoplayTimer);
    galleryObserver?.disconnect();
    galleryObserver = null;
    carouselAbort.abort();
    carouselAbort = new AbortController();

    const root = $(".carousel");
    if (!root) return;
    const rail = $(".carousel__rail", root);
    const slides = Array.from(rail.children);
    const dots = $$(".dot", root);
    const counter = $("[data-count]", root);
    if (slideIndex >= slides.length) slideIndex = 0;
    let paused = false;
    let visible = true;

    // Фото, яке не завантажилось, замінюємо фірмовою заглушкою
    rail.addEventListener(
      "error",
      (e) => {
        if (e.target.tagName !== "IMG") return;
        const fig = e.target.closest(".slide");
        const i = Number(fig.dataset.phIndex);
        e.target.outerHTML = placeholderHtml((C.gallery || [])[i] || {}, i);
        fitHeight();
      },
      true
    );

    const go = (i, smooth = true) => {
      slideIndex = (i + slides.length) % slides.length;
      const slide = slides[slideIndex];
      rail.scrollTo({ left: slide.offsetLeft - (rail.clientWidth - slide.offsetWidth) / 2, behavior: smooth && !reduceMotion ? "smooth" : "auto" });
    };

    const sync = () => {
      const center = rail.scrollLeft + rail.clientWidth / 2;
      let best = 0;
      let bestDist = Infinity;
      slides.forEach((slide, i) => {
        const dist = Math.abs(slide.offsetLeft + slide.offsetWidth / 2 - center);
        if (dist < bestDist) {
          bestDist = dist;
          best = i;
        }
      });
      slideIndex = best;
      dots.forEach((dot, i) => dot.setAttribute("aria-current", String(i === best)));
      if (counter) counter.textContent = String(best + 1);
      fitHeight();
    };

    // На смартфонах (карусель) підганяємо висоту стрічки; на планшетах/ПК це адаптивна сітка з aspect-ratio
    const fitHeight = () => {
      if (window.matchMedia("(min-width: 768px)").matches) {
        rail.style.height = "";
        return;
      }
      const slide = slides[slideIndex];
      if (slide) rail.style.height = slide.offsetHeight + "px";
    };
    // Розміри фото/відео відомі лише після завантаження — тоді й перераховуємо
    rail.addEventListener("load", fitHeight, true);
    rail.addEventListener("loadedmetadata", fitHeight, true);
    window.addEventListener("resize", fitHeight, { passive: true, signal: carouselAbort.signal });

    // Після першої дії користувача автопрокрутку вимикаємо, щоб не «смикати» фото з-під пальця
    const onUser = () => {
      autoplayOff = true;
      if (!galleryReported) {
        galleryReported = true;
        track("gallery", { id: "gallery", label: uiDef("gallery.title") });
      }
    };

    let frame = 0;
    rail.addEventListener(
      "scroll",
      () => {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(sync);
      },
      { passive: true }
    );
    rail.addEventListener("pointerdown", onUser, { passive: true });
    rail.addEventListener("wheel", (e) => Math.abs(e.deltaX) > Math.abs(e.deltaY) && onUser(), { passive: true });
    rail.addEventListener("keydown", (e) => e.key.startsWith("Arrow") && onUser());

    root.addEventListener("click", (e) => {
      const dot = e.target.closest(".dot");
      const arrow = e.target.closest("[data-dir]");
      if (dot) go(dots.indexOf(dot));
      else if (arrow) go(slideIndex + Number(arrow.dataset.dir));
      else return;
      onUser();
    });

    root.addEventListener("mouseenter", () => (paused = true));
    root.addEventListener("mouseleave", () => (paused = false));
    root.addEventListener("focusin", () => (paused = true));
    root.addEventListener("focusout", () => (paused = false));
    if ("IntersectionObserver" in window) {
      galleryObserver = new IntersectionObserver(([entry]) => (visible = entry.isIntersecting), { threshold: 0.4 });
      galleryObserver.observe(root);
    }

    if (slideIndex) go(slideIndex, false);
    fitHeight();

    if (slides.length > 1 && !autoplayOff) {
      autoplayTimer = setInterval(() => {
        if (!autoplayOff && !paused && visible && !document.hidden) go(slideIndex + 1);
      }, 4500);
    }
  }

  /* ================= Галерея з Google Таблиці ================= */

  // Таблиця: колонка A — посилання на фото/відео, B — тип («фото» / «відео»), C — підпис (необов'язково).
  // Перший рядок — заголовки.
  // Рядки без посилання http(s) (порожні, інструкція збоку тощо) пропускаються.
  // Якщо таблиця недоступна або в ній ще немає посилань — лишається галерея з config.js.

  // CSV з лапками: коми й переноси рядків усередині "…" — частина клітинки, "" — це одна лапка
  function parseCsv(text) {
    const rows = [];
    let row = [];
    let cell = "";
    let quoted = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (quoted) {
        if (ch === '"' && text[i + 1] === '"') {
          cell += '"';
          i++;
        } else if (ch === '"') quoted = false;
        else cell += ch;
      } else if (ch === '"') quoted = true;
      else if (ch === ",") {
        row.push(cell);
        cell = "";
      } else if (ch === "\n" || ch === "\r") {
        if (ch === "\r" && text[i + 1] === "\n") i++;
        row.push(cell);
        rows.push(row);
        row = [];
        cell = "";
      } else cell += ch;
    }
    row.push(cell);
    rows.push(row);
    return rows;
  }

  // Білий список джерел: з таблиці приймаються ЛИШЕ файли Imgur і файли з цього ж сайту (assets/…).
  // Посилання на будь-який інший сайт ігнорується — навіть якщо хтось чужий отримає доступ до таблиці,
  // підставити в галерею картинку з довільного сайту не вийде.
  // Посилання Imgur на сторінку (imgur.com/abc) → пряме на файл: i.imgur.com/abc.mp4 для відео, abc.jpeg для фото; .gifv → .mp4
  const IMGUR_HOSTS = ["imgur.com", "www.imgur.com", "m.imgur.com", "i.imgur.com"];
  const IMGUR_FILE = /^[A-Za-z0-9]{5,10}(\.(jpe?g|png|gif|gifv|webp|mp4))?$/i; // ID Imgur — лише латиниця й цифри

  // Файли з цього ж сайту — лише фото чи відео за розширенням
  const MEDIA_FILE = /\.(jpe?g|png|gif|webp|avif|mp4|webm|mov)$/i;

  function normalizeMediaUrl(raw, isVideoType) {
    // Порожня клітинка без цієї перевірки перетворювалась на адресу самого сайту і ставала порожнім слайдом
    if (typeof raw !== "string" || !raw.trim()) return "";
    let url;
    try {
      url = new URL(raw.trim(), location.href); // відносний шлях (assets/foto/…) — від адреси сайту
    } catch {
      return "";
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") return "";
    if (url.origin === location.origin) return MEDIA_FILE.test(url.pathname) ? url.href : "";
    if (!IMGUR_HOSTS.includes(url.hostname.toLowerCase())) return "";

    const [id, ...rest] = url.pathname.split("/").filter(Boolean);
    if (!id || rest.length || !IMGUR_FILE.test(id)) return ""; // альбоми (/a/…), галереї та інше не підтримуються
    if (/\.gifv$/i.test(id)) return `https://i.imgur.com/${id.replace(/\.gifv$/i, ".mp4")}`;
    return `https://i.imgur.com/${/\.\w+$/.test(id) ? id : id + (isVideoType ? ".mp4" : ".jpeg")}`;
  }

  async function fetchGalleryData() {
    if (!C.galleryCsvUrl) return false;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(C.galleryCsvUrl, { cache: "no-store", signal: controller.signal });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const items = parseCsv(await res.text())
        .slice(1)
        .map(([url = "", mediaType = "", ...captions]) => {
          const isVideoType = /відео|video/i.test(mediaType);
          const item = { src: normalizeMediaUrl(url, isVideoType), isVideo: isVideoType };
          // Підписи: C, D, E, F — мовами в порядку кнопок (PL, UA, EN, RU); бракує мови — береться основна
          const caption = {};
          LANGS.forEach((l, i) => {
            const text = (captions[i] || "").trim();
            if (text) caption[l.code] = text;
          });
          if (Object.keys(caption).length) item.caption = caption;
          return item;
        })
        .filter((item) => item.src);
      if (!items.length) return false;
      C.gallery = items;
      return true;
    } catch (error) {
      if (T.debug) warnOnce("не вдалося завантажити галерею з таблиці: " + error);
      return false;
    } finally {
      clearTimeout(timeout);
    }
  }

  /* ================= Карта ================= */

  // Карта Google вантажиться лише після натискання: сторінка відкривається швидше і не ставить зайвих cookies.
  // Мова підписів на карті — та сама, що й на сайті.
  let mapLoaded = false;

  const mapFrameHtml = () => {
    const src = `https://www.google.com/maps?q=${encodeURIComponent(mapsQuery)}&hl=${encodeURIComponent(lang)}&z=16&output=embed`;
    return `<iframe src="${esc(src)}" title="${esc(ui("location.mapTitle"))}" referrerpolicy="no-referrer-when-downgrade" allowfullscreen></iframe>`;
  };

  function onMainClick(event) {
    if (event.target.closest("#mapLoad")) {
      mapLoaded = true;
      $("#map").innerHTML = mapFrameHtml();
      track("map", { id: "map", label: uiDef("location.showMap") });
      return;
    }
    const viewBtn = event.target.closest("[data-pc-view]");
    if (viewBtn) {
      const next = viewBtn.dataset.pcView;
      if (next !== pcView && (next === "map" || next === "list")) {
        pcView = next;
        hideMapTooltip();
        renderAvailability();
      }
      return;
    }
    if (event.target.closest("[data-pc-clear]")) {
      selectedPcNum = null;
      syncSelectedPcUi();
      return;
    }
    const pcEl = event.target.closest("[data-pc-num]");
    if (pcEl) {
      handlePcActivate(pcEl);
      return;
    }
    if (!event.target.closest("[data-map-tooltip]")) hideMapTooltip();
  }

  function onMainPointerOver(event) {
    if (event.pointerType !== "mouse") return;
    const pcEl = event.target.closest(".map-pc[data-pc-num]");
    if (pcEl) showMapTooltip(pcEl);
  }

  function onMainPointerOut(event) {
    if (event.pointerType !== "mouse") return;
    const fromPc = event.target.closest(".map-pc[data-pc-num]");
    if (!fromPc) return;
    const toPc = event.relatedTarget?.closest?.(".map-pc[data-pc-num]");
    if (!toPc) hideMapTooltip();
  }

  function onMainFocusIn(event) {
    const pcEl = event.target.closest(".map-pc[data-pc-num]");
    if (pcEl) showMapTooltip(pcEl);
  }

  function onMainFocusOut(event) {
    const fromPc = event.target.closest(".map-pc[data-pc-num]");
    if (!fromPc) return;
    const toPc = event.relatedTarget?.closest?.(".map-pc[data-pc-num]");
    if (!toPc) hideMapTooltip();
  }

  function onMainKeyDown(event) {
    if (event.key !== "Enter" && event.key !== " ") return;
    const pcEl = event.target.closest("[data-pc-num]");
    if (!pcEl) return;
    event.preventDefault();
    handlePcActivate(pcEl);
  }

  function onDocumentClick(event) {
    if (tooltipPcNum != null && !event.target.closest("[data-club-map]")) hideMapTooltip();
    if (mobileSheetPcNum != null && !event.target.closest("#pcSheet") && !event.target.closest("[data-pc-num]")) closePcSheet();
  }

  /* ================= Копіювання та сповіщення ================= */

  let toastTimer = 0;
  function toast(message) {
    const el = $("#toast");
    // Відкрите модальне вікно перекриває все, тому показуємо сповіщення всередині нього
    (document.querySelector("dialog[open]") || document.body).appendChild(el);
    el.innerHTML = `${icon("check")}<span>${esc(message)}</span>`;
    el.classList.add("is-visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("is-visible"), 2200);
  }

  async function copyText(text, host) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.opacity = "0";
      host.appendChild(area);
      area.select();
      document.execCommand("copy");
      area.remove();
    }
  }

  function onCopyClick(event) {
    const btn = event.target.closest("[data-copy]");
    if (!btn) return;
    copyText(btn.dataset.copy, btn.closest("dialog") || document.body).then(() => toast(btn.dataset.copyMsg || ui("copied")));
  }

  /* ================= «Поділитися» ================= */

  const SHARE_TARGETS = [
    ["telegram", (u, t) => `https://t.me/share/url?url=${u}&text=${t}`],
    ["whatsapp", (u, t) => `https://wa.me/?text=${t}%20${u}`],
    ["viber", (u, t) => `viber://forward?text=${t}%20${u}`],
    ["facebook", (u) => `https://www.facebook.com/sharer/sharer.php?u=${u}`],
    ["x", (u, t) => `https://x.com/intent/tweet?url=${u}&text=${t}`],
  ];
  let qrState = "idle";

  function shareHtml() {
    const u = encodeURIComponent(pageUrl);
    const text = encodeURIComponent([site.name, t(site.tagline)].filter(Boolean).join(" — "));
    const items = SHARE_TARGETS.map(([id, make]) => {
      const href = make(u, text);
      const [label, color] = NETWORKS[id];
      return `<a class="share-item" href="${esc(href)}"${targetAttrs(href)} data-accent-color="${esc(safeCssColor(color))}" data-track="share" data-id="${id}" data-label="${label}"><span class="share-item__icon">${icon(id)}</span>${label}</a>`;
    }).join("");
    const native = navigator.share
      ? `<button class="share-item" type="button" id="nativeShare"><span class="share-item__icon">${icon("share-2")}</span>${esc(ui("share.more"))}</button>`
      : "";

    return `
      <div class="sheet__inner" data-no-utm>
        <div class="sheet__grab" aria-hidden="true"></div>
        <div class="sheet__head">
          <h2 class="sheet__title" id="shareTitle">${esc(ui("share.title"))}</h2>
          <button class="icon-btn icon-btn--sm" type="button" data-close aria-label="${esc(ui("share.close"))}">${icon("close")}</button>
        </div>
        <div class="share-grid">${items}${native}</div>
        <div class="copy-row">
          <input type="text" value="${esc(pageUrl)}" readonly aria-label="${esc(ui("share.link"))}">
          <button class="btn btn--primary" type="button" data-copy="${esc(pageUrl)}" data-copy-msg="${esc(ui("share.copied"))}" data-track="share" data-id="copy" data-label="${esc(uiDef("share.copy"))}">${icon("copy")}${esc(ui("share.copy"))}</button>
        </div>
        <div class="qr" id="qr" hidden>
          <canvas width="1024" height="1024" role="img" aria-label="${esc(ui("share.qrAlt"))}"></canvas>
          <div class="qr__text">
            <b>${esc(ui("share.qrTitle"))}</b>
            <p>${esc(ui("share.qrText"))}</p>
            <button class="btn btn--ghost btn--sm" type="button" id="qrDownload" data-track="qr_download" data-id="qr_download" data-label="${esc(uiDef("share.qrSave"))}">${icon("download")}${esc(ui("share.qrSave"))}</button>
          </div>
        </div>
      </div>`;
  }

  function drawQr() {
    const box = $("#qr");
    const canvas = $("canvas", box);
    const qrApi = window.VADE_QR;
    if (!box || !canvas || !qrApi?.encodeMatrix) return false;
    let matrix;
    try {
      matrix = qrApi.encodeMatrix(pageUrl);
    } catch {
      return false;
    }
    const count = matrix.size;
    const quiet = 4;
    const cell = Math.floor(canvas.width / (count + quiet * 2));
    const offset = Math.floor((canvas.width - cell * count) / 2);
    const ctx = canvas.getContext("2d");
    if (!ctx) return false;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#0a0b0d";
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (matrix.modules[r * count + c]) ctx.fillRect(offset + c * cell, offset + r * cell, cell, cell);
      }
    }
    box.hidden = false;
    return true;
  }

  function ensureQr() {
    if (qrState === "ready") {
      drawQr();
      return;
    }
    if (!window.VADE_QR?.encodeMatrix) {
      qrState = "error";
      return;
    }
    qrState = drawQr() ? "ready" : "error";
  }

  function downloadQr() {
    $("#qr canvas")?.toBlob((blob) => {
      if (!blob) return;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `${(site.name || "qr").toLowerCase().replace(/\s+/g, "-")}-qr.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }, "image/png");
  }

  // Вміст вікна перемальовується при зміні мови; QR, якщо вже був, малюємо знову
  function renderShare() {
    const dialog = $("#share");
    if (!dialog) return;
    dialog.innerHTML = shareHtml();
    applyAccentStyles(dialog);
    if (qrState === "ready") drawQr();
  }

  function initShare() {
    const dialog = $("#share");
    const button = $("#shareBtn");
    if (!dialog || !button) return;
    button.hidden = false;

    button.addEventListener("click", () => {
      if (typeof dialog.showModal === "function") {
        dialog.showModal();
        ensureQr();
      } else if (navigator.share) {
        navigator.share({ title: document.title, url: pageUrl }).catch(() => {});
      } else {
        copyText(pageUrl, document.body).then(() => toast(ui("share.copied")));
      }
      track("share_open", { id: "share_open", label: uiDef("share.title") });
    });

    dialog.addEventListener("click", (e) => {
      if (e.target === dialog || e.target.closest("[data-close]")) {
        dialog.close();
      } else if (e.target.closest("#nativeShare")) {
        navigator
          .share({ title: document.title, url: pageUrl })
          .then(() => track("share", { id: "native", label: "native" }))
          .catch(() => {});
      } else if (e.target.closest("#qrDownload")) {
        downloadQr();
      }
    });
  }

  /* ================= Панель дій унизу (телефон) ================= */

  // «Trasa» і «Zarezerwuj» завжди під пальцем. Панель з'являється, коли головна кнопка бронювання
  // прокрутилась за екран, і ховається, поки видно банер cookies або кнопки в блоці «Godziny i adres».
  // Окрема кнопка «Zadzwoń» з'являється, лише коли бронювання — не дзвінок (інакше дві однакові кнопки).
  const actionBarState = { ctaVisible: true, actionsVisible: false };
  let actionBarObserver = null;

  function renderActionBar() {
    const bar = $("#actionBar");
    if (!bar) return;
    const b = C.booking || {};
    const buttons = [];
    if (mapsQuery) {
      buttons.push(
        `<a class="actionbar__btn" href="${esc(safeHref(routeUrl))}" target="_blank" rel="noopener" data-no-utm data-track="route" data-id="route_bar" data-label="${esc(uiDef("location.route"))}">${icon("navigation")}<span>${esc(ui("location.route"))}</span></a>`
      );
    }
    if (phoneHref && b.url !== phoneHref) {
      buttons.push(
        `<a class="actionbar__btn" href="${esc(safeHref(phoneHref))}" data-track="phone" data-id="phone_bar" data-label="${esc(uiDef("location.call"))}">${icon("phone")}<span>${esc(ui("location.call"))}</span></a>`
      );
    }
    if (b.url) {
      buttons.push(
        `<a class="actionbar__btn actionbar__btn--primary" href="${esc(safeHref(b.url))}"${targetAttrs(b.url)} data-track="booking" data-id="booking_bar" data-label="${esc(tDef(b.title))}">${icon(/^tel:/i.test(b.url) ? "phone" : "calendar-check")}<span>${esc(t(b.title))}</span></a>`
      );
    }
    bar.innerHTML = buttons.join("");
    bar.setAttribute("aria-label", ui("actionBar.label"));
    bar.hidden = !buttons.length;
    document.body.classList.toggle("with-actionbar", buttons.length > 0);
    applyUtm(bar);
    watchActionBar();
    updateActionBar();
  }

  function updateActionBar() {
    const bar = $("#actionBar");
    if (!bar || bar.hidden) return;
    const consentOpen = !($("#consent")?.hidden ?? true);
    const pcSheetOpen = !($("#pcSheet")?.hidden ?? true);
    const navOpen = document.documentElement.classList.contains("nav-open");
    const show = !actionBarState.ctaVisible && !actionBarState.actionsVisible && !consentOpen && !pcSheetOpen && !navOpen;
    bar.classList.toggle("is-visible", show);
    bar.inert = !show; // прихована панель не ловить фокус клавіатури
    document.body.classList.toggle("actionbar-shown", show);
  }

  // Після кожного рендеру кнопки нові — стежимо за ними заново
  function watchActionBar() {
    actionBarObserver?.disconnect();
    const cta = $(".cta");
    const actions = $(".card__actions");
    actionBarState.ctaVisible = Boolean(cta);
    actionBarState.actionsVisible = false;
    if (!("IntersectionObserver" in window)) {
      actionBarState.ctaVisible = false;
      return;
    }
    actionBarObserver = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.target === cta) actionBarState.ctaVisible = entry.isIntersecting;
        if (entry.target === actions) actionBarState.actionsVisible = entry.isIntersecting;
      });
      updateActionBar();
    });
    if (cta) actionBarObserver.observe(cta);
    if (actions) actionBarObserver.observe(actions);
  }

  /* ================= Банер cookies ================= */

  // draft — ще не збережені перемикачі (щоб зміна мови їх не скидала)
  function renderConsent(showPrefs, draft = {}) {
    const box = $("#consent");
    const isOn = (name) => (typeof draft[name] === "boolean" ? draft[name] : granted(name));
    const row = (name, title, tools) =>
      tools.length
        ? `<label class="switch-row"><span><b>${esc(title)}</b><small>${esc(tools.join(", "))}</small></span><input class="switch" type="checkbox" name="${name}"${isOn(name) ? " checked" : ""}></label>`
        : "";

    // Компактний вигляд: один рядок і дві однаково помітні кнопки — відмовитись так само легко, як погодитись
    box.classList.toggle("consent--compact", !showPrefs);
    if (!showPrefs) {
      box.innerHTML = `
        <p class="consent__short">${icon("cookie")}<span>${esc(ui("consent.short"))} <button class="linklike" type="button" data-consent="prefs">${esc(ui("consent.customize"))}</button></span></p>
        <div class="consent__actions consent__actions--equal">
          <button class="btn btn--ghost" type="button" data-consent="necessary">${esc(ui("consent.reject"))}</button>
          <button class="btn btn--ghost" type="button" data-consent="all">${esc(ui("consent.accept"))}</button>
        </div>`;
      box.hidden = false;
      updateActionBar();
      return;
    }

    box.innerHTML = `
      <div class="consent__head">${icon("cookie")}<b>${esc(ui("consent.title"))}</b></div>
      <p class="consent__text">${esc(ui("consent.text"))}</p>
      <div class="consent__prefs"${showPrefs ? "" : " hidden"}>
        <label class="switch-row"><span><b>${esc(ui("consent.necessary"))}</b><small>${esc(ui("consent.necessaryHint"))}</small></span><input class="switch" type="checkbox" checked disabled></label>
        ${row("analytics", ui("consent.analytics"), ANALYTICS_TOOLS)}
        ${row("marketing", ui("consent.marketing"), MARKETING_TOOLS)}
      </div>
      <div class="consent__actions">
        <button class="btn btn--primary" type="button" data-consent="all">${esc(ui("consent.acceptAll"))}</button>
        <button class="btn btn--ghost" type="button" data-consent="necessary">${esc(ui("consent.necessaryOnly"))}</button>
        <button class="btn btn--text" type="button" data-consent="save">${esc(ui("consent.save"))}</button>
      </div>`;
    box.hidden = false;
    updateActionBar();
  }

  function refreshConsent() {
    const box = $("#consent");
    if (!box || box.hidden || !box.firstElementChild) return;
    const prefs = $(".consent__prefs", box);
    const draft = {};
    $$("input[name]", box).forEach((input) => (draft[input.name] = input.checked));
    renderConsent(Boolean(prefs && !prefs.hidden), draft);
  }

  function initConsent() {
    if (!needsConsentUi) return;
    const box = $("#consent");

    box.addEventListener("click", (e) => {
      const action = e.target.closest("[data-consent]")?.dataset.consent;
      if (action === "all") saveConsent({ analytics: true, marketing: true });
      else if (action === "necessary") saveConsent({ analytics: false, marketing: false });
      else if (action === "prefs") renderConsent(true);
      else if (action === "save") {
        saveConsent({
          analytics: Boolean($('[name="analytics"]', box)?.checked),
          marketing: Boolean($('[name="marketing"]', box)?.checked),
        });
      }
    });

    if (!consent) renderConsent(false);
  }

  function onFooterClick(event) {
    if (event.target.closest("#cookieSettings")) renderConsent(true);
  }

  /* ================= PWA ================= */

  // Service Worker: сторінка відкривається без інтернету і швидше при повторних візитах.
  // Працює лише через https (або localhost); з file:// просто пропускаємо.
  function registerServiceWorker() {
    if (!("serviceWorker" in navigator) || !window.isSecureContext) return;
    const register = () =>
      navigator.serviceWorker.register("sw.js").catch((error) => {
        if (T.debug) warnOnce("Service Worker не зареєструвався: " + error);
      });
    if (document.readyState === "complete") register();
    else window.addEventListener("load", register, { once: true });
  }

  /* ================= Структуровані дані для Google ================= */

  let jsonLd = null;

  function injectJsonLd() {
    const abs = (path) => {
      try {
        return new URL(path, pageUrl).href;
      } catch {
        return path;
      }
    };
    const postal = contacts.postal || {};
    const geo = contacts.geo || {};
    const clubId = pageUrl + "#club";
    const siteId = pageUrl + "#website";
    // BCP 47 коди всіх мов сайту (pl-PL, en-GB, uk-UA, ru-RU)
    const languages = LANGS.map((l) => l.locale || l.code);

    // Діапазон цін: вручну з site.priceRange або з цін зон, якщо вони вже вписані
    const prices = (C.zones || []).filter(hasPrice).flatMap(zonePrices);
    const currency = tDef(site.currency) || site.currencyCode || "";
    const priceRange =
      tDef(site.priceRange) ||
      (prices.length
        ? `${Math.min(...prices) === Math.max(...prices) ? Math.min(...prices) : `${Math.min(...prices)}–${Math.max(...prices)}`} ${currency}`.trim()
        : undefined);

    // Онлайн-бронювання — як дія «Забронювати» для Google; дзвінок сюди не підходить
    const booking = C.booking || {};
    const reserve = isWeb(booking.url)
      ? {
          "@type": "ReserveAction",
          name: tDef(booking.title) || undefined,
          target: { "@type": "EntryPoint", urlTemplate: booking.url, inLanguage: languages, actionPlatform: ["https://schema.org/DesktopWebPlatform", "https://schema.org/MobileWebPlatform"] },
        }
      : undefined;

    const club = {
      "@type": "EntertainmentBusiness",
      "@id": clubId,
      name: site.fullName || site.name,
      alternateName: site.fullName && site.name !== site.fullName ? site.name : undefined,
      description: t(site.description) || undefined,
      url: pageUrl,
      logo: abs(site.logo || "assets/logo.svg"),
      image: [abs("assets/og-image.jpg"), abs(site.logo || "assets/logo.svg")],
      telephone: contacts.phone || undefined,
      priceRange,
      currenciesAccepted: site.currencyCode || undefined,
      potentialAction: reserve,
      address: contacts.address
        ? {
            "@type": "PostalAddress",
            streetAddress: postal.street || contacts.address,
            postalCode: postal.postalCode || undefined,
            addressLocality: postal.city || undefined,
            addressCountry: postal.country || undefined,
          }
        : undefined,
      geo: typeof geo.lat === "number" && typeof geo.lng === "number" ? { "@type": "GeoCoordinates", latitude: geo.lat, longitude: geo.lng } : undefined,
      hasMap: contacts.mapsUrl || undefined,
      sameAs: (C.socials || []).map((s) => s.url).filter(Boolean),
      openingHoursSpecification: schedule
        .map((d, i) =>
          d
            ? {
                "@type": "OpeningHoursSpecification",
                dayOfWeek: "https://schema.org/" + DAYS_EN[i],
                opens: fmt(d.open),
                closes: d.close === 1440 ? "23:59" : fmt(d.close),
              }
            : null
        )
        .filter(Boolean),
    };

    const data = {
      "@context": "https://schema.org",
      "@graph": [
        club,
        // Сайт доступний чотирма мовами
        { "@type": "WebSite", "@id": siteId, url: pageUrl, name: site.fullName || site.name, inLanguage: languages, publisher: { "@id": clubId } },
        // Поточна сторінка — мовою, яку бачить відвідувач
        { "@type": "WebPage", "@id": pageUrl + "#page", url: pageUrl, name: document.title, inLanguage: langInfo().locale || lang, isPartOf: { "@id": siteId }, about: { "@id": clubId } },
      ],
    };
    // Часті питання — ті самі, що видно на сторінці
    const faq = faqItems();
    if (faq.length) {
      data["@graph"].push({
        "@type": "FAQPage",
        "@id": pageUrl + "#faq",
        inLanguage: langInfo().locale || lang,
        mainEntity: faq.map((item) => ({ "@type": "Question", name: item.q, acceptedAnswer: { "@type": "Answer", text: item.a } })),
      });
    }
    if (!jsonLd) {
      jsonLd = document.createElement("script");
      jsonLd.type = "application/ld+json";
      document.head.appendChild(jsonLd);
    }
    jsonLd.textContent = JSON.stringify(data);
  }

  /* ================= Адаптивна шапка та бургер-меню ================= */

  function navItems() {
    const items = [];
    if (AV.showGrid !== false && pcData && pcsOnline().length) items.push({ href: "#pcs", label: ui("nav.pcs") });
    if ((C.gallery || []).length) items.push({ href: "#gallery", label: ui("nav.gallery") });
    if ((C.zones || []).some(hasPrice) || (C.packages || []).some((p) => p && filled(p.price))) items.push({ href: "#zones", label: ui("nav.zones") });
    const r = C.reviews || {};
    if ((r.quotes || []).some((q) => t(q.text)) || r.writeUrl) items.push({ href: "#reviews", label: ui("nav.reviews") });
    if (hasSchedule || contacts.address) items.push({ href: "#location", label: ui("nav.location") });
    if (faqItems().length) items.push({ href: "#faq", label: ui("nav.faq") });
    return items;
  }

  function renderHeader() {
    const brand = $("#brandLink");
    if (brand) {
      const logoImg = $(".brand__logo", brand);
      if (logoImg) {
        logoImg.src = site.logo || "assets/logo.svg";
        logoImg.alt = ui("hero.logoAlt");
      }
      const brandName = $(".brand__name", brand);
      if (brandName) brandName.textContent = site.name || "VADE";
    }

    const items = navItems();
    const nav = $("#siteNav");
    if (nav) {
      nav.setAttribute("aria-label", ui("nav.label"));
      nav.innerHTML = items.map((item) => `<a class="site-nav__link" href="${esc(safeHref(item.href))}">${esc(item.label)}</a>`).join("");
    }

    const headerBook = $("#headerBook");
    const b = C.booking || {};
    if (headerBook) {
      if (b.url) {
        headerBook.hidden = false;
        headerBook.href = safeHref(b.url);
        if (isWeb(b.url)) {
          headerBook.target = "_blank";
          headerBook.rel = "noopener";
        } else {
          headerBook.removeAttribute("target");
          headerBook.removeAttribute("rel");
        }
        headerBook.dataset.track = "booking";
        headerBook.dataset.id = "booking_header";
        headerBook.dataset.label = tDef(b.title);
        const ico = icon(/^tel:/i.test(b.url) ? "phone" : "calendar-check");
        headerBook.innerHTML = `${ico}<span class="header-cta__full">${esc(t(b.title))}</span><span class="header-cta__short">${esc(ui("nav.bookShort"))}</span>`;
        applyUtm(headerBook.parentElement);
      } else {
        headerBook.hidden = true;
      }
    }

    const toggle = $("#navToggle");
    if (toggle) toggle.setAttribute("aria-label", ui("nav.menu"));

    const drawer = $("#navDrawer");
    if (drawer) {
      const langButtons =
        LANGS.length > 1
          ? `<div class="nav-drawer__lang" role="group" aria-label="${esc(ui("language"))}">${LANGS.map((l) => {
              const label = l.label || l.code.toUpperCase();
              const name = l.name || label;
              return `<button class="lang-switch__btn" type="button" data-lang="${esc(l.code)}" lang="${esc(l.code)}" aria-pressed="${l.code === lang}" title="${esc(name)}">${esc(label)}</button>`;
            }).join("")}</div>`
          : "";
      drawer.innerHTML = `
        <div class="nav-drawer__head">
          <span class="nav-drawer__brand">
            <img src="${esc(site.logo || "assets/logo.svg")}" alt="" width="28" height="28" decoding="async">
            <b>${esc(site.name || "VADE")}</b>
          </span>
          <button class="icon-btn" type="button" data-nav-close aria-label="${esc(ui("share.close"))}">${icon("close")}</button>
        </div>
        <nav class="nav-drawer__links" aria-label="${esc(ui("nav.label"))}">
          ${items.map((item) => `<a class="nav-drawer__link" href="${esc(safeHref(item.href))}" data-nav-close>${esc(item.label)}${icon("chevron-right")}</a>`).join("")}
        </nav>
        ${langButtons}
        <div class="nav-drawer__actions">
          ${
            b.url
              ? `<a class="btn btn--primary" href="${esc(safeHref(b.url))}"${targetAttrs(b.url)} data-nav-close data-track="booking" data-id="booking_drawer" data-label="${esc(tDef(b.title))}">${icon(/^tel:/i.test(b.url) ? "phone" : "calendar-check")}${esc(t(b.title))}</a>`
              : ""
          }
          <button class="btn btn--ghost" type="button" data-drawer-share>${icon("share-2")}${esc(ui("share.title"))}</button>
        </div>`;
      applyUtm(drawer);
    }
  }

  function setNavOpen(open) {
    const drawer = $("#navDrawer");
    const backdrop = $("#navBackdrop");
    const toggle = $("#navToggle");
    if (!drawer || !backdrop || !toggle) return;
    document.documentElement.classList.toggle("nav-open", open);
    document.body.classList.toggle("nav-open", open);
    toggle.setAttribute("aria-expanded", String(open));
    drawer.setAttribute("aria-hidden", String(!open));
    if (open) {
      drawer.hidden = false;
      backdrop.hidden = false;
      requestAnimationFrame(() => {
        drawer.classList.add("is-open");
        backdrop.classList.add("is-open");
      });
    } else {
      drawer.classList.remove("is-open");
      backdrop.classList.remove("is-open");
      setTimeout(() => {
        if (!drawer.classList.contains("is-open")) {
          drawer.hidden = true;
          backdrop.hidden = true;
        }
      }, 240);
    }
    updateActionBar();
  }

  function initNav() {
    const toggle = $("#navToggle");
    const drawer = $("#navDrawer");
    const backdrop = $("#navBackdrop");
    if (!toggle || !drawer || !backdrop) return;
    toggle.addEventListener("click", () => setNavOpen(!document.documentElement.classList.contains("nav-open")));
    backdrop.addEventListener("click", () => setNavOpen(false));
    drawer.addEventListener("click", (e) => {
      const langBtn = e.target.closest("[data-lang]");
      if (langBtn) {
        setLanguage(langBtn.dataset.lang);
        return;
      }
      if (e.target.closest("[data-drawer-share]")) {
        setNavOpen(false);
        $("#shareBtn")?.click();
        return;
      }
      if (e.target.closest("[data-nav-close]")) setNavOpen(false);
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        if (document.documentElement.classList.contains("nav-open")) setNavOpen(false);
        else if (mobileSheetPcNum != null) closePcSheet();
      }
    });
    window.addEventListener(
      "resize",
      () => {
        if (window.innerWidth >= 1024 && document.documentElement.classList.contains("nav-open")) setNavOpen(false);
        if (!isMobileViewport() && mobileSheetPcNum != null) {
          mobileSheetPcNum = null;
          renderPcSheet();
          syncSelectedPcUi();
        }
      },
      { passive: true }
    );
  }

  /* ================= Перемикач мов ================= */

  // Кнопки створюються один раз і не перемальовуються, тож фокус клавіатури лишається на місці
  function initLangSwitch() {
    const box = $("#langSwitch");
    if (!box || LANGS.length < 2) return;
    box.innerHTML = LANGS.map((l) => {
      const label = l.label || l.code.toUpperCase();
      const name = l.name || label;
      return `<button class="lang-switch__btn" type="button" data-lang="${esc(l.code)}" lang="${esc(l.code)}" title="${esc(name)}" aria-label="${esc(`${name} (${label})`)}">${esc(label)}</button>`;
    }).join("");
    box.hidden = false;
    box.addEventListener("click", (e) => {
      const button = e.target.closest("[data-lang]");
      if (button) setLanguage(button.dataset.lang);
    });
  }

  function syncLangSwitch() {
    const box = $("#langSwitch");
    if (!box) return;
    box.setAttribute("aria-label", ui("language"));
    $$("[data-lang]", box).forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.lang === lang)));
  }

  // Якщо мову задано в посиланні (?lang=…), міняємо її і там — інакше після перезавантаження повернеться стара
  function syncUrlLang() {
    try {
      const url = new URL(location.href);
      if (!url.searchParams.has("lang")) return;
      url.searchParams.set("lang", lang);
      history.replaceState(history.state, "", url);
    } catch {
      /* file:// або старий браузер — не страшно */
    }
  }

  function applyLanguage() {
    document.documentElement.lang = lang;
    const title = t(site.title) || [site.name, t(site.tagline)].filter(Boolean).join(" — ");
    if (title) document.title = title;
    const description = t(site.description);
    if (description) $('meta[name="description"]')?.setAttribute("content", description);
    $("#shareBtn")?.setAttribute("aria-label", ui("share.open"));
    $("#consent")?.setAttribute("aria-label", ui("consent.settings"));
    syncLangSwitch();

    render();
    renderStatus();
    initCarousel();
    renderShare();
    refreshConsent();
    renderActionBar();
    injectJsonLd();
  }

  function setLanguage(code) {
    const next = normLang(code);
    if (!next || next === lang) return;
    lang = next;
    store.set(LANG_KEY, lang);
    syncUrlLang();
    document.documentElement.classList.add("no-anim"); // без повторної анімації появи блоків
    applyLanguage();
    track("language", { id: lang, label: langInfo().name });
  }

  /* ================= Запуск ================= */

  function applyTheme() {
    const theme = C.theme || {};
    const rootStyle = document.documentElement.style;
    if (theme.accent) rootStyle.setProperty("--accent", theme.accent);
    if (theme.accentDeep) rootStyle.setProperty("--accent-deep", theme.accentDeep);
    if (theme.accent2) rootStyle.setProperty("--accent-2", theme.accent2);
  }

  function mergeContentValue(base, patch) {
    if (Array.isArray(patch)) return patch;
    if (isDict(patch)) {
      const out = isDict(base) ? { ...base } : {};
      for (const [key, val] of Object.entries(patch)) {
        if (key === "__proto__" || key === "constructor" || key === "prototype") continue;
        if (val !== undefined) out[key] = mergeContentValue(out[key], val);
      }
      return out;
    }
    return patch;
  }

  function applyContentOverlay(source) {
    if (!isDict(source)) return false;
    let applied = false;
    for (const key of ALLOWED_CONTENT_KEYS) {
      if (!Object.prototype.hasOwnProperty.call(source, key) || source[key] === undefined) continue;
      C[key] = Array.isArray(source[key]) ? source[key] : mergeContentValue(C[key], source[key]);
      applied = true;
    }
    return applied;
  }

  async function fetchJsonWithTimeout(url, timeoutMs, cacheMode) {
    if (typeof fetch !== "function") return null;
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    let timer = 0;
    const timeoutPromise =
      timeoutMs > 0
        ? new Promise((resolve) => {
            timer = setTimeout(() => {
              try {
                controller?.abort();
              } catch {
                /* ignore abort error */
              }
              resolve(null);
            }, timeoutMs);
          })
        : null;
    const fetchPromise = (async () => {
      try {
        const res = await fetch(url, {
          cache: cacheMode,
          headers: { Accept: "application/json" },
          ...(controller ? { signal: controller.signal } : {}),
        });
        if (!res || !res.ok || typeof res.json !== "function") return null;
        const data = await res.json();
        return isDict(data) ? data : null;
      } catch {
        return null;
      } finally {
        if (timer) clearTimeout(timer);
      }
    })();
    return timeoutPromise ? Promise.race([fetchPromise, timeoutPromise]) : fetchPromise;
  }

  let hasRenderedContent = ALLOWED_CONTENT_KEYS.some((key) => C[key] !== undefined);
  let lastLiveActive = false;
  let lastPromoActive = false;
  let boundaryTimer = 0;

  function scheduleContentBoundaryTimer() {
    clearTimeout(boundaryTimer);
    boundaryTimer = 0;
    const now = Date.now();
    const candidates = [
      parseTimeMs(C.promoBar?.startAt),
      parseTimeMs(C.promoBar?.endAt),
      parseTimeMs(C.liveStream?.autoOffAt),
    ].filter((ms) => ms !== null && ms > now && ms - now <= 86_400_000);
    if (!candidates.length) return;
    const nextMs = Math.min(...candidates);
    boundaryTimer = setTimeout(() => {
      renderFullPage(false);
    }, Math.max(50, nextMs - now + 50));
    boundaryTimer?.unref?.();
  }

  function renderFullPage(animate) {
    if (!animate) document.documentElement.classList.add("no-anim");
    applyLanguage();
    lastLiveActive = isLiveActive();
    lastPromoActive = isPromoBarActive();
    scheduleContentBoundaryTimer();
  }

  async function loadSiteContent() {
    const [defContent, remoteContent] = await Promise.all([
      fetchJsonWithTimeout(CONTENT_DEFAULT_URL, 3000, "no-cache"),
      fetchJsonWithTimeout(CONTENT_API_URL, CONTENT_API_TIMEOUT_MS, "no-store"),
    ]);

    let changed = false;
    if (defContent && applyContentOverlay(defContent)) changed = true;
    if (remoteContent) {
      const payload = isDict(remoteContent.content) ? remoteContent.content : remoteContent;
      if (applyContentOverlay(payload)) changed = true;
    }
    if (!changed) return false;

    rebuildSchedule();
    const shouldAnimate = !hasRenderedContent;
    hasRenderedContent = true;
    renderFullPage(shouldAnimate);
    return true;
  }

  rebuildSchedule();
  initAnalytics();
  applyTheme();
  initLangSwitch();
  initNav();
  initShare();
  renderFullPage(true);
  initConsent();
  void loadSiteContent();
  // Сторінка не чекає на Google: спершу показується галерея з config.js, а коли таблиця
  // завантажиться — сторінка перемальовується з фото з таблиці (без повторної анімації)
  fetchGalleryData().then((updated) => {
    if (!updated) return;
    renderFullPage(false);
  });
  initAvailability();
  registerServiceWorker();
  setInterval(() => {
    renderStatus();
    if (lastLiveActive !== isLiveActive() || lastPromoActive !== isPromoBarActive()) {
      renderFullPage(false);
    }
  }, 60 * 1000); // статус «Otwarte / Zamknięte» оновлюється щохвилини

  document.addEventListener("click", onTrackedClick);
  document.addEventListener("auxclick", onTrackedClick);
  document.addEventListener("click", onCopyClick);
  document.addEventListener("click", onDocumentClick);
  $("#pcSheet")?.addEventListener("click", (e) => {
    if (e.target.closest("[data-pc-sheet-close]")) closePcSheet();
  });
  const mainEl = $("#main");
  mainEl.addEventListener("click", onMainClick);
  mainEl.addEventListener("pointerover", onMainPointerOver);
  mainEl.addEventListener("pointerout", onMainPointerOut);
  mainEl.addEventListener("focusin", onMainFocusIn);
  mainEl.addEventListener("focusout", onMainFocusOut);
  mainEl.addEventListener("keydown", onMainKeyDown);
  mainEl.addEventListener(
    "scroll",
    (e) => {
      if (e.target.matches?.("[data-map-viewport]")) {
        hideMapTooltip();
        if (e.target.scrollLeft > 4) {
          mapSwiped = true;
          e.target.closest("[data-club-map]")?.classList.add("is-scrolled");
        }
      }
    },
    true
  );
  mainEl.addEventListener("toggle", onFaqToggle, true); // «toggle» не спливає, тому ловимо на етапі захоплення
  $("#footer").addEventListener("click", onFooterClick);
})();
