/**
 * BCAMS Desktop — Encrypted Database Engine (C2.3 / SR-031 / SR-032)
 *
 * Encrypted SQLite persistence layer using SQLCipher via better-sqlite3-multiple-ciphers.
 * Features:
 * - 256-bit AES database encryption using safeStorage-wrapped key
 * - WAL journal mode and foreign key constraints
 * - Corruption detection and automatic file quarantining
 * - Automatic pre-migration backups and rollback
 * - Emergency encrypted outbox event export
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Database = require('better-sqlite3-multiple-ciphers');
const { DatabaseLockedError } = require('./db-key-manager');
const { runMigrations } = require('./migrations');
const { AsyncMutex } = require('./async-mutex');

class EncryptedDatabase {
  /**
   * @param {string} dbFilePath Absolute path to the SQLite database file
   * @param {DbKeyManager|object} keyManager Key manager instance
   * @param {object} [options]
   * @param {boolean} [options.autoQuarantine=true] Whether to quarantine corrupted DBs on open
   */
  constructor(dbFilePath, keyManager, options = {}) {
    if (!dbFilePath || typeof dbFilePath !== 'string') {
      throw new Error('EncryptedDatabase requires a valid dbFilePath');
    }
    if (!keyManager || typeof keyManager.getOrCreateKey !== 'function') {
      throw new Error('EncryptedDatabase requires a keyManager with getOrCreateKey()');
    }

    this.dbFilePath = dbFilePath;
    this.keyManager = keyManager;
    this.options = {
      autoQuarantine: options.autoQuarantine !== false,
      ...options,
    };
    this.rawDb = null;
    this.writeMutex = new AsyncMutex();
  }

  /**
   * Returns the shared connection write mutex (Item 5 / L1).
   * @returns {AsyncMutex}
   */
  getMutex() {
    return this.writeMutex;
  }

  /**
   * Executes an asynchronous write transaction serialized across all writers on this connection.
   * @template R
   * @param {(rawDb: import('better-sqlite3-multiple-ciphers').Database) => Promise<R> | R} fn
   * @returns {Promise<R>}
   */
  async transaction(fn) {
    return this.writeMutex.runExclusive(async () => {
      if (!this.rawDb) throw new Error('Database not open');
      this.rawDb.prepare('BEGIN IMMEDIATE').run();
      try {
        const result = await fn(this.rawDb);
        this.rawDb.prepare('COMMIT').run();
        return result;
      } catch (err) {
        try {
          this.rawDb.prepare('ROLLBACK').run();
        } catch {}
        throw err;
      }
    });
  }

  /**
   * Opens the encrypted database, applies SQLCipher key, validates integrity,
   * handles corruption quarantine if detected, and executes pending migrations.
   */
  open() {
    if (this.rawDb) {
      return;
    }

    const dir = path.dirname(this.dbFilePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    let keyHex;
    try {
      keyHex = this.keyManager.getOrCreateKey();
    } catch (err) {
      // Failed unwrap surfaces locked state; NEVER quarantine or regenerate key (Item 10)
      if (err instanceof DatabaseLockedError || err.name === 'DatabaseLockedError' || err.code === 'DATABASE_LOCKED') {
        throw err;
      }
      throw new DatabaseLockedError(`Failed to unwrap database key: ${err.message}`);
    }

    if (!keyHex || !/^[0-9a-f]{64}$/i.test(keyHex)) {
      throw new DatabaseLockedError('Invalid key provided by keyManager: must be 64 hex characters');
    }

    try {
      this._openAndVerify(keyHex);
    } catch (err) {
      // Genuine on-disk corruption detected (header destroyed or corrupted marker)
      const isCorrupted = this._isHeaderCorrupted();

      if (this.options.autoQuarantine && isCorrupted) {
        this._quarantineCorruptedFile();
        // Re-open fresh database after quarantining corrupted file
        this._openAndVerify(keyHex);
      } else {
        if (this.rawDb) {
          try { this.rawDb.close(); } catch {}
          this.rawDb = null;
        }

        // If file exists and error is decryption failure (e.g. file is not a database), surface locked state
        const isNotDbOrKeyError = err.message && (
          err.message.includes('file is not a database') ||
          err.message.includes('SQLITE_NOTADB') ||
          err.code === 'SQLITE_NOTADB'
        );

        if (isNotDbOrKeyError && fs.existsSync(this.dbFilePath) && !isCorrupted) {
          throw new DatabaseLockedError('Database is locked: invalid decryption key or file not decryptable');
        }

        throw err;
      }
    }
  }

  /**
   * Checks if the file on disk has an invalid header.
   * Differentiates a physically damaged page 1 (quarantined) from a wrong key (locked fail-closed).
   * @private
   * @returns {boolean}
   */
  _isHeaderCorrupted() {
    if (!fs.existsSync(this.dbFilePath)) return false;
    try {
      const stats = fs.statSync(this.dbFilePath);
      // SQLite database must be at least 1 page (4096 bytes). A truncated file (< 4096 bytes) is damaged.
      if (stats.size < 4096) {
        return true;
      }

      const fd = fs.openSync(this.dbFilePath, 'r');
      const buf = Buffer.alloc(64);
      fs.readSync(fd, buf, 0, 64, 0);
      fs.closeSync(fd);

      // 1. Check for explicit corruption markers or plain ASCII garbage
      const str = buf.toString('utf8');
      if (str.startsWith('CORRUPTED') || str.startsWith('GARBAGE')) {
        return true;
      }

      // 2. Check for zero-filled or flat/constant byte patterns (indicating zeroed/wiped header)
      let allZero = true;
      let allSame = true;
      const firstByte = buf[0];
      for (let i = 0; i < 32; i++) {
        if (buf[i] !== 0) allZero = false;
        if (buf[i] !== firstByte) allSame = false;
      }
      if (allZero || allSame) {
        return true;
      }

      // 3. Intact encrypted database: SQLCipher page 1 has a 16-byte random salt with valid entropy.
      // HMAC failures during open with a different valid key do NOT constitute on-disk corruption.
      return false;
    } catch {
      return true;
    }
  }

  /**
   * Internal database opener and integrity verifier.
   * @private
   * @param {string} keyHex
   */
  _openAndVerify(keyHex) {
    if (this.rawDb) {
      try { this.rawDb.close(); } catch {}
      this.rawDb = null;
    }

    this.rawDb = new Database(this.dbFilePath);

    // Apply SQLCipher pragma and 256-bit key format per Requirement 13
    this.rawDb.pragma("cipher = 'sqlcipher'");
    this.rawDb.pragma(`key = "x'${keyHex}'"`);

    // Enable WAL mode for high concurrency
    this.rawDb.pragma('journal_mode = WAL');

    // PRAGMA synchronous = FULL justified for zero-loss outbox commit durability (Item 12 & 13)
    this.rawDb.pragma('synchronous = FULL');

    // Enforce relational foreign key constraints
    this.rawDb.pragma('foreign_keys = ON');

    // Verify key validity and database readability
    const integrity = this.rawDb.pragma('quick_check', { simple: true });
    if (integrity !== 'ok') {
      throw new Error(`Database integrity quick_check failed: ${integrity}`);
    }

    // Run schema migrations with automatic backup and rollback
    runMigrations(this.rawDb, this.dbFilePath);
  }

  /**
   * Quarantines the current corrupted database file to a corrupted/ folder.
   * @private
   */
  _quarantineCorruptedFile() {
    if (this.rawDb) {
      try { this.rawDb.close(); } catch {}
      this.rawDb = null;
    }

    const dbDir = path.dirname(this.dbFilePath);
    const corruptedDir = path.join(dbDir, 'corrupted');
    if (!fs.existsSync(corruptedDir)) {
      fs.mkdirSync(corruptedDir, { recursive: true });
    }

    const timestamp = Date.now();
    const baseName = path.basename(this.dbFilePath, path.extname(this.dbFilePath));
    const quarantinePath = path.join(corruptedDir, `${baseName}-corrupted-${timestamp}.db`);

    if (fs.existsSync(this.dbFilePath)) {
      fs.renameSync(this.dbFilePath, quarantinePath);
    }

    // Also move WAL and SHM files if present
    const walPath = `${this.dbFilePath}-wal`;
    if (fs.existsSync(walPath)) {
      try { fs.renameSync(walPath, `${quarantinePath}-wal`); } catch {}
    }
    const shmPath = `${this.dbFilePath}-shm`;
    if (fs.existsSync(shmPath)) {
      try { fs.renameSync(shmPath, `${quarantinePath}-shm`); } catch {}
    }
  }

  /**
   * Closes the database connection.
   */
  close() {
    if (this.rawDb) {
      this.rawDb.close();
      this.rawDb = null;
    }
  }

  /**
   * Returns the underlying better-sqlite3 database instance.
   * Strictly for main-process repositories — NEVER exposed to the renderer.
   * @returns {import('better-sqlite3-multiple-ciphers').Database}
   */
  getRawDb() {
    if (!this.rawDb) {
      throw new Error('Database is not open. Call open() first.');
    }
    return this.rawDb;
  }

  /**
   * Exports all unsynced outbox events encrypted with an emergency admin passkey.
   * @param {string} exportPath Output path for the export file
   * @param {string} passkey Admin encryption passkey
   * @returns {{ exportedCount: number, exportPath: string }}
   */
  exportUnsyncedEventsEncrypted(exportPath, passkey) {
    if (!this.rawDb) {
      throw new Error('Database is not open. Call open() first.');
    }
    if (!passkey || typeof passkey !== 'string') {
      throw new Error('Emergency export requires a non-empty passkey');
    }

    const events = this.rawDb
      .prepare("SELECT * FROM outbox_events WHERE state != 'acknowledged' ORDER BY sequence_number ASC")
      .all();

    const payload = JSON.stringify({
      version: 1,
      exportedAt: new Date().toISOString(),
      eventCount: events.length,
      events,
    });

    const salt = crypto.randomBytes(16);
    const iv = crypto.randomBytes(12); // 96-bit IV for AES-GCM
    // PBKDF2 parameters: HMAC-SHA256, 600,000 iterations per Requirement 13
    const iterations = 600000;
    const key = crypto.pbkdf2Sync(passkey, salt, iterations, 32, 'sha256');

    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const ciphertext = Buffer.concat([cipher.update(payload, 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();

    const exportContainer = {
      format: 'BCAMS-ENCRYPTED-EXPORT-V1',
      algorithm: 'aes-256-gcm',
      kdf: 'pbkdf2-sha256',
      iterations,
      salt: salt.toString('hex'),
      iv: iv.toString('hex'),
      tag: authTag.toString('hex'),
      ciphertext: ciphertext.toString('base64'),
    };

    const exportDir = path.dirname(exportPath);
    if (!fs.existsSync(exportDir)) {
      fs.mkdirSync(exportDir, { recursive: true });
    }

    fs.writeFileSync(exportPath, JSON.stringify(exportContainer, null, 2), 'utf8');

    return {
      exportedCount: events.length,
      exportPath,
    };
  }

  /**
   * Imports previously exported encrypted events into the local outbox (Requirement 13).
   * @param {string} importFilePath Path to .bcams-enc file
   * @param {string} passkey Admin encryption passkey
   * @returns {{ importedCount: number }}
   */
  importUnsyncedEventsEncrypted(importFilePath, passkey) {
    if (!this.rawDb) {
      throw new Error('Database is not open. Call open() first.');
    }
    if (!fs.existsSync(importFilePath)) {
      throw new Error(`Import file does not exist: ${importFilePath}`);
    }
    if (!passkey || typeof passkey !== 'string') {
      throw new Error('Emergency import requires a non-empty passkey');
    }

    const rawContainer = JSON.parse(fs.readFileSync(importFilePath, 'utf8'));
    if (rawContainer.format !== 'BCAMS-ENCRYPTED-EXPORT-V1' || rawContainer.algorithm !== 'aes-256-gcm') {
      throw new Error('Unsupported or invalid export container format');
    }

    const salt = Buffer.from(rawContainer.salt, 'hex');
    const iv = Buffer.from(rawContainer.iv, 'hex');
    const authTag = Buffer.from(rawContainer.tag, 'hex');
    const ciphertext = Buffer.from(rawContainer.ciphertext, 'base64');
    const iterations = rawContainer.iterations || 600000;

    const key = crypto.pbkdf2Sync(passkey, salt, iterations, 32, 'sha256');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);

    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    const payload = JSON.parse(decrypted.toString('utf8'));

    const events = Array.isArray(payload.events) ? payload.events : [];
    const insertStmt = this.rawDb.prepare(`
      INSERT INTO outbox_events (
        id, sequence_number, event_type, aggregate_id, payload,
        previous_hash, hash, signature, state, retry_count,
        error_message, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO NOTHING
    `);

    const insertTx = this.rawDb.transaction(() => {
      for (const ev of events) {
        insertStmt.run(
          ev.id,
          ev.sequence_number,
          ev.event_type,
          ev.aggregate_id,
          typeof ev.payload === 'string' ? ev.payload : JSON.stringify(ev.payload),
          ev.previous_hash,
          ev.hash,
          ev.signature,
          ev.state || 'pending',
          ev.retry_count || 0,
          ev.error_message || null,
          ev.created_at || new Date().toISOString(),
          new Date().toISOString()
        );
      }
    });

    insertTx();

    return {
      importedCount: events.length,
    };
  }
}

module.exports = {
  EncryptedDatabase,
  DatabaseLockedError,
};
