/**
 * BCAMS Desktop — Device Key Manager
 *
 * Manages the device cryptographic identity:
 * - ECDSA P-256 (prime256v1 / secp256r1) key pair generation
 * - Private key encrypted at rest via Electron safeStorage (OS-backed DPAPI / Keychain)
 * - DER SPKI public key export and 16-hex fingerprint computation (matching backend specification)
 * - Request and Proof-of-Possession signing (SHA-256 + ECDSA P-256 DER in Base64)
 * - Cryptographic key destruction and wipe routines
 *
 * SECURITY BOUNDARY NOTICE:
 * On Windows, safeStorage relies on DPAPI (Data Protection API). DPAPI protects against
 * offline filesystem theft and other OS accounts, but cannot protect against malicious processes
 * running in the same user session. On macOS, Keychain provides sandboxed access control;
 * on Linux, Secret Service (libsecret) is used.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

let defaultSafeStorage = null;
try {
  const electron = require('electron');
  defaultSafeStorage = electron.safeStorage || null;
} catch {
  // Test or non-electron environment
}

/**
 * RFC 8785 Canonical JSON Serialization (JCS)
 * Matches packages/core/src/canonical/canonical-json.ts
 */
function canonicalJson(data) {
  if (data === null || data === undefined) {
    return 'null';
  }

  const type = typeof data;

  if (type === 'number') {
    if (!Number.isFinite(data)) {
      throw new TypeError('Cannot canonicalize non-finite number (NaN or Infinity)');
    }
    return Object.is(data, -0) ? '0' : String(data);
  }

  if (type === 'boolean') {
    return data ? 'true' : 'false';
  }

  if (type === 'string') {
    return JSON.stringify(data);
  }

  if (type === 'bigint') {
    return JSON.stringify(data.toString());
  }

  if (data instanceof Date) {
    return JSON.stringify(data.toISOString());
  }

  if (Array.isArray(data)) {
    const elements = data.map((item) => (item === undefined ? 'null' : canonicalJson(item)));
    return `[${elements.join(',')}]`;
  }

  if (type === 'object') {
    const sortedKeys = Object.keys(data)
      .filter((k) => data[k] !== undefined && typeof data[k] !== 'function')
      .sort();

    const pairs = [];
    for (const key of sortedKeys) {
      pairs.push(`${JSON.stringify(key)}:${canonicalJson(data[key])}`);
    }

    return `{${pairs.join(',')}}`;
  }

  throw new TypeError(`Cannot canonicalize unsupported type: ${type}`);
}

class DeviceKeyManager {
  static WINDOWS_DPAPI_SECURITY_NOTE =
    'SECURITY NOTICE: On Windows, Electron safeStorage uses DPAPI (Data Protection API). ' +
    'DPAPI keys are tied to the logged-in Windows user account. Therefore, safeStorage ' +
    'protects against offline disk theft and other OS users, but does NOT protect against ' +
    'malware running as the same user. On macOS, Keychain provides sandboxed access control; ' +
    'on Linux, Secret Service / libsecret is utilized.';

  /**
   * @param {string} keyFilePath Path to store the safeStorage-wrapped device private key
   * @param {object} [safeStorageEngine] safeStorage engine or wrapper
   */
  constructor(keyFilePath, safeStorageEngine = defaultSafeStorage) {
    if (!keyFilePath || typeof keyFilePath !== 'string') {
      throw new Error('DeviceKeyManager requires a valid keyFilePath');
    }
    this.keyFilePath = keyFilePath;
    this.safeStorage = safeStorageEngine;

    this.privateKeyPem = null;
    this.publicKeyPem = null;
    this.fingerprint = null;
  }

  /**
   * Checks whether safeStorage encryption is supported.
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
   * Checks whether an encrypted device key file already exists on disk.
   * @returns {boolean}
   */
  hasKey() {
    return fs.existsSync(this.keyFilePath);
  }

