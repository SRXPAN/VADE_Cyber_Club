import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

import { resetAuthRateLimitForTests } from "../functions/_lib/auth.js";
import * as apiMediaFn from "../functions/api/media.js";
import * as apiMediaKeyFn from "../functions/api/media/[key].js";
import * as publicMediaFn from "../functions/media/[key].js";

function createMockR2Bucket() {
  const store = new Map();
  let putCalls = 0;

  return {
    get putCalls() {
      return putCalls;
    },
    async head(key) {
      const entry = store.get(key);
      if (!entry) return null;
      return {
        key,
        size: entry.bytes.byteLength,
        uploaded: entry.uploaded,
        httpEtag: entry.etag,
        httpMetadata: entry.httpMetadata,
        customMetadata: entry.customMetadata,
      };
    },
    async get(key, opts = {}) {
      const entry = store.get(key);
      if (!entry) return null;
      let slice = entry.bytes;
      if (opts.range && typeof opts.range.offset === "number") {
        const start = opts.range.offset;
        const len = typeof opts.range.length === "number" ? opts.range.length : entry.bytes.byteLength - start;
        slice = entry.bytes.subarray(start, start + len);
      }
      return {
        key,
        size: entry.bytes.byteLength,
        uploaded: entry.uploaded,
        httpEtag: entry.etag,
        httpMetadata: entry.httpMetadata,
        customMetadata: entry.customMetadata,
        body: slice,
      };
    },
    async put(key, value, opts = {}) {
      putCalls += 1;
      const bytes = value instanceof Uint8Array ? new Uint8Array(value) : new Uint8Array(value);
      const etag = `"${createHash("md5").update(bytes).digest("hex")}"`;
      const record = {
        key,
        bytes,
        uploaded: new Date("2026-12-05T12:00:00.000Z"),
        etag,
        httpMetadata: opts.httpMetadata || {},
        customMetadata: opts.customMetadata || {},
      };
      store.set(key, record);
      return {
        key,
        size: bytes.byteLength,
        uploaded: record.uploaded,
        httpEtag: etag,
        httpMetadata: record.httpMetadata,
        customMetadata: record.customMetadata,
      };
    },
    async delete(key) {
      store.delete(key);
    },
    async list({ limit = 1000 } = {}) {
      const objects = Array.from(store.values())
        .slice(0, limit)
        .map((e) => ({
          key: e.key,
          size: e.bytes.byteLength,
          uploaded: e.uploaded,
          httpEtag: e.etag,
          httpMetadata: e.httpMetadata,
          customMetadata: e.customMetadata,
        }));
      return { objects, truncated: false };
    },
  };
}

function makeEnv(overrides = {}) {
  return {
    MEDIA: createMockR2Bucket(),
    ADMIN_TOKEN: "TEST-admin-token",
    VADE_TOKEN: "TEST-vade-launcher-token",
    AGENT_TOKEN: "TEST-agent-token",
    ...overrides,
  };
}

function makeCtx(request, env, params = {}) {
  const pending = [];
  return {
    request,
    env,
    params,
    waitUntil(p) {
      pending.push(Promise.resolve(p));
    },
    async flush() {
      await Promise.all(pending);
    },
  };
}

const PNG_BYTES = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64"
);
const WEBP_BYTES = Buffer.from([
  0x52, 0x49, 0x46, 0x46, 0x1a, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
]);
const MP4_BYTES = (() => {
  const b = Buffer.alloc(32);
  b.writeUInt32BE(24, 0);
  b.write("ftypisom", 4, "ascii");
  b.write("testpayload", 20, "ascii");
  return b;
})();

test.beforeEach(() => {
  resetAuthRateLimitForTests();
});

test("R2 /api/media requires Bearer admin auth and returns 503 when MEDIA binding missing", async () => {
  const env = makeEnv();
  const unauthGet = await apiMediaFn.onRequestGet(makeCtx(new Request("https://vade.club/api/media"), env));
  assert.equal(unauthGet.status, 401);

  const agentPost = await apiMediaFn.onRequestPost(
    makeCtx(
      new Request("https://vade.club/api/media", {
        method: "POST",
        headers: { Authorization: `Bearer ${env.AGENT_TOKEN}` },
        body: PNG_BYTES,
      }),
      env
    )
  );
  assert.equal(agentPost.status, 403);

  const noBinding = await apiMediaFn.onRequestGet(
    makeCtx(
      new Request("https://vade.club/api/media", { headers: { Authorization: `Bearer ${env.VADE_TOKEN}` } }),
      makeEnv({ MEDIA: undefined })
    )
  );
  assert.equal(noBinding.status, 503);
});

