import test from "node:test";
import assert from "node:assert/strict";

import {
  onRequestGet,
  onRequestPost,
  resetTvHeartbeatRateLimitForTests,
  MAX_SCREENS,
} from "../functions/api/tv-heartbeat.js";
import { resetAuthRateLimitForTests } from "../functions/_lib/auth.js";

// Мок D1: таблиця tv_screens + опублікований TV-конфіг (tv_config_meta / tv_config_chunks), лічильник записів.
function createMockDb({ throwOnRun = false, screens = [] } = {}) {
  const rows = new Map();
  const state = { writes: 0, configReads: 0, config: null };

  function publish(list) {
    state.config = {
      schemaVersion: 2,
      updatedAt: 1_700_000_000_000,
      lang: "pl",
      defaultSlideDurationSec: 8,
      slides: [],
      qrCards: [],
      screens: list.map((s) => (typeof s === "string" ? { id: s, name: `Name ${s}` } : s)),
    };
  }
  if (screens.length) publish(screens);

  function makeStatement(sql) {
    let args = [];
    const stmt = {
      bind(...params) {
        args = params;
        return stmt;
      },
      async run() {
        if (throwOnRun) throw new Error("D1 write failure");
        if (/^\s*CREATE TABLE/i.test(sql)) return { success: true, meta: { changes: 0 } };
        if (/UPDATE\s+tv_screens/i.test(sql)) {
          const [width, height, lastSeen, id, threshold] = args;
          const row = rows.get(String(id));
          if (row && row.last_seen < Number(threshold)) {
            Object.assign(row, { width: Number(width), height: Number(height), last_seen: Number(lastSeen) });
            state.writes += 1;
            return { success: true, meta: { changes: 1 } };
          }
          return { success: true, meta: { changes: 0 } };
        }
        if (/INSERT\s+INTO\s+tv_screens/i.test(sql)) {
          const id = String(args[0]);
          if (rows.has(id)) return { success: true, meta: { changes: 0 } };
          rows.set(id, { screen_id: id, width: Number(args[1]), height: Number(args[2]), last_seen: Number(args[3]) });
          state.writes += 1;
          return { success: true, meta: { changes: 1 } };
        }
        if (/DELETE\s+FROM\s+tv_screens\s+WHERE\s+screen_id\s+IN/i.test(sql)) {
          const n = Number(args[0]);
          const oldest = [...rows.values()].sort((a, b) => a.last_seen - b.last_seen).slice(0, n);
          for (const r of oldest) rows.delete(r.screen_id);
          if (oldest.length) state.writes += 1;
          return { success: true, meta: { changes: oldest.length } };
        }
        throw new Error(`unexpected run(): ${sql}`);
      },
      async first() {
        if (throwOnRun) throw new Error("D1 read failure");
        if (/SELECT\s+screen_id\s+FROM\s+tv_screens\s+WHERE/i.test(sql)) {
          const row = rows.get(String(args[0]));
          return row ? { screen_id: row.screen_id } : null;
        }
        if (/SELECT\s+COUNT\(\*\)\s+AS\s+cnt\s+FROM\s+tv_screens/i.test(sql)) {
          return { cnt: rows.size };
        }
        return null;
      },
      async all() {
        if (throwOnRun) throw new Error("D1 query failure");
        if (/FROM\s+tv_config_meta/i.test(sql)) {
          state.configReads += 1;
          return { results: state.config ? [{ updated_at: state.config.updatedAt, total_bytes: 1, chunk_count: 1 }] : [] };
        }
        if (/FROM\s+tv_config_chunks/i.test(sql)) {
          return { results: state.config ? [{ data: JSON.stringify(state.config) }] : [] };
        }
        const sorted = [...rows.values()].sort((a, b) => b.last_seen - a.last_seen).slice(0, 100);
        return { results: sorted };
      },
    };
    return stmt;
  }

  return {
    rows,
    state,
    publish,
    prepare(sql) {
      return makeStatement(sql);
    },
    async batch(stmts) {
      return Promise.all(stmts.map((s) => s.all()));
    },
  };
}

