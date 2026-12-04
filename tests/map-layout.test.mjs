import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import vm from "node:vm";

import { onRequestGet, onRequestPost, onRequest, MAX_BODY_BYTES, sanitizeMapLayout } from "../functions/api/map-layout.js";
import { resetAuthRateLimitForTests } from "../functions/_lib/auth.js";

const ROOT = process.cwd();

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
  };
  if (fetchImpl) sandbox.fetch = fetchImpl;
  sandbox.window = sandbox;
  const code = readFileSync(resolve(ROOT, "vade", "club-map.js"), "utf8");
  vm.runInNewContext(code, sandbox, { filename: "club-map.js" });
  return sandbox.VADE_CLUB_MAP;
}

test("GET /api/map-layout returns { ok: true, layout: null, updatedAt: 0 } when empty", async () => {
  const db = createMockDb();
  const ctx = makeContext({ method: "GET", env: { DB: db } });
  const res = await onRequestGet(ctx);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Cache-Control"), "public, max-age=60");
  assert.deepEqual(await res.json(), { ok: true, layout: null, updatedAt: 0 });
});

test("POST /api/map-layout enforces admin auth (rejects missing/wrong/AGENT_TOKEN, accepts VADE_TOKEN/ADMIN_TOKEN)", async () => {
  resetAuthRateLimitForTests();
  const db = createMockDb();
  const env = { DB: db, VADE_TOKEN: "vade-tok", ADMIN_TOKEN: "admin-tok", AGENT_TOKEN: "agent-tok" };
  const sample = { version: 1, cols: 12, rows: 8, pcs: [{ id: 1, x: 2, y: 3 }], walls: [], landmarks: [], labels: [], zones: [] };

  const unauth = await onRequestPost(makeContext({ method: "POST", body: sample, env }));
  assert.equal(unauth.status, 401);

  const agentRes = await onRequestPost(
    makeContext({ method: "POST", headers: { Authorization: "Bearer agent-tok" }, body: sample, env })
  );
  assert.equal(agentRes.status, 403);

  const vadeRes = await onRequestPost(
    makeContext({ method: "POST", headers: { Authorization: "Bearer vade-tok" }, body: sample, env })
  );
  assert.equal(vadeRes.status, 200);

  const adminRes = await onRequestPost(
    makeContext({ method: "POST", headers: { Authorization: "Bearer admin-tok" }, body: sample, env })
  );
  assert.equal(adminRes.status, 200);
});

test("POST /api/map-layout rejects >256 KB with 413 and invalid payloads/versions with 400", async () => {
  resetAuthRateLimitForTests();
  const db = createMockDb();
  const env = { DB: db, VADE_TOKEN: "vade-tok" };
  const authHeader = { Authorization: "Bearer vade-tok", "Content-Type": "application/json" };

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
  const env = { DB: db, ADMIN_TOKEN: "admin-tok" };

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
      ip: `10.70.4.${i + 1}`,
      mac: "aa:bb:cc:dd:ee:ff",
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
      headers: { Authorization: "Bearer admin-tok" },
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
    for (const secret of ["10.70.4.", "aa:bb:cc:dd:ee:ff", "secret-note", "secret"]) {
      assert.equal(bodyText.includes(secret), false, `Public map-layout must not leak ${secret}`);
    }
    const data = JSON.parse(bodyText);
    assert.equal(data.version, 1);
    assert.equal(data.cols, 64);
    assert.equal(data.rows, 64);
    assert.equal(data.pcs.length, 500);
    assert.equal(data.walls.length, 1);
    assert.equal(data.zones[0].color, "#4f8cff");
    assert.ok(data.updatedAt > 0);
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
      headers: { Authorization: "Bearer admin-tok" },
      body: { version: 1, cols: 10, rows: 10, pcs: [], walls: [], landmarks: [], labels: [], zones: [] },
      env: { DB: errDb, ADMIN_TOKEN: "admin-tok" },
    })
  );
  assert.equal(errPost.status, 503);
  assert.equal((await errPost.text()).includes("D1_ERROR"), false);
});

test("vade/club-map.js falls back to static SLOTS when no/invalid remote layout and renders dynamic MapLayout v1 without inline style=", async () => {
  const M = loadClubMapInSandbox();
  assert.equal(M.getLayout(), null);

  // Invalid layout is ignored and fallback SLOTS remain active
  assert.equal(M.setLayout({ version: 2, cols: 10, rows: 10, pcs: [] }), false);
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
    fetchImpl: async () => ({
      ok: true,
      async json() {
        return {
          version: 1,
          cols: 10,
          rows: 6,
          pcs: [
            { id: 1, x: 2, y: 2 },
            { id: 42, x: 7, y: 4 },
          ],
          walls: [{ x1: 0, y1: 0, x2: 10, y2: 0 }],
          landmarks: [
            { id: "ent", kind: "entrance", x: 1, y: 1, rot: 90 },
            { id: "bar", kind: "bar", x: 5, y: 2, rot: 0 },
          ],
          labels: [{ id: "lbl1", text: "VIP", x: 5, y: 1, zone: "VIP" }],
          zones: [{ id: "z1", name: "VIP", x: 1, y: 1, w: 3, h: 3, color: "#eab308" }],
          updatedAt: 1700000000,
        };
      },
    }),
  });

  let remoteChanges = 0;
  M2.onLayoutChange(() => {
    remoteChanges += 1;
  });
  await new Promise((r) => setTimeout(r, 15));

  assert.ok(M2.getLayout());
  assert.equal(M2.getLayout().cols, 10);
  // Also check explicit setLayout on M
  assert.equal(M.setLayout(M2.getLayout()), true);
  assert.equal(changes, 1);
  off();

  const dynSvg = M2.renderSvg(M2.indexPcs([{ id: "vade:42", pos: 42, state: "free", zone: "VIP" }]), {
    interactive: true,
    selectedNum: 42,
  });
  assert.ok(dynSvg.includes('viewBox="-16 -16 632 392"'));
  assert.ok(dynSvg.includes('data-pc-num="42"'));
  assert.ok(dynSvg.includes("is-selected"));
  assert.ok(dynSvg.includes('fill="#eab308"'));
  assert.ok(dynSvg.includes(">VIP</text>"));
  assert.ok(dynSvg.includes('class="map-wall"'));
  assert.ok(dynSvg.includes("map-landmark--bar"));
  assert.equal(/\bstyle\s*=/i.test(dynSvg), false, "Dynamic SVG must not contain inline style= attributes");
  assert.equal(remoteChanges, 1); // async initial fetch notifies listener attached right after script load
  assert.equal(M2.setLayout(null), true);
  assert.equal(remoteChanges, 2);
});