test("R2 POST /api/media validates signatures & size limits, deduplicates by sha256, serves immutable /media/<key> with Range, and deletes", async () => {
  const env = makeEnv();

  // 1. Reject spoofed SVG (415)
  const badSvg = await apiMediaFn.onRequestPost(
    makeCtx(
      new Request("https://vade.club/api/media", {
        method: "POST",
        headers: { Authorization: `Bearer ${env.VADE_TOKEN}`, "Content-Type": "image/png" },
        body: '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
      }),
      env
    )
  );
  assert.equal(badSvg.status, 415);

  // 2. Reject image > 2 MB (413)
  const bigPng = Buffer.alloc(2 * 1024 * 1024 + 50);
  PNG_BYTES.copy(bigPng, 0);
  const tooBigImg = await apiMediaFn.onRequestPost(
    makeCtx(
      new Request("https://vade.club/api/media", {
        method: "POST",
        headers: { Authorization: `Bearer ${env.VADE_TOKEN}` },
        body: bigPng,
      }),
      env
    )
  );
  assert.equal(tooBigImg.status, 413);

  // 3. Reject video > 30 MB via Content-Length (413)
  const tooBigVid = await apiMediaFn.onRequestPost(
    makeCtx(
      new Request("https://vade.club/api/media", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.VADE_TOKEN}`,
          "Content-Length": String(31 * 1024 * 1024),
        },
        body: MP4_BYTES,
      }),
      env
    )
  );
  assert.equal(tooBigVid.status, 413);

  // 4. Upload valid WebP -> 201 + sha256 prefix key; duplicate upload -> 200 deduplicated without extra R2 put
  const expectedKey = `${createHash("sha256").update(WEBP_BYTES).digest("hex").slice(0, 24)}.webp`;
  const up1 = await apiMediaFn.onRequestPost(
    makeCtx(
      new Request("https://vade.club/api/media", {
        method: "POST",
        headers: { Authorization: `Bearer ${env.VADE_TOKEN}` },
        body: WEBP_BYTES,
      }),
      env
    )
  );
  assert.equal(up1.status, 201);
  const up1Json = await up1.json();
  assert.equal(up1Json.deduplicated, false);
  assert.equal(up1Json.item.key, expectedKey);
  assert.equal(up1Json.item.url, `/media/${expectedKey}`);
  assert.equal(env.MEDIA.putCalls, 1);

  const up2 = await apiMediaFn.onRequestPost(
    makeCtx(
      new Request("https://vade.club/api/media", {
        method: "POST",
        headers: { Authorization: `Bearer ${env.VADE_TOKEN}` },
        body: WEBP_BYTES,
      }),
      env
    )
  );
  assert.equal(up2.status, 200);
  assert.equal((await up2.json()).deduplicated, true);
  assert.equal(env.MEDIA.putCalls, 1);

  // 5. Multipart is not supported (the launcher sends a raw body) -> 415; raw MP4 upload works
  const form = new FormData();
  form.set("file", new Blob([MP4_BYTES], { type: "video/mp4" }), "promo.mp4");
  const putsBeforeMultipart = env.MEDIA.putCalls;
  const upMultipart = await apiMediaFn.onRequestPost(
    makeCtx(
      new Request("https://vade.club/api/media", {
        method: "POST",
        headers: { Authorization: `Bearer ${env.VADE_TOKEN}` },
        body: form,
      }),
      env
    )
  );
  assert.equal(upMultipart.status, 415);
  assert.equal(env.MEDIA.putCalls, putsBeforeMultipart);

  const upMp4 = await apiMediaFn.onRequestPost(
    makeCtx(
      new Request("https://vade.club/api/media", {
        method: "POST",
        headers: { Authorization: `Bearer ${env.VADE_TOKEN}`, "Content-Type": "video/mp4" },
        body: MP4_BYTES,
      }),
      env
    )
  );
  assert.equal(upMp4.status, 201);
  const mp4Json = await upMp4.json();
  assert.equal(mp4Json.item.kind, "video");
  assert.match(mp4Json.item.key, /^[a-f0-9]{24}\.mp4$/);

  // 6. GET /api/media lists both items
  const listRes = await apiMediaFn.onRequestGet(
    makeCtx(
      new Request("https://vade.club/api/media", { headers: { Authorization: `Bearer ${env.VADE_TOKEN}` } }),
      env
    )
  );
  assert.equal(listRes.status, 200);
  const listJson = await listRes.json();
  assert.equal(listJson.items.length, 2);

  // 7. Public GET /media/<key> serves immutable headers + Range 206 + rejects traversal
  const badKeyGet = await publicMediaFn.onRequestGet(
    makeCtx(new Request("https://vade.club/media/../secret"), env, { key: "../secret" })
  );
  assert.equal(badKeyGet.status, 400);

  const publicGet = await publicMediaFn.onRequestGet(
    makeCtx(new Request(`https://vade.club/media/${expectedKey}`), env, { key: expectedKey })
  );
  assert.equal(publicGet.status, 200);
  assert.equal(publicGet.headers.get("Cache-Control"), "public, max-age=31536000, immutable");
  assert.equal(publicGet.headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(publicGet.headers.get("Cross-Origin-Resource-Policy"), "same-origin");
  assert.deepEqual(Buffer.from(await publicGet.arrayBuffer()), WEBP_BYTES);

  const rangeGet = await publicMediaFn.onRequestGet(
    makeCtx(
      new Request(`https://vade.club/media/${mp4Json.item.key}`, { headers: { Range: "bytes=4-11" } }),
      env,
      { key: mp4Json.item.key }
    )
  );
  assert.equal(rangeGet.status, 206);
  assert.equal(rangeGet.headers.get("Content-Range"), `bytes 4-11/${MP4_BYTES.length}`);
  assert.equal(Buffer.from(await rangeGet.arrayBuffer()).toString("ascii"), "ftypisom");

  // 8. DELETE /api/media/<key> and subsequent 404
  const delRes = await apiMediaKeyFn.onRequestDelete(
    makeCtx(
      new Request(`https://vade.club/api/media/${expectedKey}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${env.VADE_TOKEN}` },
      }),
      env,
      { key: expectedKey }
    )
  );
  assert.equal(delRes.status, 200);
  const afterDelGet = await publicMediaFn.onRequestGet(
    makeCtx(new Request(`https://vade.club/media/${expectedKey}`), env, { key: expectedKey })
  );
  assert.equal(afterDelGet.status, 404);
});

