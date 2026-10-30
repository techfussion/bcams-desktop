/**
 * BCAMS Desktop — Electron safeStorage Wrapper
 * 
 * Hardware/OS-backed encrypted storage for sensitive tokens.
 * 
 * SECURITY BOUNDARY NOTICE:
 * On Windows, safeStorage uses DPAPI (Data Protection API). DPAPI encrypts data
 * using the current Windows user's credentials. While this protects stored credentials
 * from other OS users and offline filesystem theft, it does NOT protect against malware
 * running as the same user.
 * 
 * On macOS, safeStorage is backed by the macOS Keychain (application-sandboxed).
 * On Linux, safeStorage uses Secret Service API (gnome-keyring or KWallet).
 */

let defaultEngine = null;
try {
  const electron = require('electron');
  defaultEngine = electron.safeStorage || null;
} catch {
  // Mock or non-electron environment (e.g. unit tests)
}

class SafeStorageWrapper {
  static WINDOWS_DPAPI_SECURITY_NOTE = 
    'SECURITY NOTICE: On Windows, Electron safeStorage uses DPAPI (Data Protection API). ' +
    'DPAPI keys are tied to the logged-in Windows user account. Therefore, safeStorage ' +
    'protects against offline disk theft and other OS users, but does NOT protect against ' +
    'malware running as the same user. On macOS, Keychain provides sandboxed access control; ' +
    'on Linux, Secret Service / libsecret is utilized.';

  /**
   * @param {object} [engine] Optional engine for testing or dependency injection
   */
  constructor(engine = defaultEngine) {
    this.engine = engine;
  }

  /**
   * Checks whether OS-level safeStorage encryption is supported and ready.
   * @returns {boolean}
   */
  isAvailable() {
    return Boolean(
      this.engine &&
      typeof this.engine.isEncryptionAvailable === 'function' &&
      this.engine.isEncryptionAvailable()
    );
  }

  /**
   * Encrypts a plaintext string and returns a hex-encoded ciphertext.
   * Fails closed if safeStorage is unavailable.
   * 
   * @param {string} plaintext
   * @returns {string} Hex-encoded encrypted buffer
   */
  encrypt(plaintext) {
    if (!this.isAvailable()) {
      throw new Error('safeStorage encryption is unavailable on this system');
    }
    if (typeof plaintext !== 'string' || plaintext.length === 0) {
      throw new Error('Cannot encrypt empty or non-string plaintext');
    }
    const encryptedBuffer = this.engine.encryptString(plaintext);
    return encryptedBuffer.toString('hex');
  }

  /**
   * Decrypts a hex-encoded ciphertext back to plaintext.
   * 
   * @param {string} ciphertextHex
   * @returns {string} Decrypted plaintext string
   */
  decrypt(ciphertextHex) {
    if (!this.isAvailable()) {
      throw new Error('safeStorage encryption is unavailable on this system');
    }
    if (
      typeof ciphertextHex !== 'string' ||
      ciphertextHex.length === 0 ||
      !/^[0-9a-fA-F]+$/.test(ciphertextHex) ||
      ciphertextHex.length % 2 !== 0
    ) {
      throw new Error('Invalid ciphertextHex: must be non-empty even-length hexadecimal string');
    }
    const buffer = Buffer.from(ciphertextHex, 'hex');
    return this.engine.decryptString(buffer);
  }
}

module.exports = {
  SafeStorageWrapper,
};

