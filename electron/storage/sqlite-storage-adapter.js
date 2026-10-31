/**
 * BCAMS Desktop — SQLite Storage Adapter (C2.3 / C2.7 / StoragePort)
 *
 * Implements the framework-agnostic StoragePort interface from @bcams/core
 * backed by the main process's encrypted SQLite database.
 *
 * Mappings:
 * - 'outbox': Maps directly onto SQLite table `outbox_events` (indexed on state, sequence_number)
 * - 'hash_chain_state': Maps directly onto SQLite table `hash_chain_state`
 * - General tables: Persisted into SQLite table `scoped_reference_data`
 */

const { AsyncMutex } = require('./async-mutex');

class StorageTransactionImpl {
  /**
   * @param {import('better-sqlite3-multiple-ciphers').Database} db
   */
  constructor(db) {
    this.db = db;
  }

  /**
   * @param {string} table
   * @param {string} key
   * @returns {Promise<any | null>}
   */
  async get(table, key) {
    if (table === 'outbox') {
      const row = this.db
        .prepare('SELECT * FROM outbox_events WHERE id = ?')
        .get(key);

      if (!row) return null;

      let payloadObj = {};
      try {
        payloadObj = typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload;
      } catch {
        payloadObj = {};
      }

      const envelope = {
        eventId: row.id,
        eventType: row.event_type,
        deviceSequenceNumber: Number(row.sequence_number),
        previousEventHash: row.previous_hash,
        claimedTime: row.created_at,
        monotonicMs: payloadObj.monotonicMs || 0,
        bootId: payloadObj.bootId || '',
        signature: row.signature,
        payload: payloadObj.payload !== undefined ? payloadObj.payload : payloadObj,
        ...payloadObj,
      };

      if (row.aggregate_id && !envelope.aggregateId) {
        envelope.aggregateId = row.aggregate_id;
      }
      if (row.aggregate_id && !envelope.sessionId && !envelope.staffId) {
        envelope.sessionId = row.aggregate_id;
      }

      return {
        id: row.id,
        envelope,
        status: row.state.toUpperCase(),
        attempts: Number(row.retry_count || 0),
        error: row.error_message || null,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      };
    }

    if (table === 'hash_chain_state') {
      const row = this.db
        .prepare('SELECT * FROM hash_chain_state WHERE device_id = ?')
        .get(key);

      if (!row) return null;
      return {
        deviceId: row.device_id,
        lastSequenceNumber: Number(row.last_sequence_number),
        lastHash: row.last_hash,
        updatedAt: row.updated_at,
      };
    }

    const row = this.db
      .prepare('SELECT data FROM scoped_reference_data WHERE collection_name = ? AND item_id = ?')
      .get(table, key);

    if (!row || !row.data) {
      return null;
    }
    return JSON.parse(row.data);
  }