// Потік, що віддає заголовок `head`, а далі нескінченні фрагменти по 64 КБ; рахує, скільки байтів у нього забрали.
function countingStream(head, chunkSize = 64 * 1024, maxBytes = 40 * 1024 * 1024) {
  const state = { pulled: 0, cancelled: false };
  let sentHead = false;
  const stream = new ReadableStream({
    pull(controller) {
      if (state.pulled >= maxBytes) {
        controller.close();
        return;
      }
      let chunk;
      if (!sentHead) {
        sentHead = true;
        chunk = new Uint8Array(chunkSize);
        chunk.set(head, 0);
      } else {
        chunk = new Uint8Array(chunkSize);
      }
      state.pulled += chunk.byteLength;
      controller.enqueue(chunk);
    },
    cancel() {
      state.cancelled = true;
    },
  });
  return { stream, state };
}

function streamUpload(env, stream, headers = {}) {
  return apiMediaFn.onRequestPost(
    makeCtx(
      new Request("https://vade.club/api/media", {
        method: "POST",
        headers: { Authorization: `Bearer ${env.VADE_TOKEN}`, "Content-Type": "application/octet-stream", ...headers },
        body: stream,
        duplex: "half",
      }),
      env
    )
  );
}

test("R2 POST /api/media applies the per-type limit while streaming: oversize image stops near 2 MB, unknown signature after the first chunk", async () => {
  const env = makeEnv();

  // Зображення без Content-Length: 413 після ~2 МБ, а не після 30 МБ.
  const img = countingStream(PNG_BYTES);
  const imgRes = await streamUpload(env, img.stream);
  assert.equal(imgRes.status, 413);
  assert.equal((await imgRes.json()).code, "payload_too_large");
  assert.ok(img.state.pulled <= 2 * 1024 * 1024 + 4 * 64 * 1024, `pulled ${img.state.pulled} bytes`);
  assert.ok(img.state.cancelled, "stream must be cancelled");
  assert.equal(env.MEDIA.putCalls, 0);

  // Content-Length більший за 2 МБ для зображення -> 413 одразу після першого фрагмента.
  const img2 = countingStream(PNG_BYTES);
  const img2Res = await streamUpload(env, img2.stream, { "Content-Length": String(5 * 1024 * 1024) });
  assert.equal(img2Res.status, 413);
  assert.ok(img2.state.pulled <= 4 * 64 * 1024, `pulled ${img2.state.pulled} bytes`);

  // Невідома сигнатура -> 415 після першого фрагмента.
  const junk = countingStream(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'>"));
  const junkRes = await streamUpload(env, junk.stream);
  assert.equal(junkRes.status, 415);
  assert.ok(junk.state.pulled <= 4 * 64 * 1024, `pulled ${junk.state.pulled} bytes`);
  assert.ok(junk.state.cancelled);

  // Відео в межах 30 МБ проходить потоком.
  const vid = countingStream(MP4_BYTES, 64 * 1024, 3 * 1024 * 1024);
  const vidRes = await streamUpload(env, vid.stream);
  assert.equal(vidRes.status, 201);
  const vidJson = await vidRes.json();
  assert.equal(vidJson.item.kind, "video");
  assert.equal(vidJson.item.size, 3 * 1024 * 1024);
});

// R2-подібний бакет лише для list(): курсор = зсув, сторінка = limit.
function createPagedListBucket(total) {
  const objects = Array.from({ length: total }, (_, i) => ({
    key: `${i.toString(16).padStart(24, "0")}.webp`,
    size: 100 + i,
    uploaded: new Date(Date.UTC(2026, 11, 1) + i * 1000),
    httpMetadata: { contentType: "image/webp" },
  }));
  const calls = [];
  return {
    calls,
    async list({ limit = 1000, cursor } = {}) {
      calls.push({ limit, cursor });
      const start = cursor ? Number(cursor.replace(/^c-/, "")) : 0;
      const page = objects.slice(start, start + limit);
      const next = start + page.length;
      return next < objects.length
        ? { objects: page, truncated: true, cursor: `c-${next}` }
        : { objects: page, truncated: false };
    },
  };
}

test("R2 GET /api/media paginates with R2 cursor (truncated + cursor, ?cursor= for the next page)", async () => {
  const bucket = createPagedListBucket(2300);
  const env = makeEnv({ MEDIA: bucket });
  const get = (qs = "") =>
    apiMediaFn.onRequestGet(
      makeCtx(new Request(`https://vade.club/api/media${qs}`, { headers: { Authorization: `Bearer ${env.VADE_TOKEN}` } }), env)
    );

  const seen = new Set();
  let qs = "";
  let pages = 0;
  while (true) {
    const res = await get(qs);
    assert.equal(res.status, 200);
    const body = await res.json();
    pages += 1;
    for (const item of body.items) seen.add(item.key);
    if (!body.truncated) {
      assert.equal(body.cursor, null);
      break;
    }
    assert.equal(typeof body.cursor, "string");
    assert.equal(body.items.length, 1000);
    qs = `?cursor=${encodeURIComponent(body.cursor)}`;
    assert.ok(pages < 10, "pagination must terminate");
  }
  assert.equal(pages, 3);
  assert.equal(seen.size, 2300);
  assert.deepEqual(bucket.calls.map((c) => c.cursor), [undefined, "c-1000", "c-2000"]);
  assert.ok(bucket.calls.every((c) => c.limit === 1000));

  // Некоректний курсор -> 400 без звернення до R2.
  const before = bucket.calls.length;
  const bad = await get(`?cursor=${encodeURIComponent("bad cursor\n")}`);
  assert.equal(bad.status, 400);
  const tooLong = await get(`?cursor=${"a".repeat(2000)}`);
  assert.equal(tooLong.status, 400);
  assert.equal(bucket.calls.length, before);
});
