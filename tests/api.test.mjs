import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  derivePcToken,
  sameSecret,
  resetAuthRateLimitForTests,
} from "../functions/_lib/auth.js";
import * as reportFn from "../functions/api/report.js";
import * as statusFn from "../functions/api/status.js";
import * as clubStatusFn from "../functions/api/club-status.js";
import * as tvConfigFn from "../functions/api/tv-config.js";

function createMockDb() {
  const pcs = new Map();
  let vadeSource = null;
  let tvMeta = null;
  let tvChunks = [];

  function makeStmt(sql) {
    let params = [];
    const stmt = {
      bind(...args) {
        params = args;
        return stmt;
      },
      async run() {
        const s = sql.trim();
        if (s.startsWith("CREATE TABLE")) {
          return { success: true, meta: { changes: 0 } };
        }
        if (s.startsWith("INSERT INTO pcs")) {
          const id = params[0];
          const prev = pcs.get(id);
          if (s.includes("'Vade Launcher'")) {
            pcs.set(id, {
              id,
              name: params[1],
              zone: params[2],
              pos: params[3],
              state: params[4],
              since: params[5],
              seen: params[6],
              detail: "Vade Launcher",
            });
          } else {
            const now = params[5];
            const windowSec = params[7] ?? 600;
            const keepSince = prev && prev.state === params[4] && prev.seen > now - windowSec;
            pcs.set(id, {
              id,
              name: params[1],
              zone: params[2],
              pos: params[3],
              state: params[4],
              since: keepSince ? prev.since : now,
              seen: now,
              detail: params[6],
            });
          }
          return { success: true, meta: { changes: 1 } };
        }
        if (s.startsWith("DELETE FROM pcs WHERE id = ?1")) {
          const existed = pcs.delete(params[0]);
          return { success: true, meta: { changes: existed ? 1 : 0 } };
        }
        if (s.startsWith("INSERT INTO vade_source")) {
          vadeSource = { k: "vade", seen: params[0], ttl: params[1], updated: params[2] };
          return { success: true, meta: { changes: 1 } };
        }
        if (s.startsWith("DELETE FROM tv_config_chunks")) {
          tvChunks = [];
          return { success: true, meta: { changes: 1 } };
        }
        if (s.startsWith("INSERT INTO tv_config_chunks")) {
          tvChunks.push({ idx: params[0], data: params[1] });
          return { success: true, meta: { changes: 1 } };
        }
        if (s.startsWith("INSERT OR REPLACE INTO tv_config_meta")) {
          tvMeta = { id: 1, updated_at: params[0], total_bytes: params[1], chunk_count: params[2] };
          return { success: true, meta: { changes: 1 } };
        }
        throw new Error(`Unexpected run SQL in mock DB: ${s}`);
      },
      async all() {
        const s = sql.trim();
        if (s.startsWith("SELECT id, name, zone, pos, state, since, seen, detail FROM pcs")) {
          return { results: Array.from(pcs.values()).map((r) => ({ ...r })) };
        }
        if (s.startsWith("SELECT id, name, zone, pos, state, since FROM pcs WHERE substr(id, 1, 5) = ?1")) {
          const prefix = params[0];
          return {
            results: Array.from(pcs.values())
              .filter((r) => r.id.startsWith(prefix))
              .map((r) => ({ ...r })),
          };
        }
        if (s.startsWith("SELECT seen, ttl FROM vade_source")) {
          return { results: vadeSource ? [{ seen: vadeSource.seen, ttl: vadeSource.ttl }] : [] };
        }
        if (s.startsWith("SELECT updated_at, total_bytes, chunk_count FROM tv_config_meta")) {
          return { results: tvMeta ? [{ ...tvMeta }] : [] };
        }
        if (s.startsWith("SELECT data FROM tv_config_chunks")) {
          const ordered = [...tvChunks].sort((a, b) => a.idx - b.idx).map((c) => ({ data: c.data }));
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
    _pcs: pcs,
    setTvRaw(rawJson, updatedAt = 1700000000) {
      tvChunks = [{ idx: 0, data: rawJson }];
      tvMeta = { id: 1, updated_at: updatedAt, total_bytes: rawJson.length, chunk_count: 1 };
    },
    getTvRaw() {
      return [...tvChunks].sort((a, b) => a.idx - b.idx).map((c) => c.data).join("");
    },
    prepare(sql) {
      return makeStmt(sql);
    },
    async batch(stmts) {
      const out = [];
      for (const s of stmts) {
        if (s && typeof s.all === "function") {
          const isSelect = s._isSelect;
          out.push(isSelect ? await s.all() : await s.run());
        }
      }
      return out;
    },
  };
}

// Адаптер для batch() у моку: розрізняємо SELECT vs INSERT/DELETE
function createD1Mock() {
  const base = createMockDb();
  return {
    _pcs: base._pcs,
    setTvRaw: base.setTvRaw,
    getTvRaw: base.getTvRaw,
    prepare(sql) {
      const stmt = base.prepare(sql);
      stmt._isSelect = sql.trim().toUpperCase().startsWith("SELECT");
      return stmt;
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
    DB: createD1Mock(),
    AGENT_MASTER: "master-secret-key-for-tests",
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
    waitUntil(promise) {
      pending.push(Promise.resolve(promise));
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

test.beforeEach(() => {
  resetAuthRateLimitForTests();
});

test("sameSecret compares constant-time without length leaks and rejects empty strings", async () => {
  assert.equal(await sameSecret("abc", "abc"), true);
  assert.equal(await sameSecret("abc", "abcd"), false);
  assert.equal(await sameSecret("abc", "abd"), false);
  assert.equal(await sameSecret("", ""), false);
  assert.equal(await sameSecret("abc", ""), false);
  assert.equal(await sameSecret("", "abc"), false);
  assert.equal(await sameSecret(null, "abc"), false);
});

test("POST /api/report accepts per-PC HMAC token for matching pcId and rejects other pcId", async () => {
  const env = makeEnv({ LEGACY_TOKENS: "false" });
  const pc01Token = await derivePcToken(env.AGENT_MASTER, "pc01");
  assert.match(pc01Token, /^[0-9a-f]{64}$/);

  const okRes = await reportFn.onRequestPost(
    makeCtx(
      req("https://vade.club/api/report", {
        method: "POST",
        token: pc01Token,
        body: { id: "pc01", name: "PC 1", zone: "Standard", pos: 1, state: "busy", detail: "a".repeat(250) },
      }),
      env
    )
  );
  assert.equal(okRes.status, 200);
  assert.equal(okRes.headers.get("Cache-Control"), "no-store");
  const okBody = await okRes.json();
  assert.equal(okBody.ok, true);
  assert.equal(env.DB._pcs.get("pc01").detail.length, 200);

  const otherPcRes = await reportFn.onRequestPost(
    makeCtx(
      req("https://vade.club/api/report", {
        method: "POST",
        token: pc01Token,
        body: { id: "pc02", state: "free" },
      }),
      env
    )
  );
  assert.ok(otherPcRes.status === 401 || otherPcRes.status === 403);
});

test("LEGACY_TOKENS controls fallback fail-closed (requires exact string 'true') on /api/report and /api/status", async () => {
  const envLegacyOn = makeEnv({ LEGACY_TOKENS: "true" });
  const resOn = await reportFn.onRequestPost(
    makeCtx(
      req("https://vade.club/api/report", {
        method: "POST",
        token: envLegacyOn.AGENT_TOKEN,
        body: { id: "pc05", state: "free" },
      }),
      envLegacyOn
    )
  );
  assert.equal(resOn.status, 200);

  const statusOn = await statusFn.onRequestGet(
    makeCtx(req("https://vade.club/api/status", { token: envLegacyOn.AGENT_TOKEN }), envLegacyOn)
  );
  assert.equal(statusOn.status, 200);
  const statusOnData = await statusOn.json();
  assert.ok("seen" in statusOnData.pcs[0]);
  assert.ok("detail" in statusOnData.pcs[0]);

  // Fail-closed: за відсутності LEGACY_TOKENS або будь-якого значення окрім точного рядка "true" старі токени відхиляються
  for (const val of [undefined, "false", false, true, "1", "yes", "TRUE", ""]) {
    resetAuthRateLimitForTests();
    const envClosed = makeEnv(val === undefined ? {} : { LEGACY_TOKENS: val });

    const resOffAgent = await reportFn.onRequestPost(
      makeCtx(
        req("https://vade.club/api/report", {
          method: "POST",
          token: envClosed.AGENT_TOKEN,
          body: { id: "pc05", state: "free" },
        }),
        envClosed
      )
    );
    assert.equal(resOffAgent.status, 401, `Expected 401 on /api/report for AGENT_TOKEN with LEGACY_TOKENS=${String(val)}`);

    const resOffVade = await reportFn.onRequestPost(
      makeCtx(
        req("https://vade.club/api/report", {
          method: "POST",
          token: envClosed.VADE_TOKEN,
          body: { id: "pc05", state: "free" },
        }),
        envClosed
      )
    );
    assert.equal(resOffVade.status, 401, `Expected 401 on /api/report for VADE_TOKEN with LEGACY_TOKENS=${String(val)}`);

    const statusOffAgent = await statusFn.onRequestGet(
      makeCtx(req("https://vade.club/api/status", { token: envClosed.AGENT_TOKEN }), envClosed)
    );
    assert.equal(statusOffAgent.status, 401, `Expected 401 on /api/status for AGENT_TOKEN with LEGACY_TOKENS=${String(val)}`);
  }
});

test("DELETE /api/report is admin-only and rejects AGENT_TOKEN and per-PC tokens", async () => {
  const env = makeEnv();
  const pcToken = await derivePcToken(env.AGENT_MASTER, "pc01");

  await reportFn.onRequestPost(
    makeCtx(
      req("https://vade.club/api/report", {
        method: "POST",
        token: pcToken,
        body: { id: "pc01", state: "free" },
      }),
      env
    )
  );

  const byAgent = await reportFn.onRequestDelete(
    makeCtx(req("https://vade.club/api/report?id=pc01", { method: "DELETE", token: env.AGENT_TOKEN }), env)
  );
  assert.equal(byAgent.status, 403);

  const byPc = await reportFn.onRequestDelete(
    makeCtx(req("https://vade.club/api/report?id=pc01", { method: "DELETE", token: pcToken }), env)
  );
  assert.equal(byPc.status, 401);

  const byAdmin = await reportFn.onRequestDelete(
    makeCtx(req("https://vade.club/api/report?id=pc01", { method: "DELETE", token: env.ADMIN_TOKEN }), env)
  );
  assert.equal(byAdmin.status, 200);
  assert.equal(byAdmin.headers.get("Cache-Control"), "no-store");
  assert.equal((await byAdmin.json()).deleted, 1);
});

test("Auth failure rate limiting returns 429 with Retry-After per client IP", async () => {
  const env = makeEnv();
  for (let i = 0; i < 10; i++) {
    const res = await reportFn.onRequestDelete(
      makeCtx(
        req("https://vade.club/api/report?id=pc01", {
          method: "DELETE",
          token: "wrong-token",
          headers: { "CF-Connecting-IP": "198.51.100.10" },
        }),
        env
      )
    );
    assert.equal(res.status, 401);
  }

  const limited = await reportFn.onRequestDelete(
    makeCtx(
      req("https://vade.club/api/report?id=pc01", {
        method: "DELETE",
        token: env.ADMIN_TOKEN,
        headers: { "CF-Connecting-IP": "198.51.100.10" },
      }),
      env
    )
  );
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get("Retry-After")) >= 1);
  assert.equal(limited.headers.get("Cache-Control"), "no-store");

  // Інший IP через X-Forwarded-For не заблокований
  const otherIp = await reportFn.onRequestDelete(
    makeCtx(
      req("https://vade.club/api/report?id=pc01", {
        method: "DELETE",
        token: env.ADMIN_TOKEN,
        headers: { "X-Forwarded-For": "203.0.113.5, 10.0.0.1" },
      }),
      env
    )
  );
  assert.equal(otherIp.status, 200);
});

test("Body size limits return 413 on /api/report and /api/club-status", async () => {
  const env = makeEnv();
  const pcToken = await derivePcToken(env.AGENT_MASTER, "pc01");

  const largeReport = JSON.stringify({ id: "pc01", state: "free", detail: "x".repeat(9000) });
  const r1 = await reportFn.onRequestPost(
    makeCtx(
      req("https://vade.club/api/report", {
        method: "POST",
        token: pcToken,
        body: largeReport,
      }),
      env
    )
  );
  assert.equal(r1.status, 413);

  const largeClub = JSON.stringify({
    updatedAt: new Date().toISOString(),
    pcs: [{ id: 1, zone: "x".repeat(70000), status: "free" }],
  });
  const r2 = await clubStatusFn.onRequestPost(
    makeCtx(
      req("https://vade.club/api/club-status", {
        method: "POST",
        token: env.VADE_TOKEN,
        body: largeClub,
      }),
      env
    )
  );
  assert.equal(r2.status, 413);
});

test("GET /api/status hides seen/detail for public requests and reveals them for admin", async () => {
  const env = makeEnv();
  const pcToken = await derivePcToken(env.AGENT_MASTER, "pc01");
  await reportFn.onRequestPost(
    makeCtx(
      req("https://vade.club/api/report", {
        method: "POST",
        token: pcToken,
        body: { id: "pc01", state: "busy", detail: "secret game" },
      }),
      env
    )
  );

  const pubRes = await statusFn.onRequestGet(makeCtx(req("https://vade.club/api/status"), env));
  assert.equal(pubRes.status, 200);
  assert.equal(pubRes.headers.get("Cache-Control"), "public, max-age=10");
  const pubData = await pubRes.json();
  assert.equal(pubData.pcs.length, 1);
  assert.equal("seen" in pubData.pcs[0], false);
  assert.equal("detail" in pubData.pcs[0], false);

  const adminRes = await statusFn.onRequestGet(
    makeCtx(req("https://vade.club/api/status", { token: env.ADMIN_TOKEN }), env)
  );
  assert.equal(adminRes.status, 200);
  assert.equal(adminRes.headers.get("Cache-Control"), "no-store");
  const adminData = await adminRes.json();
  assert.equal(adminData.pcs[0].detail, "secret game");
  assert.equal(typeof adminData.pcs[0].seen, "number");

  const badAuthRes = await statusFn.onRequestGet(
    makeCtx(req("https://vade.club/api/status", { token: "bad" }), env)
  );
  assert.equal(badAuthRes.status, 401);
  assert.equal(badAuthRes.headers.get("Cache-Control"), "no-store");
});

test("POST /api/club-status is admin-only and enforces 100 PCs max", async () => {
  const env = makeEnv();
  const pcToken = await derivePcToken(env.AGENT_MASTER, "pc01");

  const byAgent = await clubStatusFn.onRequestPost(
    makeCtx(
      req("https://vade.club/api/club-status", {
        method: "POST",
        token: env.AGENT_TOKEN,
        body: { updatedAt: new Date().toISOString(), pcs: [] },
      }),
      env
    )
  );
  assert.equal(byAgent.status, 403);

  const byPc = await clubStatusFn.onRequestPost(
    makeCtx(
      req("https://vade.club/api/club-status", {
        method: "POST",
        token: pcToken,
        body: { updatedAt: new Date().toISOString(), pcs: [] },
      }),
      env
    )
  );
  assert.equal(byPc.status, 401);

  const tooMany = Array.from({ length: 101 }, (_, i) => ({ id: i + 1, zone: "Regular", status: "free" }));
  const overLimit = await clubStatusFn.onRequestPost(
    makeCtx(
      req("https://vade.club/api/club-status", {
        method: "POST",
        token: env.ADMIN_TOKEN,
        body: { updatedAt: new Date().toISOString(), pcs: tooMany },
      }),
      env
    )
  );
  assert.equal(overLimit.status, 400);

  const valid = await clubStatusFn.onRequestPost(
    makeCtx(
      req("https://vade.club/api/club-status", {
        method: "POST",
        token: env.VADE_TOKEN,
        body: {
          updatedAt: new Date().toISOString(),
          pcs: [{ id: 1, zone: "Regular", status: "occupied" }],
        },
      }),
      env
    )
  );
  assert.equal(valid.status, 200);
  assert.equal(valid.headers.get("Cache-Control"), "no-store");
});

test("POST /api/tv-config rejects svg+xml, .svg, unsafe qrText schemes, invalid colors and accepts PNG/WebP + safe QR", async () => {
  const env = makeEnv();

  const byAgent = await tvConfigFn.onRequestPost(
    makeCtx(
      req("https://vade.club/api/tv-config", {
        method: "POST",
        token: env.AGENT_TOKEN,
        body: { slides: [], qrCards: [] },
      }),
      env
    )
  );
  assert.equal(byAgent.status, 403);

  const svgData = await tvConfigFn.onRequestPost(
    makeCtx(
      req("https://vade.club/api/tv-config", {
        method: "POST",
        token: env.ADMIN_TOKEN,
        body: {
          slides: [{ imageDataUrl: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=" }],
          qrCards: [],
        },
      }),
      env
    )
  );
  assert.equal(svgData.status, 400);

  const svgAsset = await tvConfigFn.onRequestPost(
    makeCtx(
      req("https://vade.club/api/tv-config", {
        method: "POST",
        token: env.ADMIN_TOKEN,
        body: {
          slides: [{ imageDataUrl: "/tv-assets/0123456789abcdef.svg" }],
          qrCards: [],
        },
      }),
      env
    )
  );
  assert.equal(svgAsset.status, 400);

  for (const unsafeText of [
    "javascript:alert(1)",
    "java\tscript:alert(1)",
    "vbscript:msgbox(1)",
    "data:text/html,<script>alert(1)</script>",
    "file:///etc/passwd",
  ]) {
    const unsafeQr = await tvConfigFn.onRequestPost(
      makeCtx(
        req("https://vade.club/api/tv-config", {
          method: "POST",
          token: env.ADMIN_TOKEN,
          body: {
            slides: [],
            qrCards: [{ label: "Bad", qrText: unsafeText }],
          },
        }),
        env
      )
    );
    assert.equal(unsafeQr.status, 400, `Expected 400 for ${unsafeText}`);
  }

  const badColor = await tvConfigFn.onRequestPost(
    makeCtx(
      req("https://vade.club/api/tv-config", {
        method: "POST",
        token: env.ADMIN_TOKEN,
        body: {
          slides: [],
          qrCards: [{ label: "Color", bgColor: "red" }],
        },
      }),
      env
    )
  );
  assert.equal(badColor.status, 400);

  const validPost = await tvConfigFn.onRequestPost(
    makeCtx(
      req("https://vade.club/api/tv-config", {
        method: "POST",
        token: env.VADE_TOKEN,
        body: {
          lang: "ua",
          slides: [{ imageDataUrl: "data:image/png;base64,iVBORw0KGgo=" }],
          qrCards: [
            { label: "Site", qrText: "https://vade.club", bgColor: "#112233" },
            { label: "WiFi", qrText: "WIFI:T:WPA;S:VADE;P:pass123;;", bgColor: "#AABBCC" },
            { label: "Note", qrText: "Promo: VADE2026" },
          ],
        },
      }),
      env
    )
  );
  assert.equal(validPost.status, 200);
  assert.equal(validPost.headers.get("Cache-Control"), "no-store");

  const getRes = await tvConfigFn.onRequestGet(makeCtx(req("https://vade.club/api/tv-config"), env));
  assert.equal(getRes.status, 200);
  assert.equal(getRes.headers.get("Cache-Control"), "public, max-age=15");
  const cfg = await getRes.json();
  assert.equal(cfg.slides[0].imageDataUrl, "data:image/png;base64,iVBORw0KGgo=");
  assert.equal(cfg.qrCards.length, 2);
  assert.deepEqual(
    cfg.qrCards.map((c) => c.label),
    ["Site", "Note"]
  );
  assert.equal(cfg.qrCards[0].bgColor, "#112233");
  assert.equal(cfg.qrCards[0].scope, "both");
  assert.equal(cfg.qrCards[1].qrText, "Promo: VADE2026");
  assert.equal(cfg.qrCards[1].scope, "both");

  // Захист при читанні старих небезпечних даних із БД
  env.DB.setTvRaw(
    JSON.stringify({
      localServerEnabled: true,
      localServerPort: 7425,
      slides: [{ imageDataUrl: "data:image/svg+xml;base64,PHN2Zz4=" }],
      qrCards: [
        { qrText: "javascript:alert(1)", bgColor: "invalid" },
        { label: "LegacyWiFi", qrText: "WIFI:T:WPA;S:VADE_5G;P:LegacySecret;;" },
      ],
    })
  );
  const sanitizedGet = await tvConfigFn.onRequestGet(makeCtx(req("https://vade.club/api/tv-config"), env));
  const sanitizedCfg = await sanitizedGet.json();
  assert.equal("localServerEnabled" in sanitizedCfg, false);
  assert.equal("localServerPort" in sanitizedCfg, false);
  assert.equal(sanitizedCfg.slides[0].imageDataUrl, "");
  assert.equal(sanitizedCfg.qrCards.length, 1);
  assert.equal(sanitizedCfg.qrCards[0].qrText, undefined);
  assert.equal(sanitizedCfg.qrCards[0].bgColor, "#161b26");
  assert.equal(JSON.stringify(sanitizedCfg).includes("WIFI:"), false);
  assert.equal(JSON.stringify(sanitizedCfg).includes("LegacySecret"), false);
});

test("TV-02: /api/tv-config omits localServer* and drops lan-scoped and WIFI: QR cards on both POST and GET", async () => {
  const def = tvConfigFn.defaultTvConfig();
  assert.equal("localServerEnabled" in def, false);
  assert.equal("localServerPort" in def, false);

  const env = makeEnv();
  const emptyGet = await tvConfigFn.onRequestGet(makeCtx(req("https://vade.club/api/tv-config"), env));
  assert.equal(emptyGet.status, 200);
  const emptyCfg = await emptyGet.json();
  assert.equal("localServerEnabled" in emptyCfg, false);
  assert.equal("localServerPort" in emptyCfg, false);

  const postRes = await tvConfigFn.onRequestPost(
    makeCtx(
      req("https://vade.club/api/tv-config", {
        method: "POST",
        token: env.ADMIN_TOKEN,
        body: {
          localServerEnabled: true,
          localServerPort: 7425,
          slides: [],
          qrCards: [
            { id: "lan-1", label: "HallOnly", qrText: "DOOR-777", scope: "lan" },
            { id: "wifi-pub", label: "WiFiForcedPub", qrText: "WIFI:T:WPA;S:VADE_LAN;P:SecretWifiPass;;", scope: "public" },
            { id: "wifi-lower", label: "WiFiLower", qrText: "  \u0007wifi:T:nopass;S:Guest;;", scope: "both" },
            { id: "wifi-zw", label: "WiFiZW", qrText: "\u200BW\u200BIFI:T:WPA;S:VADE_ZW;P:SecretZw;;", scope: "public" },
            { id: "pub-1", label: "Instagram", qrText: "https://instagram.com/vade", scope: "public" },
            { id: "both-1", label: "Telegram", qrText: "https://t.me/vade", scope: "both" },
          ],
        },
      }),
      env
    )
  );
  assert.equal(postRes.status, 200);
  const postJson = await postRes.json();
  assert.equal(postJson.qrCards, 2);

  // Картка #5 після пропущеної 'lan'-картки все одно проходить валідацію
  const badFifthCard = await tvConfigFn.onRequestPost(
    makeCtx(
      req("https://vade.club/api/tv-config", {
        method: "POST",
        token: env.ADMIN_TOKEN,
        body: {
          slides: [],
          qrCards: [
            { id: "lan-1", label: "Hall", qrText: "DOOR", scope: "lan" },
            { id: "p1", label: "P1", qrText: "https://vade.pl" },
            { id: "p2", label: "P2", qrText: "https://vade.pl" },
            { id: "p3", label: "P3", qrText: "https://vade.pl" },
            { id: "p4-bad", label: "P4", qrText: "javascript:alert(1)", scope: "public" },
          ],
        },
      }),
      env
    )
  );
  assert.equal(badFifthCard.status, 400);

  const getRes = await tvConfigFn.onRequestGet(makeCtx(req("https://vade.club/api/tv-config"), env));
  assert.equal(getRes.status, 200);
  const rawText = await getRes.text();
  assert.equal(rawText.includes("WIFI:"), false);
  assert.equal(rawText.includes("SecretWifiPass"), false);
  assert.equal(rawText.includes("SecretZw"), false);
  assert.equal(rawText.includes("DOOR-777"), false);
  assert.equal(rawText.includes("localServerEnabled"), false);
  assert.equal(rawText.includes("localServerPort"), false);

  const getCfg = JSON.parse(rawText);
  assert.deepEqual(
    getCfg.qrCards.map((c) => ({ id: c.id, scope: c.scope })),
    [
      { id: "pub-1", scope: "public" },
      { id: "both-1", scope: "both" },
    ]
  );
});

// Shared Wi-Fi detection table: [input, contains a Wi-Fi payload].
// Keep IDENTICAL with Vade Launcher (packages/protocol/test/tv.test.ts) so the two sanitizers cannot silently drift.
const WIFI_DETECTION_CASES = [
  ['WIFI:T:WPA;S:a;P:b;;', true],
  ['wifi:T:WPA;S:a;P:b;;', true],
  ['  WIFI:T:WPA;S:a;P:b;;', true],
  ['\u200BWIFI:T:WPA;S:a;P:b;;', true],
  ['\uFEFFWIFI:T:WPA;S:a;P:b;;', true],
  ['WI\u200BFI:T:WPA;S:a;P:b;;', true],
  ['W\u0000IFI:T:WPA;S:a;P:b;;', true],
  ['WiFi\u00A0:T:WPA;S:a;P:b;;', true],
  ['\tWIFI:T:nopass;S:Guest;;', true],
  ['Scan me: WIFI:T:WPA;S:a;P:b;;', true],
  ['https://x/?q=WIFI:abc', true],
  ['https://example.com', false],
  ['', false],
  ['WIFI', false],
  ['WIFI;T:WPA;S:a;P:b;;', false],
  ['Wi-Fi: ask the admin', false],
];

const TV_PNG = "data:image/png;base64,iVBORw0KGgo=";

function postTvConfig(env, body) {
  return tvConfigFn.onRequestPost(
    makeCtx(req("https://vade.club/api/tv-config", { method: "POST", token: env.ADMIN_TOKEN, body }), env)
  );
}

async function getTvConfigText(env) {
  const res = await tvConfigFn.onRequestGet(makeCtx(req("https://vade.club/api/tv-config"), env));
  assert.equal(res.status, 200);
  return res.text();
}

test("TV-02: shared Wi-Fi detection table drops the same cards as the launcher (sanitizeTvConfig and POST/GET)", async () => {
  for (const [input, expected] of WIFI_DETECTION_CASES) {
    const name = JSON.stringify(input);
    const card = { id: "c", label: "Card", qrText: input, scope: "public" };
    const direct = tvConfigFn.sanitizeTvConfig({ qrCards: [card] });
    assert.equal(direct.qrCards.length, expected ? 0 : 1, `sanitizeTvConfig ${name}`);

    const env = makeEnv();
    const postRes = await postTvConfig(env, { slides: [], qrCards: [card] });
    assert.equal(postRes.status, 200, `POST ${name}`);
    const cfg = JSON.parse(await getTvConfigText(env));
    assert.equal(cfg.qrCards.length, expected ? 0 : 1, `GET ${name}`);
  }
});

test("TV-02: POST/GET strip WIFI: in labels and slide texts, case-insensitive lan scope, Wi-Fi-labelled uploads and disabled items", async () => {
  const env = makeEnv();
  const postRes = await postTvConfig(env, {
    localServerEnabled: true,
    localServerPort: 7425,
    slides: [
      { id: "s-off", enabled: false, imageDataUrl: TV_PNG, mode: "with_text", title: "Hidden slide" },
      { id: "s-title", enabled: true, imageDataUrl: TV_PNG, mode: "with_text", title: "WIFI:T:WPA;S:VADE;P:SlideTitlePw;;", subtitle: "Welcome" },
      { id: "s-sub", enabled: true, imageDataUrl: TV_PNG, mode: "with_text", title: "Tournament", subtitle: "join wifi:T:WPA;S:VADE;P:SlideSubPw;;" },
    ],
    qrCards: [
      { id: "c-off", enabled: false, label: "Old promo", qrText: "https://vade.pl/old", scope: "public" },
      { id: "c-label", label: "WIFI:S:VADE;P:LabelPw;;", qrText: "https://vade.pl", scope: "both" },
      { id: "c-sub", label: "Internet", sublabel: "WIFI:T:WPA;S:VADE;P:SublabelPw;;", qrText: "https://vade.pl", scope: "public" },
      { id: "c-upper-lan", label: "Door", qrText: "DOOR-UPPER", scope: "LAN" },
      { id: "c-padded-lan", label: "Door", qrText: "DOOR-PADDED", scope: " lan " },
      { id: "c-upload-wifi", label: "Wi-Fi", qrSource: "upload", qrImageDataUrl: TV_PNG },
      { id: "c-upload-haslo", label: "Internet", sublabel: "Hasło", qrSource: "upload", qrImageDataUrl: TV_PNG },
      { id: "c-ok", label: "Instagram", qrText: "https://instagram.com/vade", scope: " Public " },
      // Явний вибір власника ('both') для не-Wi-Fi картки поважаємо, навіть якщо підпис схожий на Wi-Fi
      { id: "c-upload-explicit", label: "Wi-Fi", qrSource: "upload", qrImageDataUrl: TV_PNG, scope: "BOTH" },
    ],
  });
  assert.equal(postRes.status, 200);
  const postJson = await postRes.json();
  assert.equal(postJson.slides, 2);
  assert.equal(postJson.qrCards, 2);

  const rawText = await getTvConfigText(env);
  assert.doesNotMatch(rawText, /WIFI:/i);
  assert.doesNotMatch(rawText, /localServer/);
  for (const secret of ["SlideTitlePw", "SlideSubPw", "LabelPw", "SublabelPw", "DOOR-UPPER", "DOOR-PADDED", "Hidden slide", "Old promo", "Hasło"]) {
    assert.equal(rawText.includes(secret), false, secret);
  }

  const cfg = JSON.parse(rawText);
  assert.deepEqual(
    cfg.slides.map((s) => s.id),
    ["s-title", "s-sub"]
  );
  assert.equal("title" in cfg.slides[0], false);
  assert.equal(cfg.slides[0].subtitle, "Welcome");
  assert.equal(cfg.slides[1].title, "Tournament");
  assert.equal("subtitle" in cfg.slides[1], false);
  assert.deepEqual(
    cfg.qrCards.map((c) => ({ id: c.id, scope: c.scope })),
    [
      { id: "c-ok", scope: "public" },
      { id: "c-upload-explicit", scope: "both" },
    ]
  );
});

test("TV-02: legacy D1 rows with Wi-Fi qrText that fails isSafeQrText (password with ://) are dropped on GET", async () => {
  const env = makeEnv();
  env.DB.setTvRaw(
    JSON.stringify({
      localServerEnabled: true,
      localServerPort: 7425,
      slides: [
        { id: "legacy-slide-off", enabled: false, imageDataUrl: TV_PNG, title: "Old slide" },
        { id: "legacy-slide", enabled: true, imageDataUrl: TV_PNG, mode: "with_text", title: "Free WIFI:T:WPA;S:VADE;P:LegacySlidePw;;" },
      ],
      qrCards: [
        { id: "legacy-wifi", label: "Guests", qrText: "WIFI:T:WPA;S:VADE;P:pa://ss;;" },
        { id: "legacy-wifi-pub", label: "Guests", qrText: "WIFI:T:WPA;S:VADE;P:pa://ss2;;", scope: "public" },
        { id: "legacy-upload", label: "Wi-Fi", qrSource: "upload", qrImageDataUrl: TV_PNG },
        { id: "legacy-off", enabled: false, label: "Old", qrText: "https://vade.pl/old" },
        { id: "legacy-ok", label: "Telegram", qrText: "https://t.me/vade" },
      ],
    })
  );

  const rawText = await getTvConfigText(env);
  assert.doesNotMatch(rawText, /WIFI:/i);
  assert.doesNotMatch(rawText, /localServer/);
  assert.equal(rawText.includes("pa://ss"), false);
  assert.equal(rawText.includes("LegacySlidePw"), false);
  const cfg = JSON.parse(rawText);
  assert.deepEqual(
    cfg.slides.map((s) => s.id),
    ["legacy-slide"]
  );
  assert.equal("title" in cfg.slides[0], false);
  assert.deepEqual(
    cfg.qrCards.map((c) => ({ id: c.id, scope: c.scope })),
    [{ id: "legacy-ok", scope: "both" }]
  );
});

test("TV-02: POST from an old launcher with a Wi-Fi card whose password contains :// returns 200 and drops the card", async () => {
  const env = makeEnv();
  const postRes = await postTvConfig(env, {
    localServerEnabled: true,
    localServerPort: 7425,
    slides: [],
    qrCards: [
      { id: "wifi-old", label: "WiFi", qrSource: "generate", qrText: "WIFI:T:WPA;S:VADE;P:http://pw;;" },
      { id: "wifi-old-2", label: "Guests", qrSource: "generate", qrText: "WIFI:T:WPA;S:VADE;P:x://y;;" },
      { id: "off-bad", enabled: false, label: "Old", qrText: "javascript:alert(1)" },
      { id: "site", label: "Site", qrSource: "generate", qrText: "https://vade.pl" },
    ],
  });
  assert.equal(postRes.status, 200);
  assert.equal((await postRes.json()).qrCards, 1);

  const rawText = await getTvConfigText(env);
  assert.doesNotMatch(rawText, /WIFI:/i);
  assert.equal(rawText.includes("://pw"), false);
  assert.equal(rawText.includes("x://y"), false);
  assert.equal(rawText.includes("javascript:"), false);
  const cfg = JSON.parse(rawText);
  assert.deepEqual(
    cfg.qrCards.map((c) => c.id),
    ["site"]
  );

  // Картки, що лишаються публічними, валідуються як і раніше
  const stillValidated = await postTvConfig(env, {
    slides: [],
    qrCards: [{ id: "bad", label: "Bad", qrText: "javascript:alert(1)", scope: "public" }],
  });
  assert.equal(stillValidated.status, 400);
});

test("TV-12: /api/tv-config publishes screens as {id, sceneId} only — screen names never reach D1 or GET", async () => {
  const env = makeEnv();
  const postRes = await postTvConfig(env, {
    slides: [],
    qrCards: [],
    screens: [
      { id: "hall-left", name: "Hall left TV near the bar" },
      { id: "entrance", name: "Entrance screen", sceneId: "map_promo" },
      { id: "bad id", name: "Dropped" },
    ],
  });
  assert.equal(postRes.status, 200);

  const rawText = await getTvConfigText(env);
  assert.equal(rawText.includes("Hall left TV"), false);
  assert.equal(rawText.includes("Entrance screen"), false);
  assert.equal(rawText.includes("\"name\""), false);
  const cfg = JSON.parse(rawText);
  assert.deepEqual(cfg.screens, [
    { id: "hall-left", sceneId: "map_promo" },
    { id: "entrance", sceneId: "map_promo" },
  ]);

  // Старий рядок D1 з назвами екранів теж віддається без назв.
  const legacyEnv = makeEnv();
  legacyEnv.DB.setTvRaw(
    JSON.stringify({ slides: [], qrCards: [], screens: [{ id: "bar-tv", name: "Bar TV", sceneId: "map_promo" }] })
  );
  const legacyCfg = JSON.parse(await getTvConfigText(legacyEnv));
  assert.deepEqual(legacyCfg.screens, [{ id: "bar-tv", sceneId: "map_promo" }]);
  assert.equal(tvConfigFn.sanitizeTvConfig({ screens: [{ id: "x-1", name: "Secret room" }] }).screens[0].name, undefined);
});

test("Edge cache stores public GET responses and invalidates on mutations via waitUntil", async () => {
  const store = new Map();
  const originalCaches = globalThis.caches;
  globalThis.caches = {
    default: {
      async match(request) {
        const hit = store.get(request.url);
        return hit ? hit.clone() : undefined;
      },
      async put(request, response) {
        store.set(request.url, response.clone());
      },
      async delete(request) {
        return store.delete(request.url);
      },
    },
  };

  try {
    const env = makeEnv();
    const ctx1 = makeCtx(req("https://vade.club/api/status"), env);
    const res1 = await statusFn.onRequestGet(ctx1);
    await ctx1.flush();
    assert.equal(res1.status, 200);
    assert.equal((await res1.json()).total, 0);
    assert.equal(store.has("https://vade.club/api/status"), true);

    const pcToken = await derivePcToken(env.AGENT_MASTER, "pc01");
    const ctxMut = makeCtx(
      req("https://vade.club/api/report", {
        method: "POST",
        token: pcToken,
        body: { id: "pc01", state: "free" },
      }),
      env
    );
    await reportFn.onRequestPost(ctxMut);
    await ctxMut.flush();
    assert.equal(store.has("https://vade.club/api/status"), false);

    const ctx2 = makeCtx(req("https://vade.club/api/status"), env);
    const res2 = await statusFn.onRequestGet(ctx2);
    await ctx2.flush();
    assert.equal((await res2.json()).total, 1);
  } finally {
    globalThis.caches = originalCaches;
  }
});

test("TV-04: GET /api/tv-config?meta=1 returns only updatedAt with no-store; empty D1 -> null", async () => {
  const env = makeEnv();
  const plainEmpty = await tvConfigFn.onRequestGet(makeCtx(req("https://vade.club/api/tv-config"), env));
  const metaEmpty = await tvConfigFn.onRequestGet(makeCtx(req("https://vade.club/api/tv-config?meta=1"), env));
  assert.equal(metaEmpty.status, 200);
  assert.equal(metaEmpty.headers.get("Cache-Control"), "no-store");
  assert.equal(metaEmpty.headers.get("Content-Type"), plainEmpty.headers.get("Content-Type"));
  assert.equal(metaEmpty.headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(await metaEmpty.text(), '{"updatedAt":null}');

  const updatedAt = 1765000000123;
  const postRes = await postTvConfig(env, {
    updatedAt,
    lang: "pl",
    slides: [{ id: "s1", imageDataUrl: TV_PNG, title: "Promo" }],
    qrCards: [{ id: "q1", label: "Site", qrText: "https://vade.club", scope: "public" }],
  });
  assert.equal(postRes.status, 200);

  const metaRes = await tvConfigFn.onRequestGet(makeCtx(req("https://vade.club/api/tv-config?meta=1"), env));
  assert.equal(metaRes.status, 200);
  assert.equal(metaRes.headers.get("Cache-Control"), "no-store");
  assert.equal(metaRes.headers.get("X-Content-Type-Options"), "nosniff");
  const meta = await metaRes.json();
  assert.deepEqual(Object.keys(meta), ["updatedAt"]);
  assert.equal(meta.updatedAt, updatedAt);
});

test("TV-04: plain GET /api/tv-config is unchanged by meta support and never shares the edge cache with ?meta=1", async () => {
  const store = new Map();
  const originalCaches = globalThis.caches;
  globalThis.caches = {
    default: {
      async match(request) {
        const hit = store.get(request.url);
        return hit ? hit.clone() : undefined;
      },
      async put(request, response) {
        store.set(request.url, response.clone());
      },
      async delete(request) {
        return store.delete(request.url);
      },
    },
  };

  try {
    const env = makeEnv();
    const body = {
      updatedAt: 1765000000456,
      lang: "en",
      defaultSlideDurationSec: 10,
      slides: [{ id: "s1", imageDataUrl: TV_PNG, mode: "with_text", title: "Hello" }],
      qrCards: [{ id: "q1", label: "Site", qrText: "https://vade.club", scope: "public" }],
    };
    assert.equal((await postTvConfig(env, body)).status, 200);
    const expectedPlain = JSON.stringify(tvConfigFn.sanitizeTvConfig(body));

    // Спершу meta: у кеш нічого не потрапляє, і наступний звичайний GET віддає повний конфіг.
    const ctxMeta = makeCtx(req("https://vade.club/api/tv-config?meta=1"), env);
    const metaFirst = await tvConfigFn.onRequestGet(ctxMeta);
    await ctxMeta.flush();
    assert.equal(await metaFirst.text(), '{"updatedAt":1765000000456}');
    assert.equal(store.size, 0);

    const ctxPlain = makeCtx(req("https://vade.club/api/tv-config"), env);
    const plain = await tvConfigFn.onRequestGet(ctxPlain);
    await ctxPlain.flush();
    assert.equal(plain.headers.get("Cache-Control"), "public, max-age=15");
    assert.equal(await plain.text(), expectedPlain);
    assert.equal(store.size, 1);

    // Звичайний GET у кеші не віддається на ?meta=1.
    const metaAfter = await tvConfigFn.onRequestGet(makeCtx(req("https://vade.club/api/tv-config?meta=1"), env));
    assert.equal(metaAfter.headers.get("Cache-Control"), "no-store");
    assert.deepEqual(await metaAfter.json(), { updatedAt: 1765000000456 });

    // Інше значення meta — звичайний GET.
    const metaZero = await tvConfigFn.onRequestGet(makeCtx(req("https://vade.club/api/tv-config?meta=0"), env));
    assert.equal(await metaZero.text(), expectedPlain);
  } finally {
    globalThis.caches = originalCaches;
  }
});

test("Missing DB binding returns neutral 503 without leaking D1 details", async () => {
  const envNoDb = makeEnv({ DB: undefined });
  const calls = [
    () => reportFn.onRequestPost(makeCtx(req("https://vade.club/api/report", { method: "POST" }), envNoDb)),
    () => reportFn.onRequestDelete(makeCtx(req("https://vade.club/api/report?id=pc01", { method: "DELETE" }), envNoDb)),
    () => statusFn.onRequestGet(makeCtx(req("https://vade.club/api/status"), envNoDb)),
    () => clubStatusFn.onRequestPost(makeCtx(req("https://vade.club/api/club-status", { method: "POST" }), envNoDb)),
    () => tvConfigFn.onRequestGet(makeCtx(req("https://vade.club/api/tv-config"), envNoDb)),
    () => tvConfigFn.onRequestPost(makeCtx(req("https://vade.club/api/tv-config", { method: "POST" }), envNoDb)),
  ];

  for (const call of calls) {
    const res = await call();
    assert.equal(res.status, 503);
    assert.equal(res.headers.get("Cache-Control"), "no-store");
    const text = await res.text();
    assert.equal(text.includes("D1"), false);
    assert.equal(text.includes("bound as DB"), false);
    const body = JSON.parse(text);
    assert.equal(body.ok, false);
    assert.equal(body.code, "service_unavailable");
    assert.equal(body.error, "Service temporarily unavailable");
    assert.ok(body.requestId);
  }
});

test("API-01: Runtime D1 query exceptions return neutral 503 with no-store across all endpoints", async () => {
  const failingStmt = {
    bind() {
      return failingStmt;
    },
    async run() {
      throw new Error("D1_ERROR: SQLITE_BUSY internal detail");
    },
    async all() {
      throw new Error("D1_ERROR: SQLITE_BUSY internal detail");
    },
    async first() {
      throw new Error("D1_ERROR: SQLITE_BUSY internal detail");
    },
  };
  const failingDb = {
    prepare() {
      return failingStmt;
    },
    async batch() {
      throw new Error("D1_ERROR: SQLITE_BUSY internal detail");
    },
  };

  const env = makeEnv({ DB: failingDb });
  const pcToken = await derivePcToken(env.AGENT_MASTER, "pc01");

  const calls = [
    () =>
      reportFn.onRequestPost(
        makeCtx(
          req("https://vade.club/api/report", {
            method: "POST",
            token: pcToken,
            body: { id: "pc01", state: "free" },
          }),
          env
        )
      ),
    () =>
      reportFn.onRequestDelete(
        makeCtx(
          req("https://vade.club/api/report?id=pc01", {
            method: "DELETE",
            token: env.ADMIN_TOKEN,
          }),
          env
        )
      ),
    () => statusFn.onRequestGet(makeCtx(req("https://vade.club/api/status"), env)),
    () =>
      clubStatusFn.onRequestPost(
        makeCtx(
          req("https://vade.club/api/club-status", {
            method: "POST",
            token: env.ADMIN_TOKEN,
            body: { updatedAt: new Date().toISOString(), pcs: [{ id: 1, zone: "regular", status: "free" }] },
          }),
          env
        )
      ),
    () => tvConfigFn.onRequestGet(makeCtx(req("https://vade.club/api/tv-config"), env)),
    () =>
      tvConfigFn.onRequestPost(
        makeCtx(
          req("https://vade.club/api/tv-config", {
            method: "POST",
            token: env.ADMIN_TOKEN,
            body: { slides: [], qrCards: [] },
          }),
          env
        )
      ),
  ];

  for (const call of calls) {
    const res = await call();
    assert.equal(res.status, 503);
    assert.equal(res.headers.get("Cache-Control"), "no-store");
    const text = await res.text();
    assert.equal(text.includes("SQLITE"), false);
    assert.equal(text.includes("D1"), false);
  }
});

test("API-02: tv-config rejects Unicode whitespace obfuscated javascript: scheme in qrText", async () => {
  const env = makeEnv();
  const res = await tvConfigFn.onRequestPost(
    makeCtx(
      req("https://vade.club/api/tv-config", {
        method: "POST",
        token: env.ADMIN_TOKEN,
        body: {
          qrCards: [{ label: "Bad", qrText: "\u00A0\u200Bjavascript:alert(1)" }],
        },
      }),
      env
    )
  );
  assert.equal(res.status, 400);
});

test("TV-03: /api/tv-config enforces schemaVersion (defaults/normalizes to 3, accepts 1/2/3/omitted, migrates to one map_promo scene, rejects unsupported)", async () => {
  const env = makeEnv();

  // Default empty DB returns schemaVersion: 3 with the default map_promo scene (no scene names in public)
  const emptyGet = await tvConfigFn.onRequestGet(makeCtx(req("https://vade.club/api/tv-config"), env));
  assert.equal(emptyGet.status, 200);
  const emptyJson = await emptyGet.json();
  assert.equal(emptyJson.schemaVersion, 3);
  assert.deepEqual(emptyJson.scenes, [{ id: "map_promo", type: "map_promo" }]);

  // Legacy v1 / v2 D1 records (stored by old launchers) are served as schemaVersion 3 with one map_promo scene
  for (const legacyVersion of [1, 2]) {
    env.DB.setTvRaw(
      JSON.stringify({ schemaVersion: legacyVersion, lang: "en", slides: [], qrCards: [], screens: [{ id: "lobby-1", name: "Lobby", sceneId: "map_promo" }] })
    );
    const legacyGet = await tvConfigFn.onRequestGet(makeCtx(req("https://vade.club/api/tv-config"), env));
    assert.equal(legacyGet.status, 200);
    const legacyJson = await legacyGet.json();
    assert.equal(legacyJson.schemaVersion, 3);
    assert.equal(legacyJson.lang, "en");
    assert.deepEqual(legacyJson.scenes, [{ id: "map_promo", type: "map_promo" }]);
    assert.deepEqual(legacyJson.screens, [{ id: "lobby-1", sceneId: "map_promo" }]);
  }

  // POST accepts schemaVersion 1, 2, 3, or omitted (old launchers keep posting) and normalizes stored config to 3
  for (const version of [1, 2, 3, undefined]) {
    const body = version === undefined ? { lang: "pl", slides: [], qrCards: [] } : { schemaVersion: version, lang: "pl", slides: [], qrCards: [] };
    const postRes = await tvConfigFn.onRequestPost(
      makeCtx(req("https://vade.club/api/tv-config", { method: "POST", token: env.ADMIN_TOKEN, body }), env)
    );
    assert.equal(postRes.status, 200);

    const getRes = await tvConfigFn.onRequestGet(makeCtx(req("https://vade.club/api/tv-config"), env));
    assert.equal(getRes.status, 200);
    const got = await getRes.json();
    assert.equal(got.schemaVersion, 3);
    assert.deepEqual(got.scenes, [{ id: "map_promo", type: "map_promo" }]);
  }

  // POST rejects unsupported schemaVersion values (4, "3", 0) with 400 bad_schema_version
  for (const badVersion of [4, "3", 0]) {
    const badRes = await tvConfigFn.onRequestPost(
      makeCtx(
        req("https://vade.club/api/tv-config", {
          method: "POST",
          token: env.ADMIN_TOKEN,
          body: { schemaVersion: badVersion, slides: [], qrCards: [] },
        }),
        env
      )
    );
    assert.equal(badRes.status, 400);
    const badJson = await badRes.json();
    assert.equal(badJson.code, "bad_schema_version");
  }

  // Invalid streamUrl is silently dropped by sanitizeSceneOptions without returning 400
  const badStreamRes = await tvConfigFn.onRequestPost(
    makeCtx(
      req("https://vade.club/api/tv-config", {
        method: "POST",
        token: env.ADMIN_TOKEN,
        body: {
          schemaVersion: 3,
          scenes: [{ id: "live", name: "Live", type: "stream", options: { streamUrl: "https://evil.example.test/embed" } }],
        },
      }),
      env
    )
  );
  assert.equal(badStreamRes.status, 200);
  const badStreamGet = await tvConfigFn.onRequestGet(makeCtx(req("https://vade.club/api/tv-config"), env));
  assert.equal((await badStreamGet.json()).scenes[0].options?.streamUrl, undefined);
});

test("TV-13: v3 scenes are stored and served without names; unreferenced scenes omitted; Wi-Fi scene options stripped", async () => {
  const env = makeEnv();
  const body = {
    schemaVersion: 3,
    updatedAt: 1765000000000,
    lang: "pl",
    slides: [],
    qrCards: [],
    scenes: [
      { id: "hall", name: "Hall near Ivan's desk", type: "map_promo" },
      { id: "live", name: "Secret scene", type: "stream", options: { streamUrl: "https://www.twitch.tv/vade_club?ref=promo", muted: true, ip: "192.0.2.7" } },
      { id: "note", name: "x", type: "announcement", options: { title: "T".repeat(500), body: "<b>hi</b>", severity: "urgent" } },
      { id: "wifi-ann", name: "wifi", type: "announcement", options: { title: "Guest Wi-Fi", body: "WIFI:T:WPA;S:VADE;P:SecretPass;;", severity: "warn" } },
      { id: "night", name: "x", type: "night", options: { dimOpacity: 7, slideTag: "NIGHT" } },
      { id: "unused-draft", name: "Internal draft", type: "announcement", options: { title: "Secret internal draft" } },
      { id: "future", name: "x", type: "future_unknown_scene" },
    ],
    screens: [
      { id: "lobby-1", name: "Фойє", sceneId: "live" },
      { id: "bar", name: "Bar 192.0.2.8", sceneId: "future" },
      { id: "desk", name: "Desk", sceneId: "note", schedule: [{ days: [5], from: "22:00", to: "06:00", sceneId: "night" }] },
      { id: "sofa", name: "Sofa", sceneId: "wifi-ann" },
    ],
  };
  const postRes = await tvConfigFn.onRequestPost(
    makeCtx(req("https://vade.club/api/tv-config", { method: "POST", token: env.ADMIN_TOKEN, body }), env)
  );
  assert.equal(postRes.status, 200);
  const stored = env.DB.getTvRaw();
  assert.ok(stored.length > 0);
  const getRes = await tvConfigFn.onRequestGet(makeCtx(req("https://vade.club/api/tv-config"), env));
  assert.equal(getRes.status, 200);
  const text = await getRes.text();
  for (const leak of [text, stored]) {
    for (const secret of ["Ivan", "Secret scene", "Фойє", "192.0.2.7", "192.0.2.8", '"name"', "SecretPass", "Secret internal draft"]) {
      assert.ok(!leak.includes(secret), `leaked ${secret}`);
    }
  }
  const got = JSON.parse(text);
  assert.deepEqual(
    got.scenes.map((s) => s.id),
    ["hall", "live", "note", "wifi-ann", "night"]
  );
  assert.deepEqual(got.scenes[1].options, { streamUrl: "https://www.twitch.tv/vade_club", muted: true });
  assert.ok(got.scenes[2].options.title.length <= 120);
  assert.equal(got.scenes[3].options.title, undefined);
  assert.equal(got.scenes[3].options.body, undefined);
  assert.equal(got.scenes[4].options.dimOpacity, 0.9);
  assert.equal(got.scenes[4].options.slideTag, "night");
  assert.deepEqual(got.screens, [
    { id: "lobby-1", sceneId: "live" },
    { id: "bar", sceneId: "hall" },
    { id: "desk", sceneId: "note", schedule: [{ days: [5], from: "22:00", to: "06:00", sceneId: "night" }] },
    { id: "sofa", sceneId: "wifi-ann" },
  ]);
});

test("TV-14/15: /api/tv-config sanitizes & clamps schedules, slide days/crop ranges, ticker, and seasonalTheme without screen names", async () => {
  const env = makeEnv();
  const richPost = await tvConfigFn.onRequestPost(
    makeCtx(
      req("https://vade.club/api/tv-config", {
        method: "POST",
        token: env.ADMIN_TOKEN,
        body: {
          schemaVersion: 3,
          seasonalTheme: "snow",
          ticker: { enabled: true, speed: 500, text: { pl: "  Promocja!  ", uk: "  Акція  " } },
          slides: [
            {
              id: "crop-slide",
              imageDataUrl: TV_PNG,
              mode: "image_only",
              focusX: -15,
              focusY: 200,
              zoom: 3.4,
              days: [6, 1, 9, 1],
              timeFrom: "9:05",
              timeTo: "22:00",
            },
          ],
          scenes: [{ id: "main", name: "Secret Main", type: "map_promo", options: { largeCounters: true } }],
          screens: [
            {
              id: "lobby-1",
              name: "Secret Lobby",
              sceneId: "main",
              seasonalTheme: "halloween",
              schedule: [{ days: [5, 6], from: "22:00", to: "06:00", sceneId: "main" }],
            },
          ],
        },
      }),
      env
    )
  );
  assert.equal(richPost.status, 200);
  const richGet = await tvConfigFn.onRequestGet(makeCtx(req("https://vade.club/api/tv-config"), env));
  assert.equal(richGet.status, 200);
  const richText = await richGet.text();
  assert.ok(!richText.includes("Secret Lobby"));
  assert.ok(!richText.includes("Secret Main"));
  const richJson = JSON.parse(richText);
  assert.equal(richJson.seasonalTheme, "snow");
  assert.deepEqual(richJson.ticker, { enabled: true, speed: 200, text: { pl: "Promocja!", ua: "Акція" } });
  assert.equal(richJson.slides[0].focusX, 0);
  assert.equal(richJson.slides[0].focusY, 100);
  assert.equal(richJson.slides[0].zoom, 2);
  assert.deepEqual(richJson.slides[0].days, [1, 6]);
  assert.equal(richJson.slides[0].timeFrom, "09:05");
  assert.equal(richJson.slides[0].timeTo, "22:00");
  assert.equal(richJson.scenes[0].options.largeCounters, true);
  assert.equal(richJson.screens[0].name, undefined);
  assert.equal(richJson.screens[0].seasonalTheme, "halloween");
  assert.deepEqual(richJson.screens[0].schedule, [{ days: [5, 6], from: "22:00", to: "06:00", sceneId: "main" }]);
});

test("wrangler.toml defines [vars] LEGACY_TOKENS as string without secrets or long hex tokens", () => {
  const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const rawToml = readFileSync(resolve(rootDir, "wrangler.toml"), "utf8");
  const codeLines = rawToml
    .split(/\r?\n/)
    .map((line) => line.replace(/#.*$/, "").trim())
    .filter(Boolean);

  assert.ok(codeLines.includes('name = "vade-cyber-club"'));
  assert.ok(codeLines.includes('pages_build_output_dir = "vade"'));
  assert.ok(codeLines.includes('compatibility_date = "2026-09-01"'));
  assert.ok(codeLines.includes("[[d1_databases]]"));
  assert.ok(codeLines.includes('database_id = "b0d312fe-8b9b-4e8f-a97f-c8a2fe2875d2"'));

  const varsIdx = codeLines.indexOf("[vars]");
  const d1Idx = codeLines.indexOf("[[d1_databases]]");
  assert.ok(varsIdx > d1Idx, "[vars] має бути окремою секцією після [[d1_databases]]");

  const varsSection = codeLines.slice(varsIdx + 1).join("\n");
  assert.match(varsSection, /^LEGACY_TOKENS\s*=\s*"(?:true|false)"$/m);
  assert.doesNotMatch(varsSection, /^LEGACY_TOKENS\s*=\s*(?:true|false)\s*$/m);

  for (const line of codeLines) {
    assert.doesNotMatch(
      line,
      /^(?:AGENT_TOKEN|VADE_TOKEN|AGENT_MASTER|ADMIN_TOKEN|BOOKING_ADMIN_TOKEN|TURNSTILE_SECRET(?:_KEY)?)\s*=/i,
      `wrangler.toml не повинен містити секретний ключ: ${line}`
    );
    assert.doesNotMatch(line, /\b[0-9a-fA-F]{32,}\b/, `wrangler.toml не повинен містити hex-рядок, схожий на токен: ${line}`);
  }
});

test("POST /api/club-status supports reserved status + reservedFrom without leaking notes, counts reserved separately, and safely ignores unknown status", async () => {
  const env = makeEnv();
  const reservedFrom = "2026-12-05T18:00:00.000Z";
  const res = await clubStatusFn.onRequestPost(
    makeCtx(
      req("https://vade.club/api/club-status", {
        method: "POST",
        token: env.VADE_TOKEN,
        body: {
          updatedAt: new Date().toISOString(),
          pcs: [
            { id: 1, zone: "Regular", status: "reserved", reservedFrom, note: "SECRET_VIP_CLIENT" },
            { id: 2, zone: "Regular", status: "free" },
            { id: 3, zone: "Regular", status: "unknown_future_state" },
          ],
        },
      }),
      env
    )
  );
  assert.equal(res.status, 200);
  const posted = await res.json();
  // PC 3 with unknown status was safely skipped without crashing
  assert.equal(posted.pcs, 2);

  const statusRes = await statusFn.onRequestGet(makeCtx(req("https://vade.club/api/status"), env));
  assert.equal(statusRes.status, 200);
  const statusJson = await statusRes.json();
  assert.equal(statusJson.reserved, 1);
  assert.equal(statusJson.free, 1);
  assert.equal(statusJson.total, 2);

  const pc1 = statusJson.pcs.find((p) => p.id === "vade:1");
  assert.equal(pc1.state, "reserved");
  assert.equal(pc1.since, Math.floor(Date.parse(reservedFrom) / 1000));
  assert.equal(JSON.stringify(statusJson).includes("SECRET_VIP_CLIENT"), false);
});