// Підміна Date.now на час тесту.
async function withNow(ms, fn) {
  const real = Date.now;
  Date.now = () => ms;
  try {
    return await fn();
  } finally {
    Date.now = real;
  }
}

function makeCtx({ method = "POST", ip = "203.0.113.10", headers = {}, body, env = {} } = {}) {
  const reqHeaders = new Headers({
    "CF-Connecting-IP": ip,
    ...headers,
  });
  const init = { method, headers: reqHeaders };
  if (body !== undefined) {
    init.body = typeof body === "string" ? body : JSON.stringify(body);
  }
  return {
    request: new Request("https://vade.pl/api/tv-heartbeat", init),
    env,
    waitUntil() {},
  };
}

test("POST /api/tv-heartbeat accepts valid unauthenticated screen heartbeats and validates payload strictly", async () => {
  resetTvHeartbeatRateLimitForTests();
  const db = createMockDb({ screens: ["lobby-tv-1"] });

  // Valid unauthenticated heartbeat with extra fields (ignored cleanly)
  const okRes = await onRequestPost(
    makeCtx({
      body: { screen: "lobby-tv-1", width: 1920, height: 1080, extraField: "ignored" },
      env: { DB: db },
    })
  );
  assert.equal(okRes.status, 200);
  const okBody = await okRes.json();
  assert.equal(okBody.ok, true);
  assert.equal(okBody.accepted, true);
  assert.equal(okBody.screen, "lobby-tv-1");
  assert.equal(okBody.width, 1920);
  assert.equal(okBody.height, 1080);

  // Invalid screen IDs rejected with 400
  for (const badId of ["", "a".repeat(33), "screen_1", "../secret", "екран", "lobby 1"]) {
    const res = await onRequestPost(
      makeCtx({
        ip: "203.0.113.11",
        body: { screen: badId, width: 1920, height: 1080 },
        env: { DB: db },
      })
    );
    assert.equal(res.status, 400, `expected 400 for screen=${badId}`);
  }

  // Invalid dimensions rejected with 400
  const badRes = await onRequestPost(
    makeCtx({
      ip: "203.0.113.12",
      body: { screen: "default", width: -10, height: 1080 },
      env: { DB: db },
    })
  );
  assert.equal(badRes.status, 400);

  // Body > 512 bytes rejected with 413
  const bigRes = await onRequestPost(
    makeCtx({
      ip: "203.0.113.13",
      body: JSON.stringify({ screen: "default", width: 1920, height: 1080, pad: "x".repeat(600) }),
      env: { DB: db },
    })
  );
  assert.equal(bigRes.status, 413);
});

test("POST /api/tv-heartbeat enforces per-screen and per-IP rate limits", async () => {
  resetTvHeartbeatRateLimitForTests();
  const db = createMockDb({ screens: ["tv-1", ...Array.from({ length: 11 }, (_, i) => `scr-${i + 1}`)] });

  // First heartbeat for ip+screen succeeds
  const first = await onRequestPost(
    makeCtx({
      ip: "198.51.100.5",
      body: { screen: "tv-1", width: 1920, height: 1080 },
      env: { DB: db },
    })
  );
  assert.equal(first.status, 200);

  // Rapid repeat for same ip+screen returns 429 with Retry-After
  const rapid = await onRequestPost(
    makeCtx({
      ip: "198.51.100.5",
      body: { screen: "tv-1", width: 1920, height: 1080 },
      env: { DB: db },
    })
  );
  assert.equal(rapid.status, 429);
  assert.ok(Number(rapid.headers.get("Retry-After")) >= 1);

  // 10 distinct screens from same IP succeed, 11th exceeds IP_MAX_REQUESTS (10/min)
  const spamIp = "198.51.100.77";
  for (let i = 1; i <= 10; i++) {
    const r = await onRequestPost(
      makeCtx({
        ip: spamIp,
        body: { screen: `scr-${i}`, width: 1280, height: 720 },
        env: { DB: db },
      })
    );
    assert.equal(r.status, 200);
  }
  const overLimit = await onRequestPost(
    makeCtx({
      ip: spamIp,
      body: { screen: "scr-11", width: 1280, height: 720 },
      env: { DB: db },
    })
  );
  assert.equal(overLimit.status, 429);
});

