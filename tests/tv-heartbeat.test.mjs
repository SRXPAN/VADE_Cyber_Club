import test from "node:test";
import assert from "node:assert/strict";

import {
  onRequestGet,
  onRequestPost,
  resetTvHeartbeatRateLimitForTests,
} from "../functions/api/tv-heartbeat.js";
import { resetAuthRateLimitForTests } from "../functions/_lib/auth.js";

function createMockDb({ throwOnRun = false } = {}) {
  const rows = new Map();

  function makeStatement(sql) {
    let args = [];
    const stmt = {
      bind(...params) {
        args = params;
        return stmt;
      },
      async run() {
        if (throwOnRun) throw new Error("D1 write failure");
        if (/INSERT\s+OR\s+REPLACE\s+INTO\s+tv_screens/i.test(sql)) {
          rows.set(String(args[0]), {
            screen_id: String(args[0]),
            width: Number(args[1]),
            height: Number(args[2]),
            last_seen: Number(args[3]),
          });
        } else if (/DELETE\s+FROM\s+tv_screens/i.test(sql)) {
          const cutoff = Number(args[0]);
          for (const [k, v] of rows.entries()) {
            if (v.last_seen < cutoff) rows.delete(k);
          }
        }
        return { success: true };
      },
      async first() {
        if (throwOnRun) throw new Error("D1 read failure");
        if (/SELECT\s+screen_id\s+FROM\s+tv_screens/i.test(sql)) {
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
        const sorted = [...rows.values()].sort((a, b) => b.last_seen - a.last_seen).slice(0, 100);
        return { results: sorted };
      },
    };
    return stmt;
  }

  return {
    rows,
    prepare(sql) {
      return makeStatement(sql);
    },
  };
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
  const db = createMockDb();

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
  const db = createMockDb();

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
  const db = createMockDb();
  const env = {
    DB: db,
    VADE_TOKEN: "vade-admin-secret",
    AGENT_TOKEN: "agent-only-secret",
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
    makeCtx({ method: "GET", headers: { Authorization: "Bearer agent-only-secret" }, env })
  );
  assert.equal(agentAuth.status, 403);

  // Valid admin token succeeds
  const adminRes = await onRequestGet(
    makeCtx({ method: "GET", headers: { Authorization: "Bearer vade-admin-secret" }, env })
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
    makeCtx({ method: "GET", headers: { Authorization: "Bearer vade-admin-secret" }, env: { VADE_TOKEN: "vade-admin-secret" } })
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
