/**
 * BCAMS Desktop — SQLite Storage Adapter (C2.3 / StoragePort)
 *
 * Implements the framework-agnostic StoragePort interface from @bcams/core
 * backed by the main process's encrypted SQLite database.
 */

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
    const serialized = JSON.stringify(value);
    const version = typeof value?.version === 'number' ? value.version : 1;
    const now = new Date().toISOString();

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

class AsyncMutex {
  constructor() {
    this._queue = Promise.resolve();
  }

  async runExclusive(fn) {
    let release;
    const waitPromise = new Promise((resolve) => {
      release = resolve;
    });

    const currentQueue = this._queue;
    this._queue = this._queue.then(() => waitPromise);

    await currentQueue;
    try {
      return await fn();
    } finally {
      release();
    }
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
    this._mutex = new AsyncMutex();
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