test("GET /api/tv-heartbeat requires admin Bearer token and returns registered screens cleanly", async () => {
  resetTvHeartbeatRateLimitForTests();
  resetAuthRateLimitForTests();
  const db = createMockDb({ screens: ["bar-tv"] });
  const env = {
    DB: db,
    VADE_TOKEN: "TEST-vade-admin-token",
    AGENT_TOKEN: "TEST-agent-only-token",
  };

  // Seed one screen via POST
  await onRequestPost(
    makeCtx({
      ip: "192.0.2.20",
      body: { screen: "bar-tv", width: 3840, height: 2160 },
      env,
    })
  );

  // Unauthenticated and AGENT_TOKEN rejected
  const noAuth = await onRequestGet(makeCtx({ method: "GET", env }));
  assert.equal(noAuth.status, 401);

  const agentAuth = await onRequestGet(
    makeCtx({ method: "GET", headers: { Authorization: "Bearer TEST-agent-only-token" }, env })
  );
  assert.equal(agentAuth.status, 403);

  // Valid admin token succeeds
  const adminRes = await onRequestGet(
    makeCtx({ method: "GET", headers: { Authorization: "Bearer TEST-vade-admin-token" }, env })
  );
  assert.equal(adminRes.status, 200);
  assert.equal(adminRes.headers.get("Cache-Control"), "no-store");
  const payload = await adminRes.json();
  assert.equal(payload.ok, true);
  assert.equal(payload.screens.length, 1);
  assert.deepEqual(
    {
      id: payload.screens[0].id,
      width: payload.screens[0].width,
      height: payload.screens[0].height,
      online: payload.screens[0].online,
    },
    { id: "bar-tv", width: 3840, height: 2160, online: true }
  );

  // Missing DB or D1 error returns neutral 503 no-store
  const noDb = await onRequestGet(
    makeCtx({ method: "GET", headers: { Authorization: "Bearer TEST-vade-admin-token" }, env: { VADE_TOKEN: "TEST-vade-admin-token" } })
  );
  assert.equal(noDb.status, 503);
  assert.equal(noDb.headers.get("Cache-Control"), "no-store");

  const failingDb = createMockDb({ throwOnRun: true });
  const errPost = await onRequestPost(
    makeCtx({
      ip: "192.0.2.99",
      body: { screen: "default", width: 1920, height: 1080 },
      env: { DB: failingDb },
    })
  );
  assert.equal(errPost.status, 503);
  assert.equal(errPost.headers.get("Cache-Control"), "no-store");
});

test("POST /api/tv-heartbeat: unknown screen id -> 202 accepted:false with no D1 write", async () => {
  resetTvHeartbeatRateLimitForTests();

  // Конфіг ще не публікувався: будь-який id невідомий.
  const empty = createMockDb();
  const r0 = await onRequestPost(makeCtx({ ip: "192.0.2.30", body: { screen: "lobby", width: 1920, height: 1080 }, env: { DB: empty } }));
  assert.equal(r0.status, 202);
  assert.deepEqual(await r0.json(), { ok: true, accepted: false });
  assert.equal(empty.rows.size, 0);
  assert.equal(empty.state.writes, 0);

  const db = createMockDb({ screens: ["known-tv"] });
  for (let i = 0; i < 5; i++) {
    const res = await onRequestPost(
      makeCtx({ ip: `192.0.2.${40 + i}`, body: { screen: `spam-${i}`, width: 1920, height: 1080 }, env: { DB: db } })
    );
    assert.equal(res.status, 202);
    assert.deepEqual(await res.json(), { ok: true, accepted: false });
  }
  assert.equal(db.rows.size, 0);
  assert.equal(db.state.writes, 0);

  // Набір id кешується в ізоляті (конфіг читається один раз на ≤ 60 с).
  assert.equal(db.state.configReads, 1);
});

