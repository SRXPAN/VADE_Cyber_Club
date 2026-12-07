import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import vm from "node:vm";

import { onRequestGet, onRequestPost, onRequest, MAX_BODY_BYTES, sanitizeMapLayout } from "../functions/api/map-layout.js";
import { resetAuthRateLimitForTests } from "../functions/_lib/auth.js";

const ROOT = process.cwd();

// Тестові токени (не секрети): префікс TEST- пропускається scripts/secret-scan.mjs
const TOK = {
  vade: "TEST-vade-token",
  admin: "TEST-admin-token",
  agent: "TEST-agent-token",
};

// СПІЛЬНА ФІКСТУРА ПАРИТЕТУ: та сама в тестах санітайзера Vade Launcher — змінюйте синхронно.
const PARITY_MAP = {
  version: 1, cols: 30, rows: 12,
  pcs: [
    { id: 1, x: 1, y: 1 },
    { id: 2, x: 2, y: 1, ip: '192.0.2.10', mac: '02:00:00:00:00:01', name: 'VIP-2' },
    { id: 100000, x: 4, y: 1 },
    { id: 'x', x: 5, y: 1 },
  ],
  walls: [{ id: 'w1', x1: 0, y1: 0, x2: 30, y2: 0 }],
  landmarks: [
    { id: 'door', kind: 'entrance', x: 1.5, y: 0.5, rot: 0 },
    { id: 'rack', kind: 'server', x: 5.5, y: 5.5, rot: 0 },
  ],
  labels: [
    { id: 'l1', text: 'Regular', x: 3, y: 3, zone: 'Regular' },
    { id: 'l2', text: 'Wi-Fi: VADE / 12345678', x: 4, y: 4 },
    { id: 'l3', text: 'Bar\u202E\u200Bx', x: 5, y: 5 },
  ],
  zones: [
    { id: 'z1', name: 'VIP', x: 0, y: 0, w: 4, h: 3, color: '#FF0000' },
    { id: 'z2', name: 'WLAN hasło 1234', x: 6, y: 6, w: 2, h: 2, color: 'red' },
  ],
};

// Рекурсивно перевіряє, що ніде немає ключів ip/mac/name (крім zones[i].name).
function assertNoPrivateKeys(value, path = "$") {
  if (Array.isArray(value)) {
    value.forEach((v, i) => assertNoPrivateKeys(v, `${path}[${i}]`));
    return;
  }
  if (!value || typeof value !== "object") return;
  for (const key of Object.keys(value)) {
    const isZoneName = key === "name" && /^\$\.zones\[\d+\]$/.test(path);
    if (!isZoneName) {
      assert.equal(["ip", "mac", "name"].includes(key), false, `unexpected key ${path}.${key}`);
    }
    assertNoPrivateKeys(value[key], `${path}.${key}`);
  }
}

