// GET /api/status — стан усіх ПК для сайту.
// Публічний запит без Authorization кешується на edge і не містить seen/detail.
// Із валідним Authorization (ADMIN_TOKEN, VADE_TOKEN, або AGENT_TOKEN коли LEGACY_TOKENS === "true")
// повертає також detail і seen із Cache-Control: no-store.

import {
  ensureSchema,
  json,
  errorJson,
  dbUnavailable,
  authErrorResponse,
  nowSec,
  offlineAfter,
  VADE_PREFIX,
  matchEdgeCache,
  putEdgeCache,
  runBackground,
} from "../_lib/pcs.js";
import { verifyStatusDetailAuth } from "../_lib/auth.js";

// «PC 2» перед «PC 10»
const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

export async function onRequestGet(ctx) {
  const { request, env } = ctx;
  if (!env.DB) return dbUnavailable();

  const hasAuthHeader = Boolean((request.headers.get("Authorization") || "").trim());
  let admin = false;
  if (hasAuthHeader) {
    const auth = await verifyStatusDetailAuth(request, env);
    if (!auth.ok) return authErrorResponse(auth);
    admin = true;
  } else {
    const cached = await matchEdgeCache(request, "/api/status");
    if (cached) return cached;
  }

  const db = env.DB;
  let rows;
  let source;
  try {
    await ensureSchema(db);
    [rows, source] = await db.batch([
      db.prepare("SELECT id, name, zone, pos, state, since, seen, detail FROM pcs"),
      db.prepare("SELECT seen, ttl FROM vade_source WHERE k = 'vade'"),
    ]);
  } catch {
    return dbUnavailable();
  }
  const results = rows.results || [];
  const vade = source.results?.[0];

  const now = nowSec();
  const limit = offlineAfter(env);
  // ПК від Vade Launcher свіжі, поки свіжий сам Vade Launcher (він шле весь клуб разом, heartbeat раз на 10 хв)
  const vadeFresh = !!vade && now - vade.seen <= vade.ttl;
  const counts = { free: 0, busy: 0, reserved: 0, maintenance: 0, offline: 0 };

  const pcs = results
    .map((row) => {
      const fromVade = row.id.startsWith(VADE_PREFIX);
      const seen = fromVade && vade ? vade.seen : row.seen;
      const stale = fromVade ? !vadeFresh : now - row.seen > limit;
      const state = stale ? "offline" : row.state;
      counts[state] = (counts[state] || 0) + 1;
      const pc = {
        id: row.id,
        name: row.name,
        zone: row.zone,
        pos: row.pos,
        state,
        since: stale ? seen : row.since,
      };
      if (admin) Object.assign(pc, { seen, detail: row.detail });
      return pc;
    })
    .sort((a, b) => a.pos - b.pos || collator.compare(a.name, b.name));

  const response = json(
    { updated: now, ...counts, total: pcs.length, pcs },
    200,
    { "Cache-Control": admin ? "no-store" : "public, max-age=10" }
  );

  if (!admin) {
    runBackground(ctx, putEdgeCache(request, "/api/status", response.clone()));
  }

  return response;
}

export function onRequest() {
  return errorJson("method_not_allowed", "Method not allowed", 405, { Allow: "GET" });
}