test("POST /api/tv-heartbeat: known-id set is cached for at most 60 s", async () => {
  resetTvHeartbeatRateLimitForTests();
  const db = createMockDb({ screens: ["tv-a"] });
  const t0 = 1_800_000_000_000;

  const before = await withNow(t0, () =>
    onRequestPost(makeCtx({ ip: "192.0.2.50", body: { screen: "tv-b", width: 1280, height: 720 }, env: { DB: db } }))
  );
  assert.equal(before.status, 202);

  db.publish(["tv-a", "tv-b"]);
  const cached = await withNow(t0 + 30_000, () =>
    onRequestPost(makeCtx({ ip: "192.0.2.51", body: { screen: "tv-b", width: 1280, height: 720 }, env: { DB: db } }))
  );
  assert.equal(cached.status, 202);

  const refreshed = await withNow(t0 + 61_000, () =>
    onRequestPost(makeCtx({ ip: "192.0.2.52", body: { screen: "tv-b", width: 1280, height: 720 }, env: { DB: db } }))
  );
  assert.equal(refreshed.status, 200);
  assert.equal((await refreshed.json()).accepted, true);
  assert.ok(db.rows.has("tv-b"));
});

test("POST /api/tv-heartbeat: two heartbeats within 50 s -> one D1 write (conditional UPDATE)", async () => {
  resetTvHeartbeatRateLimitForTests();
  const db = createMockDb({ screens: ["hall-tv"] });
  const t0 = 1_800_000_000_000;
  const beat = (ms, ip, width = 1920) =>
    withNow(ms, () => onRequestPost(makeCtx({ ip, body: { screen: "hall-tv", width, height: 1080 }, env: { DB: db } })));

  const first = await beat(t0, "192.0.2.60");
  assert.equal(first.status, 200);
  assert.equal((await first.json()).written, true);
  assert.equal(db.state.writes, 1);

  // Інша IP-адреса (обхід лімітера ізолята) через 30 с — у D1 нічого не пишемо.
  const second = await beat(t0 + 30_000, "192.0.2.61", 1280);
  assert.equal(second.status, 200);
  const secondBody = await second.json();
  assert.equal(secondBody.accepted, true);
  assert.equal(secondBody.written, false);
  assert.equal(db.state.writes, 1);
  assert.equal(db.rows.get("hall-tv").last_seen, t0);
  assert.equal(db.rows.get("hall-tv").width, 1920);

  // Через > 50 с після останнього запису — оновлення.
  const third = await beat(t0 + 51_000, "192.0.2.62", 1280);
  assert.equal(third.status, 200);
  assert.equal((await third.json()).written, true);
  assert.equal(db.state.writes, 2);
  assert.equal(db.rows.get("hall-tv").last_seen, t0 + 51_000);
  assert.equal(db.rows.get("hall-tv").width, 1280);
});

test("POST /api/tv-heartbeat: full registry evicts the least-recently-seen screen instead of 429", async () => {
  resetTvHeartbeatRateLimitForTests();
  const db = createMockDb({ screens: ["new-tv"] });
  const t0 = 1_800_000_000_000;
  for (let i = 0; i < MAX_SCREENS; i++) {
    db.rows.set(`old-${i}`, { screen_id: `old-${i}`, width: 1920, height: 1080, last_seen: t0 - 1_000_000 + i });
  }

  const res = await withNow(t0, () =>
    onRequestPost(makeCtx({ ip: "192.0.2.70", body: { screen: "new-tv", width: 3840, height: 2160 }, env: { DB: db } }))
  );
  assert.equal(res.status, 200);
  assert.equal((await res.json()).written, true);
  assert.equal(db.rows.size, MAX_SCREENS);
  assert.ok(!db.rows.has("old-0"), "oldest screen must be evicted");
  assert.ok(db.rows.has("old-1"));
  assert.ok(db.rows.has("new-tv"));
});