function assertParity(out) {
  assert.ok(out && typeof out === "object");
  assert.deepEqual(
    out.pcs.map((p) => p.id),
    [1, 2]
  );
  assertNoPrivateKeys(out);
  for (const group of ["walls", "landmarks", "labels", "zones"]) {
    for (const item of out[group]) {
      assert.equal(Object.prototype.hasOwnProperty.call(item, "id"), false, `${group} item must not have id`);
    }
  }
  assert.deepEqual(
    out.landmarks.map((m) => m.kind),
    ["entrance"]
  );
  assert.deepEqual(
    out.labels.map((l) => l.text),
    ["Regular", "Barx"]
  );
  assert.equal(out.zones.length, 2);
  assert.equal(out.zones[0].name, "VIP");
  assert.equal(out.zones[1].name, "");
  for (const z of out.zones) assert.match(z.color, /^#[0-9a-f]{6}$/i);
  assert.doesNotMatch(JSON.stringify(out), /wi-?fi|wlan|has[lł]o|12345678|192\.0\.2|02:00:00/i);
}

function createMockDb() {
  let storedRow = null;

  function makeStatement(sql) {
    let args = [];
    const stmt = {
      bind(...params) {
        args = params;
        return stmt;
      },
      async run() {
        if (/INSERT\s+OR\s+REPLACE\s+INTO\s+map_layout/i.test(sql)) {
          storedRow = { json: args[0], updated_at: args[1] };
        }
        return { success: true };
      },
      async first() {
        if (/SELECT\s+json,\s*updated_at\s+FROM\s+map_layout/i.test(sql)) {
          return storedRow ? { ...storedRow } : null;
        }
        return null;
      },
    };
    return stmt;
  }

  return {
    prepare(sql) {
      return makeStatement(sql);
    },
    _setRaw(json, updatedAt) {
      storedRow = { json, updated_at: updatedAt };
    },
  };
}

function makeContext({ method = "GET", url = "https://vade.pl/api/map-layout", headers = {}, body, env = {} } = {}) {
  const init = { method, headers };
  if (body !== undefined) {
    init.body = typeof body === "string" ? body : JSON.stringify(body);
  }
  const waitUntilPromises = [];
  return {
    request: new Request(url, init),
    env,
    waitUntil(p) {
      waitUntilPromises.push(p);
    },
    async flush() {
      await Promise.all(waitUntilPromises);
    },
  };
}

function loadClubMapInSandbox({ fetchImpl } = {}) {
  const sandbox = {
    console,
    Map,
    Set,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Math,
    JSON,
    RegExp,
    Promise,
    AbortController,
    setTimeout,
    clearTimeout,
    window: null,
    // Мінімальна заглушка DOM: club-map.js лише будує рядок розмітки
    document: { documentElement: { lang: "pl" } },
  };
  if (fetchImpl) sandbox.fetch = fetchImpl;
  sandbox.window = sandbox;
  const code = readFileSync(resolve(ROOT, "vade", "club-map.js"), "utf8");
  vm.runInNewContext(code, sandbox, { filename: "club-map.js" });
  return sandbox.VADE_CLUB_MAP;
}

const tick = () => new Promise((r) => setImmediate(r));
async function flushAsync(n = 5) {
  for (let i = 0; i < n; i += 1) await tick();
}

function deferred() {
  let resolveFn;
  let rejectFn;
  const promise = new Promise((res, rej) => {
    resolveFn = res;
    rejectFn = rej;
  });
  return { promise, resolve: resolveFn, reject: rejectFn };
}

const okResponse = (body) => ({
  ok: true,
  async json() {
    return body;
  },
});

const LAYOUT_A = { version: 1, cols: 10, rows: 6, pcs: [{ id: 1, x: 1, y: 1 }], walls: [], landmarks: [], labels: [], zones: [] };
const LAYOUT_B = { version: 1, cols: 12, rows: 6, pcs: [{ id: 2, x: 2, y: 2 }], walls: [], landmarks: [], labels: [], zones: [] };

// ---------------------------------------------------------------------------
// API

test("GET /api/map-layout returns { ok: true, updatedAt: 0, layout: null } when empty", async () => {
  const db = createMockDb();
  const ctx = makeContext({ method: "GET", env: { DB: db } });
  const res = await onRequestGet(ctx);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Cache-Control"), "public, max-age=60");
  const data = await res.json();
  assert.deepEqual(data, { ok: true, updatedAt: 0, layout: null });
  assert.deepEqual(Object.keys(data), ["ok", "updatedAt", "layout"]);
});

test("GET /api/map-layout returns { ok, updatedAt, layout } for stored and for corrupt stored layouts", async () => {
  const db = createMockDb();
  db._setRaw(JSON.stringify({ version: 1, cols: 12, rows: 8, pcs: [{ id: 3, x: 1, y: 1, ip: "192.0.2.3" }] }), 1700000000123);
  const res = await onRequestGet(makeContext({ method: "GET", env: { DB: db } }));
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.deepEqual(Object.keys(data), ["ok", "updatedAt", "layout"]);
  assert.equal(data.ok, true);
  assert.equal(data.updatedAt, 1700000000123);
  assert.deepEqual(data.layout, {
    version: 1,
    cols: 12,
    rows: 8,
    pcs: [{ id: 3, x: 1, y: 1 }],
    walls: [],
    landmarks: [],
    labels: [],
    zones: [],
  });

  // Пошкоджений або непідтримуваний запис у D1 → та сама форма з layout: null, без кешування
  for (const raw of ["{not-json", JSON.stringify({ version: 7 })]) {
    const badDb = createMockDb();
    badDb._setRaw(raw, 5);
    const badRes = await onRequestGet(makeContext({ method: "GET", env: { DB: badDb } }));
    assert.equal(badRes.status, 200);
    assert.equal(badRes.headers.get("Cache-Control"), "no-store");
    assert.deepEqual(await badRes.json(), { ok: true, updatedAt: 0, layout: null });
  }
});

test("POST /api/map-layout enforces admin auth (rejects missing/wrong/AGENT_TOKEN, accepts VADE_TOKEN/ADMIN_TOKEN)", async () => {
  resetAuthRateLimitForTests();
  const db = createMockDb();
  const env = { DB: db, VADE_TOKEN: TOK.vade, ADMIN_TOKEN: TOK.admin, AGENT_TOKEN: TOK.agent };
  const sample = { version: 1, cols: 12, rows: 8, pcs: [{ id: 1, x: 2, y: 3 }], walls: [], landmarks: [], labels: [], zones: [] };
  const bearer = (t) => ({ Authorization: `Bearer ${t}` });

  const unauth = await onRequestPost(makeContext({ method: "POST", body: sample, env }));
  assert.equal(unauth.status, 401);

  const agentRes = await onRequestPost(makeContext({ method: "POST", headers: bearer(TOK.agent), body: sample, env }));
  assert.equal(agentRes.status, 403);

  const vadeRes = await onRequestPost(makeContext({ method: "POST", headers: bearer(TOK.vade), body: sample, env }));
  assert.equal(vadeRes.status, 200);

  const adminRes = await onRequestPost(makeContext({ method: "POST", headers: bearer(TOK.admin), body: sample, env }));
  assert.equal(adminRes.status, 200);
});

test("POST /api/map-layout rejects >256 KB with 413 and invalid payloads/versions with 400", async () => {
  resetAuthRateLimitForTests();
  const db = createMockDb();
  const env = { DB: db, VADE_TOKEN: TOK.vade };
  const authHeader = { Authorization: `Bearer ${TOK.vade}`, "Content-Type": "application/json" };

  assert.equal(MAX_BODY_BYTES, 256 * 1024);
  const oversized = JSON.stringify({ version: 1, cols: 24, rows: 14, pad: "x".repeat(MAX_BODY_BYTES + 100) });
  const r413 = await onRequestPost(makeContext({ method: "POST", headers: authHeader, body: oversized, env }));
  assert.equal(r413.status, 413);

  for (const bad of ["[]", "123", JSON.stringify({ version: 2, cols: 12, rows: 8, pcs: [] }), "{not-json"]) {
    const r400 = await onRequestPost(makeContext({ method: "POST", headers: authHeader, body: bad, env }));
    assert.equal(r400.status, 400);
  }

  const r405 = onRequest();
  assert.equal(r405.status, 405);
  assert.equal(r405.headers.get("Allow"), "GET, POST");
});

test("POST /api/map-layout clamps limits, strips private fields, roundtrips via GET, and invalidates edge cache", async () => {
  resetAuthRateLimitForTests();
  const db = createMockDb();
  const env = { DB: db, ADMIN_TOKEN: TOK.admin };

  const deletedKeys = [];
  const cachedMap = new Map();
  const prevCaches = globalThis.caches;
  globalThis.caches = {
    default: {
      async match(req) {
        return cachedMap.get(req.url) || undefined;
      },
      async put(req, res) {
        cachedMap.set(req.url, res);
      },
      async delete(req) {
        deletedKeys.push(req.url);
        return cachedMap.delete(req.url);
      },
    },
  };

  try {
    const manyPcs = Array.from({ length: 520 }, (_, i) => ({
      id: i + 1,
      x: i % 64,
      y: Math.floor(i / 64),
      ip: `192.0.2.${(i % 254) + 1}`,
      mac: `02:00:00:00:00:${(i % 256).toString(16).padStart(2, "0")}`,
      note: "secret-note",
    }));

    const payload = {
      version: 1,
      cols: 100,
      rows: 100,
      pcs: manyPcs,
      walls: [
        { x1: 0, y1: 0, x2: 10, y2: 0 },
        { x1: 0, y1: 0, x2: 5, y2: 5 }, // diagonal dropped
      ],
      landmarks: [{ id: "e1", kind: "entrance", x: 1.5, y: 1, rot: 90, extra: "secret" }],
      labels: [{ id: "l1", text: "Stream", x: 4, y: 4, zone: "Stream" }],
      zones: [{ id: "z1", name: "VIP", x: 0, y: 0, w: 4, h: 4, color: "not-a-color" }],
    };

    const postCtx = makeContext({
      method: "POST",
      headers: { Authorization: `Bearer ${TOK.admin}` },
      body: payload,
      env,
    });
    const postRes = await onRequestPost(postCtx);
    await postCtx.flush();

    assert.equal(postRes.status, 200);
    assert.equal(postRes.headers.get("Cache-Control"), "no-store");
    const postJson = await postRes.json();
    assert.equal(postJson.ok, true);
    assert.equal(postJson.cols, 64);
    assert.equal(postJson.rows, 64);
    assert.equal(postJson.pcs, 500);
    assert.deepEqual(deletedKeys, ["https://vade.pl/api/map-layout"]);

    const getCtx = makeContext({ method: "GET", env });
    const getRes = await onRequestGet(getCtx);
    await getCtx.flush();

    assert.equal(getRes.status, 200);
    assert.equal(getRes.headers.get("Cache-Control"), "public, max-age=60");
    const bodyText = await getRes.text();
    for (const secret of ["192.0.2.", "02:00:00:00:00:", "secret-note", "secret", '"e1"', '"l1"', '"z1"']) {
      assert.equal(bodyText.includes(secret), false, `Public map-layout must not leak ${secret}`);
    }
    const data = JSON.parse(bodyText);
    assert.deepEqual(Object.keys(data), ["ok", "updatedAt", "layout"]);
    assert.equal(data.ok, true);
    assert.ok(data.updatedAt > 0);
    const layout = data.layout;
    assert.equal(layout.version, 1);
    assert.equal(layout.cols, 64);
    assert.equal(layout.rows, 64);
    assert.equal(layout.pcs.length, 500);
    assert.equal(layout.walls.length, 1);
    assert.equal(layout.zones[0].color, "#4f8cff");
  } finally {
    globalThis.caches = prevCaches;
  }

  assert.equal(sanitizeMapLayout(null), null);
  assert.equal(sanitizeMapLayout({ version: 99 }), null);

  // Missing DB or runtime D1 failures return neutral 503 with no-store
  const noDbGet = await onRequestGet(makeContext({ method: "GET", env: {} }));
  assert.equal(noDbGet.status, 503);
  assert.equal(noDbGet.headers.get("Cache-Control"), "no-store");
  const errDb = {
    prepare() {
      return {
        bind() {
          return this;
        },
        async run() {
          throw new Error("D1_ERROR: internal");
        },
        async first() {
          throw new Error("D1_ERROR: internal");
        },
      };
    },
  };
  const errPost = await onRequestPost(
    makeContext({
      method: "POST",
      headers: { Authorization: `Bearer ${TOK.admin}` },
      body: { version: 1, cols: 10, rows: 10, pcs: [], walls: [], landmarks: [], labels: [], zones: [] },
      env: { DB: errDb, ADMIN_TOKEN: TOK.admin },
    })
  );
  assert.equal(errPost.status, 503);
  assert.equal((await errPost.text()).includes("D1_ERROR"), false);
});

// ---------------------------------------------------------------------------
// Паритет і приватність публічної схеми

test("PARITY_MAP: site sanitizer output matches the shared launcher parity assertions", () => {
  const input = JSON.parse(JSON.stringify(PARITY_MAP));
  const out = sanitizeMapLayout(input);
  assertParity(out);
  // Санітайзер ідемпотентний (GET повторно санітує збережене)
  assert.deepEqual(sanitizeMapLayout(JSON.parse(JSON.stringify(out))), out);
  // Вхідний об'єкт не мутується
  assert.deepEqual(input, PARITY_MAP);
});

test("PARITY_MAP: POST then GET returns the same sanitized layout", async () => {
  resetAuthRateLimitForTests();
  const db = createMockDb();
  const env = { DB: db, ADMIN_TOKEN: TOK.admin };
  const postRes = await onRequestPost(
    makeContext({ method: "POST", headers: { Authorization: `Bearer ${TOK.admin}` }, body: PARITY_MAP, env })
  );
  assert.equal(postRes.status, 200);
  const postJson = await postRes.json();
  assert.equal(postJson.pcs, 2);

  const getRes = await onRequestGet(makeContext({ method: "GET", env }));
  const data = await getRes.json();
  assert.equal(data.ok, true);
  assert.equal(data.updatedAt, postJson.updatedAt);
  assertParity(data.layout);
  assert.deepEqual(data.layout, sanitizeMapLayout(PARITY_MAP));
});

test("sanitizeMapLayout privacy: drops server landmarks, ids, Wi-Fi/password texts, invisible chars", () => {
  const out = sanitizeMapLayout({
    version: 1,
    cols: 20,
    rows: 10,
    pcs: [
      { id: 0, x: 0, y: 0 },
      { id: 99999, x: 1, y: 0, hostname: "PC-SECRET" },
      { id: 5.5, x: 2, y: 0 },
      { id: 7, x: 3, y: 0, rot: 90, user: "john" },
    ],
    landmarks: [
      { id: "srv", kind: "server", x: 2, y: 2 },
      { id: "bar1", kind: "bar", x: 3, y: 3, rot: 90 },
    ],
    labels: [
      { id: "a", text: "Lounge", x: 1, y: 1 },
      { id: "b", text: "VIP", x: 1, y: 1, zone: "Wi-Fi zone" },
      { id: "c", text: "W I F I : S:club;T:WPA;P:x;;", x: 1, y: 1 },
      { id: "d", text: "Пароль 1111", x: 1, y: 1 },
      { id: "e", text: "Pass\u200Bword", x: 1, y: 1 },
      { id: "f", text: "x".repeat(60), x: 1, y: 1 },
      { id: "g", text: "\u202ESalt\u0007\uFEFF ", x: 1, y: 1, zone: "\u2066Main\u2069" },
    ],
    zones: [
      { id: "z", name: "", x: 0, y: 0, w: 2, h: 2, color: "#ABCDEF" },
      { id: "z2", name: "hasło: 1234", x: 2, y: 2, w: 2, h: 2, color: "#00ff00" },
      { id: "z3", name: "Stream\u200F", x: 4, y: 4, w: 2, h: 2, color: "#0000ff\" onload=\"x" },
    ],
  });

  assert.deepEqual(out.pcs, [
    { id: 99999, x: 1, y: 0 },
    { id: 7, x: 3, y: 0 },
  ]);
  assert.deepEqual(out.landmarks, [{ kind: "bar", x: 3, y: 3, rot: 90 }]);
  assert.deepEqual(
    out.labels.map((l) => l.text),
    ["Lounge", "x".repeat(40), "Salt"]
  );
  assert.equal(out.labels[2].zone, "Main");
  for (const l of out.labels) assert.equal("id" in l, false);
  assert.deepEqual(
    out.zones.map((z) => [z.name, z.color]),
    [
      ["", "#abcdef"],
      ["", "#00ff00"],
      ["Stream", "#4f8cff"],
    ]
  );
  for (const z of out.zones) assert.equal("id" in z, false);
  const text = JSON.stringify(out);
  assert.doesNotMatch(text, /hostname|PC-SECRET|john|server|Зона|wi-?fi|has[lł]o|пароль|password/i);
  assert.doesNotMatch(text, /[\u0000-\u001f\u007f\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/);
});

// ---------------------------------------------------------------------------
// Клієнт vade/club-map.js

test("vade/club-map.js falls back to static SLOTS when no/invalid remote layout and renders dynamic MapLayout v1 without inline style=", async () => {
  const M = loadClubMapInSandbox();
  assert.equal(M.getLayout(), null);

  // Invalid layout is ignored and fallback SLOTS remain active
  assert.equal(M.setLayout({ version: 2, cols: 10, rows: 10, pcs: [] }), false);
  assert.equal(M.setLayout({ version: 1, cols: 10, rows: 10, pcs: [{ id: 100000, x: 1, y: 1 }] }), false);
  const byNum = M.indexPcs([
    { id: "vade:1", pos: 1, state: "free", zone: "Standard" },
    { id: "vade:18", pos: 18, state: "busy", zone: "Streamer" },
  ]);
  const fallbackSvg = M.renderSvg(byNum, { interactive: true });
  assert.ok(fallbackSvg.includes('viewBox="22 0 904 636"'));
  assert.ok(fallbackSvg.includes('data-pc-num="1"'));
  assert.ok(fallbackSvg.includes('data-pc-num="29"') || fallbackSvg.includes(">29</text>"));
  assert.equal(/\bstyle\s*=/i.test(fallbackSvg), false);

  // Dynamic layout via loadRemoteLayout() + onLayoutChange()
  let changes = 0;
  const off = M.onLayoutChange(() => {
    changes += 1;
  });

  const M2 = loadClubMapInSandbox({
    fetchImpl: async () =>
      okResponse({
        ok: true,
        updatedAt: 1700000000,
        layout: {
          version: 1,
          cols: 10,
          rows: 6,
          pcs: [
            { id: 1, x: 2, y: 2 },
            { id: 42, x: 7, y: 4 },
          ],
          walls: [{ x1: 0, y1: 0, x2: 10, y2: 0 }],
          landmarks: [
            { kind: "entrance", x: 1, y: 1, rot: 90 },
            { kind: "bar", x: 5, y: 2, rot: 0 },
            { kind: "exit", x: 6, y: 2, rot: 0 },
            { kind: "sofa", x: 7, y: 2, rot: 0 },
            { kind: "console", x: 8, y: 2, rot: 0 },
            { kind: "server", x: 9, y: 2, rot: 0 },
          ],
          labels: [{ text: "VIP", x: 5, y: 1, zone: "VIP" }],
          zones: [
            { name: "VIP", x: 1, y: 1, w: 3, h: 3, color: "#eab308" },
            { name: "", x: 5, y: 3, w: 2, h: 2, color: "#22c55e" },
          ],
        },
      }),
  });

  let remoteChanges = 0;
  M2.onLayoutChange(() => {
    remoteChanges += 1;
  });
  await M2.layoutReady;

  assert.ok(M2.getLayout());
  assert.equal(M2.getLayout().cols, 10);
  // Also check explicit setLayout on M
  assert.equal(M.setLayout(M2.getLayout()), true);
  assert.equal(changes, 1);
  off();

  const labels = { bar: "Бар", exit: "Вихід", lounge: "Зона відпочинку", console: "Консоль", entrance: "Вхід" };
  const dynSvg = M2.renderSvg(M2.indexPcs([{ id: "vade:42", pos: 42, state: "free", zone: "VIP" }]), {
    interactive: true,
    selectedNum: 42,
    labels,
  });
  assert.ok(dynSvg.includes('viewBox="-16 -16 632 392"'));
  assert.ok(dynSvg.includes('data-pc-num="42"'));
  assert.ok(dynSvg.includes("is-selected"));
  assert.ok(dynSvg.includes('fill="#eab308"'));
  assert.ok(dynSvg.includes(">VIP</text>"));
  assert.ok(dynSvg.includes('class="map-wall"'));
  assert.ok(dynSvg.includes("map-landmark--bar"));
  for (const caption of Object.values(labels)) assert.ok(dynSvg.includes(`>${caption}</text>`), caption);
  // Без жорстко закодованих англійських підписів, без 'server' і без підпису порожньої зони
  assert.doesNotMatch(dynSvg, /EXIT|BAR|LOUNGE|PS5|SRV|map-landmark--server/);
  assert.equal((dynSvg.match(/map-zbox__dyn-label/g) || []).length, 1);
  assert.equal(/\bstyle\s*=/i.test(dynSvg), false, "Dynamic SVG must not contain inline style= attributes");

  // Без labels — лише іконки, жодних англійських заглушок
  const bareSvg = M2.renderSvg(new Map(), { interactive: false });
  assert.doesNotMatch(bareSvg, /EXIT|BAR|LOUNGE|PS5|SRV/);

  assert.equal(remoteChanges, 1); // async initial fetch notifies listener attached right after script load
  assert.equal(M2.setLayout(null), true);
  assert.equal(remoteChanges, 2);
});

test("vade/club-map.js accepts { layout: null } and legacy flat GET shape; ignores invalid responses", async () => {
  const responses = [];
  const M = loadClubMapInSandbox({ fetchImpl: async () => responses.shift() });
  await M.layoutReady;
  assert.equal(M.getLayout(), null);

  responses.push(okResponse({ ok: true, updatedAt: 1, layout: LAYOUT_A }));
  assert.equal(await M.loadRemoteLayout(true), true);
  assert.equal(M.getLayout().cols, 10);

  // Некоректні відповіді не скидають наявну схему
  for (const bad of [{ ok: true, updatedAt: 2, layout: { version: 9 } }, { ok: true }, "nope"]) {
    responses.push(okResponse(bad));
    assert.equal(await M.loadRemoteLayout(true), false);
    assert.equal(M.getLayout().cols, 10);
  }
  responses.push({ ok: false, status: 503, async json() { return {}; } });
  assert.equal(await M.loadRemoteLayout(true), false);
  assert.equal(M.getLayout().cols, 10);

  // Стара плоска форма з edge-кешу
  responses.push(okResponse({ ...LAYOUT_B, updatedAt: 3 }));
  assert.equal(await M.loadRemoteLayout(true), true);
  assert.equal(M.getLayout().cols, 12);

  responses.push(okResponse({ ok: true, updatedAt: 0, layout: null }));
  assert.equal(await M.loadRemoteLayout(true), true);
  assert.equal(M.getLayout(), null);
});

test("vade/club-map.js request sequencing: older success is dropped only if a newer request succeeded", async () => {
  async function scenario(order) {
    const pending = [];
    const M = loadClubMapInSandbox({
      fetchImpl: () => {
        const d = deferred();
        pending.push(d);
        return d.promise;
      },
    });
    // #0 — початкове завантаження під час старту скрипту, #1 — примусове опитування (як у tv.js)
    void M.loadRemoteLayout(true);
    assert.equal(pending.length, 2);
    let ready = false;
    void M.layoutReady.then(() => {
      ready = true;
    });
    for (const step of order) {
      step(pending);
      await flushAsync();
    }
    return { M, ready };
  }

  // Новіший запит упав (таймаут), старіший успішний → схема старішого лишається
  {
    const { M, ready } = await scenario([
      (p) => p[1].reject(new Error("AbortError")),
      (p) => p[0].resolve(okResponse({ ok: true, updatedAt: 1, layout: LAYOUT_A })),
    ]);
    assert.equal(M.getLayout()?.cols, 10);
    assert.equal(ready, true);
  }
  // Новіший успішний прийшов першим → запізніла відповідь старішого відкидається
  {
    const { M } = await scenario([
      (p) => p[1].resolve(okResponse({ ok: true, updatedAt: 2, layout: LAYOUT_B })),
      (p) => p[0].resolve(okResponse({ ok: true, updatedAt: 1, layout: LAYOUT_A })),
    ]);
    assert.equal(M.getLayout()?.cols, 12);
  }
  // Звичайний порядок → застосовується новіший
  {
    const { M } = await scenario([
      (p) => p[0].resolve(okResponse({ ok: true, updatedAt: 1, layout: LAYOUT_A })),
      (p) => p[1].resolve(okResponse({ ok: true, updatedAt: 2, layout: LAYOUT_B })),
    ]);
    assert.equal(M.getLayout()?.cols, 12);
  }
  // Новіший повернув некоректні дані (не успіх) → старіший успішний застосовується
  {
    const { M } = await scenario([
      (p) => p[1].resolve(okResponse({ ok: true, layout: { version: 3 } })),
      (p) => p[0].resolve(okResponse({ ok: true, updatedAt: 1, layout: LAYOUT_A })),
    ]);
    assert.equal(M.getLayout()?.cols, 10);
  }
});

test("vade/club-map.js layoutReady settles on failure; whenLayoutReady is capped; app.js and tv.js gate the first map render", async () => {
  const failing = loadClubMapInSandbox({
    fetchImpl: async () => {
      throw new Error("offline");
    },
  });
  await failing.layoutReady;
  assert.equal(failing.getLayout(), null);

  const noFetch = loadClubMapInSandbox();
  await noFetch.layoutReady;

  const slow = deferred();
  const hanging = loadClubMapInSandbox({ fetchImpl: () => slow.promise });
  const started = Date.now();
  assert.equal(await hanging.whenLayoutReady(30), null);
  assert.ok(Date.now() - started < 1000);
  // Пізня відповідь усе одно застосовується (і знімає 8-секундний таймер запиту)
  slow.resolve(okResponse({ ok: true, updatedAt: 1, layout: LAYOUT_A }));
  await hanging.layoutReady;
  assert.equal(hanging.getLayout()?.cols, 10);

  const appSrc = readFileSync(resolve(ROOT, "vade", "app.js"), "utf8");
  const tvSrc = readFileSync(resolve(ROOT, "vade", "tv.js"), "utf8");
  assert.match(appSrc, /whenLayoutReady\(1500\)/);
  assert.match(tvSrc, /whenLayoutReady\(1500\)/);
  for (const src of [appSrc, tvSrc]) {
    for (const key of ["exit", "bar", "lounge", "console"]) {
      assert.ok(src.includes(`ui("availability.map.${key}")`), `map label ${key} passed to renderSvg`);
    }
  }
});

test("vade/club-map.js escapes hostile layout texts, colors and captions (no injected tags or handlers)", () => {
  const M = loadClubMapInSandbox();
  const IMG = '"><img src=x onerror=alert(1)>';
  const SCRIPT = "</text><script>x</script>";
  assert.equal(
    M.setLayout({
      version: 1,
      cols: 10,
      rows: 6,
      pcs: [
        { id: 1, x: 1, y: 1 },
        { id: 2, x: 2, y: 1 },
      ],
      walls: [{ x1: 0, y1: 0, x2: 10, y2: 0 }],
      landmarks: [
        { kind: IMG, x: 1, y: 1, rot: SCRIPT },
        { kind: "bar", x: 2, y: 2, rot: IMG },
      ],
      labels: [
        { text: IMG, x: 2, y: 2, zone: SCRIPT },
        { text: SCRIPT, x: 3, y: 3, zone: IMG },
      ],
      zones: [
        { name: IMG, x: 0, y: 0, w: 2, h: 2, color: 'red" onload="x' },
        { name: SCRIPT, x: 3, y: 3, w: 2, h: 2, color: '#00ff00" onload="x' },
      ],
    }),
    true
  );

  const byNum = M.indexPcs([
    { id: "vade:1", pos: 1, state: "free", zone: IMG },
    { id: "vade:2", pos: 2, state: SCRIPT, zone: SCRIPT },
  ]);
  const opts = {
    interactive: true,
    selectedNum: 1,
    svgClass: IMG,
    labels: { bar: IMG, entrance: SCRIPT, mapAria: IMG },
    formatAria: (pc) => `${pc.zone} ${SCRIPT}`,
  };
  for (const svg of [M.renderSvg(byNum, opts), M.renderSvg(byNum, { ...opts, interactive: false })]) {
    assert.doesNotMatch(svg, /<img/i);
    assert.doesNotMatch(svg, /<script/i);
    assert.doesNotMatch(svg, /<\/text><script/i);
    assert.doesNotMatch(svg, /onload=/i);
    // onerror= може лишитись лише як екранований текст (вміст тегу чи значення атрибута в лапках), а не як атрибут
    for (const tag of svg.match(/<[^>]*>/g) || []) {
      const attrNames = tag.replace(/"[^"]*"/g, '""');
      assert.doesNotMatch(attrNames, /\son\w+\s*=/i, `handler attribute in ${tag}`);
      assert.equal((tag.match(/"/g) || []).length % 2, 0, `unbalanced quotes in ${tag}`);
    }
    assert.ok(svg.includes("&lt;img src=x onerror=alert(1)&gt;"));
    assert.equal(/\bstyle\s*=/i.test(svg), false);
  }
});

test("sanitizeMapLayout preserves stairs, playstation, pouf, fridge and club-map renders them", () => {
  const input = {
    version: 1,
    cols: 12,
    rows: 8,
    pcs: [{ id: 1, x: 1, y: 1 }],
    walls: [],
    landmarks: [
      { id: "l1", kind: "stairs", x: 10, y: 5, rot: 0 },
      { id: "l2", kind: "playstation", x: 9, y: 6, rot: 0 },
      { id: "l3", kind: "pouf", x: 8, y: 6, rot: 0 },
      { id: "l4", kind: "fridge", x: 8, y: 4, rot: 0 },
    ],
    labels: [],
    zones: [],
  };
  const clean = sanitizeMapLayout(input);
  assert.ok(clean);
  assert.deepEqual(
    clean.landmarks.map((m) => m.kind),
    ["stairs", "playstation", "pouf", "fridge"],
  );

  const M = loadClubMapInSandbox();
  assert.equal(M.setLayout(clean), true);
  const svg = M.renderSvg(M.indexPcs([{ id: "vade:1", pos: 1, state: "free" }]), {
    interactive: true,
    labels: { stairs: "Сходи", playstation: "PS5" },
  });
  for (const kind of ["stairs", "playstation", "pouf", "fridge"]) {
    assert.ok(svg.includes(`map-landmark--${kind}`), `missing landmark ${kind}`);
  }
  assert.ok(svg.includes("Сходи"));
  assert.ok(svg.includes("PS5"));
});