  /**
   * @param {string} table
   * @param {string} key
   * @param {any} value
   * @returns {Promise<void>}
   */
  async put(table, key, value) {
    const now = new Date().toISOString();

    if (table === 'outbox') {
      const envelope = value.envelope || {};
      const id = value.id || envelope.eventId || key;
      const sequenceNumber = envelope.deviceSequenceNumber !== undefined
        ? envelope.deviceSequenceNumber
        : (value.sequenceNumber || 0);
      const eventType = envelope.eventType || value.eventType || 'ATTENDANCE';
      const aggregateId = envelope.sessionId || envelope.staffId || value.aggregateId || null;
      const payloadStr = JSON.stringify(envelope);
      const previousHash = envelope.previousEventHash || value.previousHash || '0'.repeat(64);
      const hash = envelope.hash || value.hash || '0'.repeat(64);
      const signature = envelope.signature || value.signature || '';
      const state = (value.status || value.state || 'pending').toLowerCase();
      const retryCount = value.attempts !== undefined ? value.attempts : (value.retryCount || 0);
      const errorMessage = value.error || value.errorMessage || null;
      const createdAt = value.createdAt || envelope.claimedTime || now;
      const updatedAt = value.updatedAt || now;

      this.db.prepare(`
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
        id,
        sequenceNumber,
        eventType,
        aggregateId,
        payloadStr,
        previousHash,
        hash,
        signature,
        state,
        retryCount,
        errorMessage,
        createdAt,
        updatedAt
      );
      return;
    }

    if (table === 'hash_chain_state') {
      const deviceId = key || value.deviceId || value.device_id;
      const seq = value.lastSequenceNumber !== undefined ? value.lastSequenceNumber : (value.last_sequence_number || 0);
      const lastHash = value.lastHash || value.last_hash || '0'.repeat(64);

      this.db.prepare(`
        INSERT INTO hash_chain_state (device_id, last_sequence_number, last_hash, updated_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(device_id) DO UPDATE SET
          last_sequence_number = excluded.last_sequence_number,
          last_hash = excluded.last_hash,
          updated_at = excluded.updated_at
      `).run(deviceId, seq, lastHash, now);
      return;
    }

    const serialized = JSON.stringify(value);
    const version = typeof value?.version === 'number' ? value.version : 1;

    this.db
      .prepare(`
        INSERT INTO scoped_reference_data (collection_name, item_id, data, version, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(collection_name, item_id) DO UPDATE SET
          data = excluded.data,
          version = excluded.version,
          updated_at = excluded.updated_at
      `)
      .run(table, key, serialized, version, now);
  }

  /**
   * @param {string} table
   * @param {string} key
   * @returns {Promise<void>}
   */
  async delete(table, key) {
    if (table === 'outbox') {
      this.db.prepare('DELETE FROM outbox_events WHERE id = ?').run(key);
      return;
    }

    if (table === 'hash_chain_state') {
      this.db.prepare('DELETE FROM hash_chain_state WHERE device_id = ?').run(key);
      return;
    }

    this.db
      .prepare('DELETE FROM scoped_reference_data WHERE collection_name = ? AND item_id = ?')
      .run(table, key);
  }

  /**
   * @param {string} table
   * @param {(item: any) => boolean} [filter]
   * @returns {Promise<any[]>}
   */
  async list(table, filter) {
    if (table === 'outbox') {
      const rows = this.db
        .prepare('SELECT * FROM outbox_events ORDER BY sequence_number ASC')
        .all();

      const items = rows.map((row) => {
        let payloadObj = {};
        try {
          payloadObj = typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload;
        } catch {
          payloadObj = {};
        }

        const envelope = {
          eventId: row.id,
          eventType: row.event_type,
          deviceSequenceNumber: Number(row.sequence_number),
          previousEventHash: row.previous_hash,
          claimedTime: row.created_at,
          monotonicMs: payloadObj.monotonicMs || 0,
          bootId: payloadObj.bootId || '',
          signature: row.signature,
          payload: payloadObj.payload !== undefined ? payloadObj.payload : payloadObj,
          ...payloadObj,
        };

        if (row.aggregate_id && !envelope.aggregateId) {
          envelope.aggregateId = row.aggregate_id;
        }
        if (row.aggregate_id && !envelope.sessionId && !envelope.staffId) {
          envelope.sessionId = row.aggregate_id;
        }

        return {
          id: row.id,
          envelope,
          status: row.state.toUpperCase(),
          attempts: Number(row.retry_count || 0),
          error: row.error_message || null,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        };
      });

      if (typeof filter === 'function') {
        return items.filter(filter);
      }
      return items;
    }

    if (table === 'hash_chain_state') {
      const rows = this.db.prepare('SELECT * FROM hash_chain_state').all();
      const items = rows.map((r) => ({
        deviceId: r.device_id,
        lastSequenceNumber: Number(r.last_sequence_number),
        lastHash: r.last_hash,
        updatedAt: r.updated_at,
      }));
      if (typeof filter === 'function') {
        return items.filter(filter);
      }
      return items;
    }

    const rows = this.db
      .prepare('SELECT data FROM scoped_reference_data WHERE collection_name = ?')
      .all(table);

    const items = rows.map((r) => JSON.parse(r.data));
    if (typeof filter === 'function') {
      return items.filter(filter);
    }
    return items;
  }
}

class SqliteStorageAdapter {
  /**
   * @param {import('./encrypted-database').EncryptedDatabase|any} encDb
   */
  constructor(encDb) {
    if (!encDb) {
      throw new Error('SqliteStorageAdapter requires an EncryptedDatabase or raw Database instance');
    }
    this.encDb = encDb;
    // Single serializer across all writers on the connection (Item 5 / L1 / L2)
    this._mutex = (encDb && typeof encDb.getMutex === 'function')
      ? encDb.getMutex()
      : (encDb._mutex || new AsyncMutex());
  }

  /**
   * @returns {AsyncMutex}
   */
  getMutex() {
    return this._mutex;
  }

  /**
   * @private
   * @returns {import('better-sqlite3-multiple-ciphers').Database}
   */
  _getDb() {
    if (typeof this.encDb.getRawDb === 'function') {
      return this.encDb.getRawDb();
    }
    return this.encDb;
  }

  /**
   * @param {string} table
   * @param {string} key
   * @returns {Promise<any | null>}
   */
  async get(table, key) {
    const tx = new StorageTransactionImpl(this._getDb());
    return tx.get(table, key);
  }

  /**
   * @param {string} table
   * @param {string} key
   * @param {any} value
   * @returns {Promise<void>}
   */
  async put(table, key, value) {
    const tx = new StorageTransactionImpl(this._getDb());
    return tx.put(table, key, value);
  }

  /**
   * @param {string} table
   * @param {string} key
   * @returns {Promise<void>}
   */
  async delete(table, key) {
    const tx = new StorageTransactionImpl(this._getDb());
    return tx.delete(table, key);
  }

  /**
   * @param {string} table
   * @param {(item: any) => boolean} [filter]
   * @returns {Promise<any[]>}
   */
  async list(table, filter) {
    const tx = new StorageTransactionImpl(this._getDb());
    return tx.list(table, filter);
  }

  /**
   * Executes an asynchronous transactional block with immediate write-lock and rollback on error.
   * Serializes all transactions via mutex to prevent overlapping transactions on SQLite connection (Requirement 11).
   *
   * @template R
   * @param {(tx: StorageTransactionImpl) => Promise<R>} fn
   * @returns {Promise<R>}
   */
  async transaction(fn) {
    return this._mutex.runExclusive(async () => {
      const db = this._getDb();
      db.prepare('BEGIN IMMEDIATE').run();
      try {
        const tx = new StorageTransactionImpl(db);
        const result = await fn(tx);
        db.prepare('COMMIT').run();
        return result;
      } catch (err) {
        try {
          db.prepare('ROLLBACK').run();
        } catch {}
        throw err;
      }
    });
  }
}

module.exports = {
  SqliteStorageAdapter,
  StorageTransactionImpl,
};
