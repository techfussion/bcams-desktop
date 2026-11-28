/**
 * BCAMS Desktop — Outbox Repository
 *
 * Manages outbox event persistence and device hash-chain state.
 * All mutations execute against the main process's encrypted SQLite database.
 */

const crypto = require('crypto');
const { canonicalJson } = require('../../device/device-key-manager');

function stripSignatureAndProbe(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  const cleaned = {};
  for (const [k, v] of Object.entries(obj)) {
    if (k !== 'signature' && k !== 'probe' && v !== undefined) cleaned[k] = v;
  }
  return cleaned;
}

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
      error_message, created_at, updated_at, source_device_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      state = excluded.state,
      retry_count = excluded.retry_count,
      error_message = excluded.error_message,
      updated_at = excluded.updated_at,
      source_device_id = COALESCE(outbox_events.source_device_id, excluded.source_device_id)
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
    now,
    event.sourceDeviceId || event.source_device_id || null
  );
}

/**
 * Retrieves pending events ordered by sequence number.
 * @param {import('better-sqlite3-multiple-ciphers').Database} db
 * @param {number} [limit=50]
 * @returns {any[]}
 */
function getPendingEvents(db, limit = 50, activeDeviceId = null) {
  if (activeDeviceId) {
    return db
      .prepare(`
        SELECT * FROM outbox_events
        WHERE state = 'pending'
          AND (source_device_id IS NULL OR source_device_id = ?)
        ORDER BY sequence_number ASC
        LIMIT ?
      `)
      .all(activeDeviceId, limit);
  }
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
 * Deletes an event after server acknowledgement.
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
function getOutboxDiagnostics(db, activeDeviceId = null) {
  let activeSql = 'SELECT state, COUNT(*) as count FROM outbox_events GROUP BY state';
  let rows;
  if (activeDeviceId) {
    rows = db
      .prepare(
        'SELECT state, COUNT(*) as count FROM outbox_events WHERE source_device_id IS NULL OR source_device_id = ? GROUP BY state',
      )
      .all(activeDeviceId);
  } else {
    rows = db.prepare(activeSql).all();
  }

  const result = {
    pending: 0,
    sending: 0,
    acknowledged: 0,
    rejected: 0,
    quarantined: 0,
    orphanedPending: 0,
  };

  for (const row of rows) {
    if (result[row.state] !== undefined) {
      result[row.state] = Number(row.count);
    }
  }

  const oldestRow = activeDeviceId
    ? db
        .prepare(
          "SELECT MIN(created_at) AS oldest_pending_at FROM outbox_events WHERE state IN ('pending', 'sending') AND (source_device_id IS NULL OR source_device_id = ?)",
        )
        .get(activeDeviceId)
    : db
        .prepare("SELECT MIN(created_at) AS oldest_pending_at FROM outbox_events WHERE state IN ('pending', 'sending')")
        .get();
  result.oldestPendingAt = oldestRow?.oldest_pending_at || null;

  if (activeDeviceId) {
    const orphanRow = db
      .prepare(
        "SELECT COUNT(*) AS count FROM outbox_events WHERE state IN ('pending', 'sending') AND source_device_id IS NOT NULL AND source_device_id != ?",
      )
      .get(activeDeviceId);
    result.orphanedPending = Number(orphanRow?.count || 0);
  }

  return result;
}

/**
 * Counts unsynced (pending or sending) outbox events preserved in SQLite.
 * Optionally scopes to a specific device_id or counts all devices.
 */
function countUnsyncedEvents(db, deviceId = null) {
  if (!db) return 0;
  if (deviceId) {
    const row = db
      .prepare(
        "SELECT COUNT(*) AS cnt FROM outbox_events WHERE state IN ('pending', 'sending') AND (source_device_id IS NULL OR source_device_id = ?)",
      )
      .get(deviceId);
    return Number(row?.cnt || 0);
  }
  const row = db
    .prepare("SELECT COUNT(*) AS cnt FROM outbox_events WHERE state IN ('pending', 'sending')")
    .get();
  return Number(row?.cnt || 0);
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
 * Re-baselines the local hash chain after database recovery/loss.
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

/**
 * Atomically reads chain tip, assigns sequence number, signs canonical payload,
 * computes event hash, and writes event and updated chain state inside a single immediate write transaction.
 *
 * @param {import('better-sqlite3-multiple-ciphers').Database|any} dbOrEncDb
 * @param {object} params
 * @param {string} params.deviceId
 * @param {string} params.eventType
 * @param {string} [params.aggregateId]
 * @param {object|string} params.payload
 * @param {(canonicalSigningPayload: string) => Promise<string> | string} params.signer
 * @param {import('../async-mutex').AsyncMutex} [customMutex]
 * @returns {Promise<object>} The appended event
 */
async function appendOutboxEventTransaction(dbOrEncDb, params, customMutex = null) {
  const encDb = (dbOrEncDb && typeof dbOrEncDb.getRawDb === 'function') ? dbOrEncDb : null;
  const rawDb = encDb ? encDb.getRawDb() : dbOrEncDb;
  const mutex = customMutex || (encDb && typeof encDb.getMutex === 'function' ? encDb.getMutex() : null);

  const runInsideTx = async () => {
    rawDb.prepare('BEGIN IMMEDIATE').run();
    try {
      // 1. Read chain tip inside transaction
      const chainState = getHashChainState(rawDb, params.deviceId);
      const lastSeq = chainState ? Number(chainState.last_sequence_number) : 0;
      const prevHash = chainState ? chainState.last_hash : '0'.repeat(64);

      const nextSeq = lastSeq + 1;
      const eventId = params.id || crypto.randomUUID();
      const now = params.createdAt || new Date().toISOString();

      let signature;
      let hash;
      let persistedPayloadStr;
      let dtoEnvelope = null;

      if (params.wireEnvelope && typeof params.wireEnvelope === 'object') {
        const dtoBody = stripSignatureAndProbe({
          eventId,
          eventType: params.eventType,
          deviceSequenceNumber: nextSeq,
          previousEventHash: prevHash,
          claimedTime: now,
          ...params.wireEnvelope,
        });
        const canonicalSigningStr = canonicalJson(dtoBody);
        signature = await params.signer(canonicalSigningStr);

        dtoEnvelope = {
          ...dtoBody,
          ...(params.wireEnvelope.probe !== undefined ? { probe: params.wireEnvelope.probe } : {}),
          signature,
        };
        const envelopeCanonicalStr = canonicalJson(dtoEnvelope);
        hash = crypto.createHash('sha256').update(envelopeCanonicalStr, 'utf8').digest('hex');
        const fullPayloadObj =
          params.payload && typeof params.payload === 'object'
            ? { ...params.payload, wireEnvelope: dtoEnvelope }
            : { wireEnvelope: dtoEnvelope };
        persistedPayloadStr = JSON.stringify(fullPayloadObj);
      } else {
        // Canonical payload to sign: binds sequenceNumber, previousHash, deviceId, eventType, aggregateId, payload
        const payloadObj = typeof params.payload === 'string' ? JSON.parse(params.payload) : params.payload;
        const canonicalSigningObj = {
          aggregateId: params.aggregateId || null,
          deviceId: params.deviceId,
          eventType: params.eventType,
          payload: payloadObj,
          previousHash: prevHash,
          sequenceNumber: nextSeq,
        };

        // RFC 8785 canonical JSON formatting (keys sorted by UTF-16 code units)
        const sortedKeys = Object.keys(canonicalSigningObj).sort();
        const pairs = [];
        for (const k of sortedKeys) {
          pairs.push(`${JSON.stringify(k)}:${JSON.stringify(canonicalSigningObj[k])}`);
        }
        const canonicalSigningStr = `{${pairs.join(',')}}`;

        // 2. Sign canonical payload
        signature = await params.signer(canonicalSigningStr);

        // 3. Compute SHA-256 event hash
        const envelopeToHash = {
          ...canonicalSigningObj,
          createdAt: now,
          id: eventId,
          signature,
        };
        const envelopeSortedKeys = Object.keys(envelopeToHash).sort();
        const envPairs = [];
        for (const k of envelopeSortedKeys) {
          envPairs.push(`${JSON.stringify(k)}:${JSON.stringify(envelopeToHash[k])}`);
        }
        const envelopeCanonicalStr = `{${envPairs.join(',')}}`;
        hash = crypto.createHash('sha256').update(envelopeCanonicalStr, 'utf8').digest('hex');
        persistedPayloadStr = typeof params.payload === 'string' ? params.payload : JSON.stringify(params.payload);
      }

      const eventRecord = {
        id: eventId,
        sequence_number: nextSeq,
        event_type: params.eventType,
        aggregate_id: params.aggregateId || null,
        payload: persistedPayloadStr,
        previous_hash: prevHash,
        hash,
        signature,
        state: 'pending',
        retry_count: 0,
        error_message: null,
        created_at: now,
        updated_at: now,
        source_device_id: params.deviceId,
        ...(dtoEnvelope ? { envelope: dtoEnvelope } : {}),
      };

      // 4. Save event and update hash chain inside transaction
      saveEvent(rawDb, eventRecord);
      updateHashChainState(rawDb, params.deviceId, nextSeq, hash);

      rawDb.prepare('COMMIT').run();
      return eventRecord;
    } catch (err) {
      try {
        rawDb.prepare('ROLLBACK').run();
      } catch { }
      throw err;
    }
  };

  if (mutex) {
    return mutex.runExclusive(runInsideTx);
  }
  return runInsideTx();
}

module.exports = {
  saveEvent,
  getPendingEvents,
  markEventState,
  deleteAcknowledged,
  getOutboxDiagnostics,
  countUnsyncedEvents,
  getHashChainState,
  updateHashChainState,
  rebaselineHashChain,
  appendOutboxEventTransaction,
};

