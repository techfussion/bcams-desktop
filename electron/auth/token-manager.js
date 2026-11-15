/**
 * BCAMS Desktop — Main Process Token Manager
 *
 * Centralizes authentication token lifecycle management in the Electron main process:
 * - Access token kept in memory (never written to disk or localStorage)
 * - Refresh token encrypted at rest via safeStorage (DPAPI/Keychain)
 * - Central token rotation with refresh reuse detection
 * - Immediate sign-out and token purge on reuse failure or expiry
 */

const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');

class TokenManager {
  /**
   * @param {string} tokenStoragePath File path for the safeStorage-wrapped refresh token
   * @param {object} safeStorageEngine SafeStorageWrapper or Electron safeStorage engine
   * @param {object} [options]
   * @param {() => any} [options.getMainWindow] Optional getter for main BrowserWindow
   */
  constructor(tokenStoragePath, safeStorageEngine, options = {}) {
    if (!tokenStoragePath || typeof tokenStoragePath !== 'string') {
      throw new Error('TokenManager requires a valid tokenStoragePath');
    }
    this.tokenStoragePath = tokenStoragePath;
    this.safeStorage = safeStorageEngine;
    this.getMainWindow = options.getMainWindow || (() => null);

    // In-memory access token isolated from disk
    this.accessToken = null;
    this._inFlightRotatePromise = null;
  }

