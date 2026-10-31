/**
 * BCAMS Desktop — Database Key Manager (C2.3 / SR-031 / SR-032)
 *
 * Manages the 256-bit AES encryption key for SQLCipher / better-sqlite3-multiple-ciphers.
 * The key is generated randomly, wrapped via Electron safeStorage (OS-backed DPAPI / Keychain),
 * and never persisted in plaintext on disk.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

class DatabaseLockedError extends Error {
  constructor(message = 'Database is locked: decryption key unavailable or unwrap failed') {
    super(message);
    this.name = 'DatabaseLockedError';
    this.code = 'DATABASE_LOCKED';
  }
}

let defaultEngine = null;
try {
  const electron = require('electron');
  defaultEngine = electron.safeStorage || null;
} catch {
  // Test or non-electron environment
}

class DbKeyManager {
  /**
   * @param {string} keyFilePath Path to store the safeStorage-wrapped key file
   * @param {object} [safeStorageEngine] safeStorage engine or wrapper
   */
  constructor(keyFilePath, safeStorageEngine = defaultEngine) {
    if (!keyFilePath || typeof keyFilePath !== 'string') {
      throw new Error('DbKeyManager requires a valid keyFilePath');
    }
    this.keyFilePath = keyFilePath;
    this.safeStorage = safeStorageEngine;
  }

  /**
   * Returns whether safeStorage encryption is supported by the engine.
   * @returns {boolean}
   */
  isAvailable() {
    if (!this.safeStorage) return false;
    if (typeof this.safeStorage.isAvailable === 'function') {
      return this.safeStorage.isAvailable();
    }
    if (typeof this.safeStorage.isEncryptionAvailable === 'function') {
      return this.safeStorage.isEncryptionAvailable();
    }
    return false;
  }

  /**
   * Retrieves an existing 256-bit key from disk (unwrapping it) or generates a
   * new 256-bit random key, wraps it via safeStorage, and writes it to disk.
   *
   * @returns {string} 64-character lowercase hex string representing the 256-bit key
   */
  getOrCreateKey() {
    if (fs.existsSync(this.keyFilePath)) {
      return this._readAndUnwrapKey();
    }
    return this._generateAndWrapKey();
  }

  /**
   * Generates a new 256-bit key and wraps it.
   * @private
   * @returns {string} 64-char hex key
   */
  _generateAndWrapKey() {
    const keyBytes = crypto.randomBytes(32);
    const keyHex = keyBytes.toString('hex').toLowerCase();
    const keyBase64 = keyBytes.toString('base64');

    const encryptedBuffer = this._encryptPayload(keyBase64);

    const dir = path.dirname(this.keyFilePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    fs.writeFileSync(this.keyFilePath, encryptedBuffer);
    return keyHex;
  }

  /**
   * Reads the wrapped key from disk and unwraps it.
   * @private
   * @returns {string} 64-char hex key
   */
  _readAndUnwrapKey() {
    const fileBytes = fs.readFileSync(this.keyFilePath);
    if (fileBytes.length === 0) {
      throw new DatabaseLockedError('Database key file exists but is empty');
    }

    let decryptedBase64;
    try {
      decryptedBase64 = this._decryptPayload(fileBytes);
    } catch (err) {
      throw new DatabaseLockedError(`Failed to unwrap database key via safeStorage: ${err.message}`);
    }

    if (!decryptedBase64) {
      throw new DatabaseLockedError('Failed to unwrap database key via safeStorage: decrypted payload is empty');
    }

    const keyBytes = Buffer.from(decryptedBase64, 'base64');
    if (keyBytes.length !== 32) {
      throw new DatabaseLockedError(`Corrupted database key: expected 32 bytes (256 bits), got ${keyBytes.length}`);
    }

    const keyHex = keyBytes.toString('hex').toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(keyHex)) {
      throw new DatabaseLockedError('Corrupted or invalid database key recovered from safeStorage');
    }

    return keyHex;
  }

  /**
   * Encrypts plaintext string using the safeStorage engine.
   * @private
   * @param {string} plaintext
   * @returns {Buffer}
   */
  _encryptPayload(plaintext) {
    if (!this.safeStorage) {
      throw new Error('safeStorage engine is not available to wrap database key');
    }

    // Engine: SafeStorageWrapper instance (has encrypt returning hex)
    if (typeof this.safeStorage.encrypt === 'function') {
      const hex = this.safeStorage.encrypt(plaintext);
      return Buffer.from(hex, 'hex');
    }

    // Engine: native Electron safeStorage or mock (has encryptString returning Buffer)
    if (typeof this.safeStorage.encryptString === 'function') {
      return this.safeStorage.encryptString(plaintext);
    }

    throw new Error('safeStorage engine does not implement encrypt or encryptString');
  }

  /**
   * Decrypts buffer ciphertext using the safeStorage engine.
   * @private
   * @param {Buffer} ciphertextBuf
   * @returns {string}
   */
  _decryptPayload(ciphertextBuf) {
    if (!this.safeStorage) {
      throw new Error('safeStorage engine is not available to unwrap database key');
    }

    // Engine: SafeStorageWrapper instance
    if (typeof this.safeStorage.decrypt === 'function') {
      return this.safeStorage.decrypt(ciphertextBuf.toString('hex'));
    }

    // Engine: native Electron safeStorage or mock
    if (typeof this.safeStorage.decryptString === 'function') {
      return this.safeStorage.decryptString(ciphertextBuf);
    }

    throw new Error('safeStorage engine does not implement decrypt or decryptString');
  }
}

module.exports = {
  DbKeyManager,
  DatabaseLockedError,
};

