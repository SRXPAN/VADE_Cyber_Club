// Спільний санітайзер (згенерований з @vade/protocol) та D1-хелпери для /api/site-content, /api/site-content/versions і /api/site-content/rollback.

import {
  SITE_CONTENT_SCHEMA_VERSION,
  SUPPORTED_SITE_CONTENT_SCHEMA_VERSIONS,
  MAX_SITE_CONTENT_BYTES,
  MAX_SITE_CONTENT_VERSIONS,
  ALLOWED_CONTENT_KEYS,
  sanitizeHttpsUrl,
  cleanVersionNote,
  validateSiteContentPayload,
  sanitizeSiteContent,
} from "./site-content-schema.js";

export {
  SITE_CONTENT_SCHEMA_VERSION,
  SUPPORTED_SITE_CONTENT_SCHEMA_VERSIONS,
  MAX_SITE_CONTENT_BYTES,
  MAX_SITE_CONTENT_VERSIONS,
  ALLOWED_CONTENT_KEYS,
  sanitizeHttpsUrl,
  cleanVersionNote,
  validateSiteContentPayload,
  sanitizeSiteContent,
};

const schemaReadyDbs = new WeakSet();
export async function ensureSiteContentSchema(db) {
  if (schemaReadyDbs.has(db)) return;
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS site_content (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      )`
    )
    .run();
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS site_content_versions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        note TEXT NOT NULL DEFAULT ''
      )`
    )
    .run();
  schemaReadyDbs.add(db);
}

export async function commitSiteContent(db, cleanDoc, note = "") {
  const serialized = JSON.stringify(cleanDoc);
  const totalBytes = new TextEncoder().encode(serialized).byteLength;
  if (totalBytes > MAX_SITE_CONTENT_BYTES) {
    return { ok: false, status: 413, code: "payload_too_large", message: "Payload too large" };
  }

  const now = Date.now();
  const safeNote = cleanVersionNote(note);

  await ensureSiteContentSchema(db);
  await db.batch([
    db
      .prepare(
        `INSERT INTO site_content (id, json, updated_at) VALUES (1, ?1, ?2)
         ON CONFLICT(id) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at`
      )
      .bind(serialized, now),
    db
      .prepare(`INSERT INTO site_content_versions (json, created_at, note) VALUES (?1, ?2, ?3)`)
      .bind(serialized, now, safeNote),
    db
      .prepare(
        `DELETE FROM site_content_versions
         WHERE id NOT IN (SELECT id FROM site_content_versions ORDER BY id DESC LIMIT ?1)`
      )
      .bind(MAX_SITE_CONTENT_VERSIONS),
  ]);

  return { ok: true, updatedAt: now, bytes: totalBytes };
}