  /**
   * Stores fresh authentication tokens.
   * Access token stays in memory; refresh token is encrypted via safeStorage.
   *
   * @param {string} accessToken
   * @param {string} refreshToken
   */
  storeTokens(accessToken, refreshToken) {
    if (typeof accessToken !== 'string' || accessToken.length === 0) {
      throw new Error('Cannot store empty accessToken');
    }
    if (typeof refreshToken !== 'string' || refreshToken.length === 0) {
      throw new Error('Cannot store empty refreshToken');
    }

    this.accessToken = accessToken;

    const dir = path.dirname(this.tokenStoragePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    const encryptedBuffer = this._encrypt(refreshToken);
    fs.writeFileSync(this.tokenStoragePath, encryptedBuffer);
  }

  /**
   * Updates only the in-memory access token (e.g. for step-up claim elevation).
   * Does not touch the stored refresh token on disk.
   * @param {string} accessToken
   */
  setAccessToken(accessToken) {
    if (typeof accessToken !== 'string' || accessToken.length === 0) {
      throw new Error('Cannot set empty accessToken');
    }
    this.accessToken = accessToken;
  }

  /**
   * Returns the current in-memory access token.
   * @returns {string | null}
   */
  getAccessToken() {
    return this.accessToken;
  }

  /**
   * Retrieves and unwraps the refresh token from disk.
   * @returns {string | null}
   */
  getRefreshToken() {
    if (!fs.existsSync(this.tokenStoragePath)) {
      return null;
    }
    try {
      const encryptedBytes = fs.readFileSync(this.tokenStoragePath);
      if (encryptedBytes.length === 0) return null;
      return this._decrypt(encryptedBytes);
    } catch {
      return null;
    }
  }

  /**
   * Checks whether an active session or stored refresh credential exists.
   * @returns {boolean}
   */
  hasSession() {
    if (this.accessToken) return true;
    if (fs.existsSync(this.tokenStoragePath)) {
      const stat = fs.statSync(this.tokenStoragePath);
      return stat.size > 0;
    }
    return false;
  }

  /**
   * Retrieves the current user ID bound to the active access token.
   * @returns {string | null}
   */
  getCurrentUserId() {
    if (!this.accessToken) return null;
    try {
      const parts = this.accessToken.split('.');
      if (parts.length >= 2) {
        const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
        return payload.accountId || payload.sub || payload.id || null;
      }
    } catch { }
    return null;
  }

  /**
   * Clears in-memory access token and securely removes the refresh token from disk.
   */
  clearTokens() {
    this.accessToken = null;
    if (fs.existsSync(this.tokenStoragePath)) {
      try {
        fs.unlinkSync(this.tokenStoragePath);
      } catch { }
    }
  }

  /**
   * Rotates tokens with the backend using the stored refresh token.
   * On failure (such as reuse detection or invalid token), forces immediate sign-out.
   * Concurrent invocations share the same in-flight rotation request.
   *
   * @param {string} apiBaseUrl Backend root URL (e.g. http://localhost:8000)
   * @returns {Promise<{ accessToken: string }>}
   */
  async rotateTokens(apiBaseUrl) {
    if (this._inFlightRotatePromise) {
      return this._inFlightRotatePromise;
    }

    this._inFlightRotatePromise = (async () => {
      const refreshToken = this.getRefreshToken();
      if (!refreshToken) {
        this.clearTokens();
        this._notifySessionExpired();
        throw new Error('No refresh token available');
      }

      const refreshUrl = `${apiBaseUrl.replace(/\/$/, '')}/auth/refresh`;

      try {
        const response = await this._postJson(refreshUrl, { refreshToken });

        if (!response.accessToken) {
          throw new Error('Backend refresh response did not contain accessToken');
        }

        if (response.refreshToken) {
          // Full rotation: store both new access token and rotated safeStorage refresh token
          this.storeTokens(response.accessToken, response.refreshToken);
        } else {
          // Grace redemption: update access token only, keep existing safeStorage refresh token
          this.accessToken = response.accessToken;
        }

        return { accessToken: response.accessToken };
      } catch (err) {
        // Any 401, 403 or failure during refresh implies invalidation or reuse family revocation
        this.clearTokens();
        const isSuperseded = err.message && (
          err.message.includes('SESSION_SUPERSEDED') ||
          err.message.includes('signed in on another device')
        );
        const code = isSuperseded ? 'SESSION_SUPERSEDED' : 'EXPIRED';
        const reason = isSuperseded
          ? 'This account was signed in on another device'
          : 'Session expired. Please log in again.';
        this._notifySessionExpired(code, reason);
        throw new Error(isSuperseded ? 'This account was signed in on another device' : `Token rotation failed: ${err.message}`);
      }
    })();

    try {
      return await this._inFlightRotatePromise;
    } finally {
      this._inFlightRotatePromise = null;
    }
  }

  /**
   * Unlocks an existing workstation session using the stored safeStorage refresh token and password.
   * On success, updates the access token in memory without issuing a new session or rotating refresh token.
   *
   * @param {string} apiBaseUrl
   * @param {string} password
   * @returns {Promise<{ accessToken: string }>}
   */
  async unlockSession(apiBaseUrl, password) {
    const refreshToken = this.getRefreshToken();
    if (!refreshToken) {
      throw new Error('No active session available to unlock');
    }

    const unlockUrl = `${apiBaseUrl.replace(/\/$/, '')}/auth/session-unlock`;
    const response = await this._postJson(unlockUrl, { refreshToken, password });

    if (!response || !response.accessToken) {
      throw new Error('Unlock response did not contain accessToken');
    }

    this.setAccessToken(response.accessToken);
    return { accessToken: response.accessToken };
  }

  /**
   * Emits an IPC notification to the renderer window indicating session expiration.
   * @private
   * @param {string} [code]
   * @param {string} [reason]
   */
  _notifySessionExpired(code = 'EXPIRED', reason = 'Session expired. Please log in again.') {
    const win = this.getMainWindow();
    if (win && !win.isDestroyed() && win.webContents) {
      win.webContents.send('auth:sessionExpired', { code, reason });
    }
  }

  /**
   * Encrypts plaintext via safeStorage using Base64 ASCII safety.
   * @private
   * @param {string} plaintext
   * @returns {Buffer}
   */
  _encrypt(plaintext) {
    if (!this.safeStorage) {
      throw new Error('safeStorage engine is unavailable to encrypt refresh token');
    }
    const base64 = Buffer.from(plaintext, 'utf8').toString('base64');
    if (typeof this.safeStorage.encrypt === 'function') {
      const hex = this.safeStorage.encrypt(base64);
      return Buffer.from(hex, 'hex');
    }
    if (typeof this.safeStorage.encryptString === 'function') {
      return this.safeStorage.encryptString(base64);
    }
    throw new Error('safeStorage engine does not support encrypt or encryptString');
  }

  /**
   * Decrypts buffer ciphertext via safeStorage and decodes Base64.
   * @private
   * @param {Buffer} ciphertextBuf
   * @returns {string}
   */
  _decrypt(ciphertextBuf) {
    if (!this.safeStorage) {
      throw new Error('safeStorage engine is unavailable to decrypt refresh token');
    }
    let base64 = '';
    if (typeof this.safeStorage.decrypt === 'function') {
      base64 = this.safeStorage.decrypt(ciphertextBuf.toString('hex'));
    } else if (typeof this.safeStorage.decryptString === 'function') {
      base64 = this.safeStorage.decryptString(ciphertextBuf);
    } else {
      throw new Error('safeStorage engine does not support decrypt or decryptString');
    }
    return Buffer.from(base64, 'base64').toString('utf8');
  }

  /**
   * Simple internal HTTP/HTTPS POST helper avoiding external dependencies.
   * @private
   * @param {string} urlString
   * @param {object} body
   * @returns {Promise<any>}
   */
  _postJson(urlString, body) {
    return new Promise((resolve, reject) => {
      const parsedUrl = new URL(urlString);
      const isHttps = parsedUrl.protocol === 'https:';
      const client = isHttps ? https : http;

      const payload = JSON.stringify(body);
      const req = client.request(
        parsedUrl,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(payload),
          },
        },
        (res) => {
          let data = '';
          res.on('data', (chunk) => { data += chunk; });
          res.on('end', () => {
            if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
              try {
                resolve(JSON.parse(data));
              } catch {
                resolve(data);
              }
            } else {
              reject(new Error(`HTTP ${res.statusCode}: ${data}`));
            }
          });
        }
      );

      req.on('error', (err) => reject(err));
      req.write(payload);
      req.end();
    });
  }
}

module.exports = {
  TokenManager,
};
