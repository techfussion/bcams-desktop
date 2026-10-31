/**
 * BCAMS Desktop — Outbox Repository (C2.3 / SR-031)
 *
 * Manages outbox event persistence and device hash-chain state.
 * All mutations execute against the main process's encrypted SQLite database.
 */

/**
 * Saves or updates an event in the outbox.
 * @param {import('better-sqlite3-multiple-ciphers').Database} db
 * @param {object} event
 */
function saveEvent(db, event) {
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO outbox_events (
      id, sequence_number, event_type, aggregate_id, payload,
      previous_hash, hash, signature, state, retry_count,
      error_message, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      state = excluded.state,
      retry_count = excluded.retry_count,
      error_message = excluded.error_message,
      updated_at = excluded.updated_at
  `).run(
    event.id,
    event.sequenceNumber || event.sequence_number,
    event.eventType || event.event_type,
    event.aggregateId || event.aggregate_id || null,
    typeof event.payload === 'string' ? event.payload : JSON.stringify(event.payload),
    event.previousHash || event.previous_hash,
    event.hash,
    event.signature,
    event.state || 'pending',
    event.retryCount || event.retry_count || 0,
    event.errorMessage || event.error_message || null,
    event.createdAt || event.created_at || now,
    now
  );
}

/**
 * Retrieves pending events ordered by sequence number.
 * @param {import('better-sqlite3-multiple-ciphers').Database} db
 * @param {number} [limit=50]
 * @returns {any[]}
 */
function getPendingEvents(db, limit = 50) {
  return db
    .prepare(`
      SELECT * FROM outbox_events
      WHERE state = 'pending'
      ORDER BY sequence_number ASC
      LIMIT ?
    `)
    .all(limit);
}

/**
 * Updates the state and optional error message of an outbox event.
 * @param {import('better-sqlite3-multiple-ciphers').Database} db
 * @param {string} id
 * @param {'pending'|'sending'|'acknowledged'|'rejected'|'quarantined'} state
 * @param {string} [errorMessage]
 */
function markEventState(db, id, state, errorMessage = null) {
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE outbox_events
    SET state = ?, error_message = ?, updated_at = ?
    WHERE id = ?
  `).run(state, errorMessage, now, id);
}

/**
 * Deletes an event after server acknowledgement per RFC 8785 / C2.2 contract.
 * @param {import('better-sqlite3-multiple-ciphers').Database} db
 * @param {string} id
 */
function deleteAcknowledged(db, id) {
  db.prepare('DELETE FROM outbox_events WHERE id = ? AND state = ?').run(id, 'acknowledged');
}

/**
 * Retrieves diagnostic counts by state across the outbox.
 * @param {import('better-sqlite3-multiple-ciphers').Database} db
 * @returns {{ pending: number, sending: number, acknowledged: number, rejected: number, quarantined: number }}
 */
function getOutboxDiagnostics(db) {
  const rows = db
    .prepare('SELECT state, COUNT(*) as count FROM outbox_events GROUP BY state')
    .all();

  const result = {
    pending: 0,
    sending: 0,
    acknowledged: 0,
    rejected: 0,
    quarantined: 0,
  };

  for (const row of rows) {
    if (result[row.state] !== undefined) {
      result[row.state] = Number(row.count);
    }
  }

  return result;
}

/**
 * Retrieves the device hash-chain state.
 * @param {import('better-sqlite3-multiple-ciphers').Database} db
 * @param {string} deviceId
 * @returns {{ device_id: string, last_sequence_number: number, last_hash: string, updated_at: string } | null}
 */
function getHashChainState(db, deviceId) {
  return db
    .prepare('SELECT * FROM hash_chain_state WHERE device_id = ?')
    .get(deviceId) || null;
}

/**
 * Updates or initializes the device hash-chain state.
 * @param {import('better-sqlite3-multiple-ciphers').Database} db
 * @param {string} deviceId
 * @param {number} sequenceNumber
 * @param {string} hash
 */
function updateHashChainState(db, deviceId, sequenceNumber, hash) {
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO hash_chain_state (device_id, last_sequence_number, last_hash, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(device_id) DO UPDATE SET
      last_sequence_number = excluded.last_sequence_number,
      last_hash = excluded.last_hash,
      updated_at = excluded.updated_at
  `).run(deviceId, sequenceNumber, hash, now);
}

/**
 * Re-baselines the local hash chain after database recovery/loss (Requirement 13).
 * @param {import('better-sqlite3-multiple-ciphers').Database} db
 * @param {string} deviceId
 * @param {number} serverLastSequence
 * @param {string} serverLastHash
 */
function rebaselineHashChain(db, deviceId, serverLastSequence, serverLastHash) {
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO hash_chain_state (device_id, last_sequence_number, last_hash, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(device_id) DO UPDATE SET
      last_sequence_number = excluded.last_sequence_number,
      last_hash = excluded.last_hash,
      updated_at = excluded.updated_at
  `).run(deviceId, serverLastSequence, serverLastHash, now);
}

module.exports = {
  saveEvent,
  getPendingEvents,
  markEventState,
  deleteAcknowledged,
  getOutboxDiagnostics,
  getHashChainState,
  updateHashChainState,
  rebaselineHashChain,
};