  /**
   * Generates a new ECDSA P-256 key pair, wraps the private key via safeStorage,
   * writes the ciphertext to disk, and retains the key pair in memory.
   *
   * @returns {{ publicKey: string, fingerprint: string }}
   */
  generateAndWrapKeyPair() {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', {
      namedCurve: 'prime256v1',
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });

    this.privateKeyPem = privateKey;
    this.publicKeyPem = publicKey;
    this.fingerprint = this.computePublicKeyFingerprint(publicKey);

    // Encrypt private key with safeStorage
    const keyBase64 = Buffer.from(privateKey, 'utf8').toString('base64');
    const encryptedBuffer = this._encryptPayload(keyBase64);

    const dir = path.dirname(this.keyFilePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    fs.writeFileSync(this.keyFilePath, encryptedBuffer);

    return {
      publicKey: this.publicKeyPem,
      fingerprint: this.fingerprint,
    };
  }

  /**
   * Loads and un-wraps the device private key from disk into memory.
   * Derives the corresponding public key and fingerprint.
   *
   * @returns {{ publicKey: string, fingerprint: string }}
   */
  loadKey() {
    if (this.privateKeyPem && this.publicKeyPem && this.fingerprint) {
      return {
        publicKey: this.publicKeyPem,
        fingerprint: this.fingerprint,
      };
    }

    if (!fs.existsSync(this.keyFilePath)) {
      throw new Error(`Device key file not found at ${this.keyFilePath}`);
    }

    const fileBytes = fs.readFileSync(this.keyFilePath);
    if (fileBytes.length === 0) {
      throw new Error('Device key file is empty');
    }

    const decryptedBase64 = this._decryptPayload(fileBytes);
    const privateKeyPem = Buffer.from(decryptedBase64, 'base64').toString('utf8');

    // Reconstruct key object to validate and derive public key
    const privKeyObj = crypto.createPrivateKey(privateKeyPem);
    const pubKeyObj = crypto.createPublicKey(privKeyObj);
    const publicKeyPem = pubKeyObj.export({ type: 'spki', format: 'pem' });

    this.privateKeyPem = privateKeyPem;
    this.publicKeyPem = publicKeyPem;
    this.fingerprint = this.computePublicKeyFingerprint(publicKeyPem);

    return {
      publicKey: this.publicKeyPem,
      fingerprint: this.fingerprint,
    };
  }

  /**
   * Returns the SPKI PEM public key.
   * @returns {string}
   */
  getPublicKey() {
    if (!this.publicKeyPem) {
      if (this.hasKey()) {
        this.loadKey();
      } else {
        throw new Error('No device key loaded or generated');
      }
    }
    return this.publicKeyPem;
  }

  /**
   * Returns the 16-hex public key fingerprint.
   * @returns {string}
   */
  getPublicKeyFingerprint() {
    if (!this.fingerprint) {
      if (this.hasKey()) {
        this.loadKey();
      } else {
        throw new Error('No device key loaded or generated');
      }
    }
    return this.fingerprint;
  }

  /**
   * Computes the 16-hex public key fingerprint per BCAMS protocol:
   * First 16 hexadecimal characters of SHA-256 of the DER-encoded (SPKI) ECDSA P-256 public key,
   * hyphenated in 4-character blocks (e.g. "0b68-caa7-5a88-af39").
   *
   * @param {string} publicKeyPem
   * @returns {string}
   */
  computePublicKeyFingerprint(publicKeyPem) {
    try {
      const keyObj = crypto.createPublicKey(publicKeyPem);
      const der = keyObj.export({ type: 'spki', format: 'der' });
      const fullHash = crypto.createHash('sha256').update(der).digest('hex');
      const raw16 = fullHash.substring(0, 16);
      return raw16.match(/.{1,4}/g)?.join('-') || raw16;
    } catch {
      const rawHash = crypto.createHash('sha256').update(publicKeyPem).digest('hex');
      const raw16 = rawHash.substring(0, 16);
      return raw16.match(/.{1,4}/g)?.join('-') || raw16;
    }
  }

  /**
   * Computes SHA-256 hash of a request payload using RFC 8785 canonical JSON.
   * @param {any} body
   * @returns {string} 64-character lowercase hex digest
   */
  computeBodyHash(body) {
    if (body === null || body === undefined || body === '') {
      return crypto.createHash('sha256').update('').digest('hex');
    }
    const payloadString = typeof body === 'string' ? body : canonicalJson(body);
    return crypto.createHash('sha256').update(payloadString, 'utf8').digest('hex');
  }

  /**
   * Digitally signs an arbitrary message using the device's ECDSA P-256 private key.
   * Returns Base64 DER signature.
   *
   * @param {string} message
   * @returns {string} Base64 DER signature
   */
  sign(message) {
    if (!this.privateKeyPem) {
      this.loadKey();
    }
    const sign = crypto.createSign('SHA256');
    sign.update(message, 'utf8');
    sign.end();
    return sign.sign(this.privateKeyPem, 'base64');
  }

  /**
   * Verifies an ECDSA P-256 Base64 DER signature against a message.
   *
   * @param {string} message
   * @param {string} signatureBase64
   * @param {string} [publicKeyPem] Optional public key (defaults to current device public key)
   * @returns {boolean}
   */
  verify(message, signatureBase64, publicKeyPem) {
    const key = publicKeyPem || this.getPublicKey();
    try {
      const verify = crypto.createVerify('SHA256');
      verify.update(message, 'utf8');
      verify.end();
      return verify.verify(key, signatureBase64, 'base64');
    } catch {
      return false;
    }
  }

  /**
   * Constructs canonical request signing string and signs it:
   * `${METHOD}\n${PATH}\n${BODY_HASH}\n${TIMESTAMP}\n${NONCE}`
   *
   * @param {string} method HTTP method ('GET', 'POST', etc.)
   * @param {string} path Endpoint path (e.g. '/devices/token')
   * @param {any} body Request body
   * @param {string} timestamp ISO 8601 string
   * @param {string} nonce Random unique nonce
   * @returns {string} Base64 DER signature
   */
  signRequest(method, path, body, timestamp, nonce) {
    const bodyHash = this.computeBodyHash(body);
    const message = `${method.toUpperCase()}\n${path}\n${bodyHash}\n${timestamp}\n${nonce}`;
    return this.sign(message);
  }

  /**
   * Decrypts a biometric template package encrypted to this device's ECDSA P-256 public key
   * using ECDH + HKDF-SHA256 ("bcams-biometric-package-v1") + AES-256-GCM without exposing
   * the private key PEM outside DeviceKeyManager.
   *
   * @param {{ ephemeralPublicKeyPem: string, salt: string, iv: string, authTag: string, encryptedPayload: string }} pkg
   * @returns {any}
   */
  decryptEcdhPackage(pkg) {
    if (!this.privateKeyPem) {
      this.loadKey();
    }
    if (!pkg || !pkg.ephemeralPublicKeyPem || !pkg.salt || !pkg.iv || !pkg.authTag || !pkg.encryptedPayload) {
      throw new Error('Incomplete ECDH encrypted package');
    }

    const privKey = crypto.createPrivateKey(this.privateKeyPem);
    const ephemeralPub = crypto.createPublicKey(pkg.ephemeralPublicKeyPem);
    const sharedSecret = crypto.diffieHellman({
      privateKey: privKey,
      publicKey: ephemeralPub,
    });

    const salt = Buffer.from(pkg.salt, 'base64');
    const aesKey = Buffer.from(
      crypto.hkdfSync(
        'sha256',
        sharedSecret,
        salt,
        Buffer.from('bcams-biometric-package-v1'),
        32,
      ),
    );

    const decipher = crypto.createDecipheriv('aes-256-gcm', aesKey, Buffer.from(pkg.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(pkg.authTag, 'base64'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(pkg.encryptedPayload, 'base64')),
      decipher.final(),
    ]).toString('utf8');

    return JSON.parse(decrypted);
  }

  /**
   * Permanently and securely wipes the device key from disk and memory.
   */
  wipeKey() {
    this.privateKeyPem = null;
    this.publicKeyPem = null;
    this.fingerprint = null;

    if (fs.existsSync(this.keyFilePath)) {
      try {
        const stats = fs.statSync(this.keyFilePath);
        // Overwrite file with random bytes before unlinking
        fs.writeFileSync(this.keyFilePath, crypto.randomBytes(stats.size));
        fs.unlinkSync(this.keyFilePath);
      } catch (err) {
        try {
          fs.unlinkSync(this.keyFilePath);
        } catch { }
      }
    }
  }

  /**
   * Encrypts plaintext string using safeStorage engine.
   * @private
   * @param {string} plaintext
   * @returns {Buffer}
   */
  _encryptPayload(plaintext) {
    if (!this.safeStorage) {
      throw new Error('safeStorage engine is not available to wrap device key');
    }

    if (typeof this.safeStorage.encrypt === 'function') {
      const hex = this.safeStorage.encrypt(plaintext);
      return Buffer.from(hex, 'hex');
    }

    if (typeof this.safeStorage.encryptString === 'function') {
      return this.safeStorage.encryptString(plaintext);
    }

    throw new Error('safeStorage engine does not implement encrypt or encryptString');
  }

  /**
   * Decrypts ciphertext buffer using safeStorage engine.
   * @private
   * @param {Buffer} ciphertextBuffer
   * @returns {string} Plaintext
   */
  _decryptPayload(ciphertextBuffer) {
    if (!this.safeStorage) {
      throw new Error('safeStorage engine is not available to unwrap device key');
    }

    if (typeof this.safeStorage.decrypt === 'function') {
      return this.safeStorage.decrypt(ciphertextBuffer.toString('hex'));
    }

    if (typeof this.safeStorage.decryptString === 'function') {
      return this.safeStorage.decryptString(ciphertextBuffer);
    }

    throw new Error('safeStorage engine does not implement decrypt or decryptString');
  }
}

module.exports = {
  DeviceKeyManager,
  canonicalJson,
};

