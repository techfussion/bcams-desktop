/**
 * BCAMS Desktop — Diagnostics Repository (C2.3)
 *
 * Persists internal queue and sync diagnostics for forensic investigation
 * and administrative inspection.
 */

const crypto = require('crypto');

/**
 * Inserts a diagnostic record into queue_diagnostics.
 * @param {import('better-sqlite3-multiple-ciphers').Database} db
 * @param {string} component
 * @param {'INFO'|'WARN'|'ERROR'} level
 * @param {string} message
 * @param {any} [metadata]
 */
function logDiagnostic(db, component, level, message, metadata = null) {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const metaStr = metadata ? (typeof metadata === 'string' ? metadata : JSON.stringify(metadata)) : null;

  db.prepare(`
    INSERT INTO queue_diagnostics (id, component, level, message, metadata, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(id, component, level, message, metaStr, now);
}

/**
 * Retrieves the most recent diagnostic records.
 * @param {import('better-sqlite3-multiple-ciphers').Database} db
 * @param {number} [limit=100]
 * @returns {any[]}
 */
function getRecentDiagnostics(db, limit = 100) {
  return db
    .prepare(`
      SELECT * FROM queue_diagnostics
      ORDER BY created_at DESC
      LIMIT ?
    `)
    .all(limit);
}

module.exports = {
  logDiagnostic,
  getRecentDiagnostics,
};

