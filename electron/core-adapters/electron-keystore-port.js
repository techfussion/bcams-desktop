/**
 * BCAMS Desktop — Electron KeyStorePort Adapter (C2.7 / Part A / L3, L13)
 *
 * Implements the KeyStorePort interface from @bcams/core.
 * Enforces sign-only architecture over DeviceKeyManager:
 * - ZERO private key getters: private key never leaves DeviceKeyManager memory/safeStorage
 * - Pinned server public key persisted in local encrypted SQLite database
 * - Dual-signed server key rotation protocol support (C2.R1 / L13)
 */

class ElectronKeyStorePort {
  /**
   * @param {object} params
   * @param {import('../device/device-key-manager').DeviceKeyManager} params.deviceKeyManager
   * @param {() => import('better-sqlite3-multiple-ciphers').Database | null} params.getRawDb
   * @param {string} [params.defaultServerPinnedPublicKey]
   */
  constructor({ deviceKeyManager, getRawDb, defaultServerPinnedPublicKey = null }) {
    if (!deviceKeyManager) {
      throw new Error('ElectronKeyStorePort requires a valid deviceKeyManager');
    }
    this.keyManager = deviceKeyManager;
    this.getRawDb = getRawDb || (() => null);
    this.defaultServerPinnedPublicKey = defaultServerPinnedPublicKey;
  }

  /**
   * Returns the enrolled unique device UUID.
   * @returns {Promise<string>}
   */
  async getDeviceId() {
    const db = this.getRawDb();
    if (db) {
      try {
        const row = db.prepare('SELECT device_id FROM device_identity LIMIT 1').get();
        if (row && row.device_id) {
          return row.device_id;
        }
      } catch {}
    }
    return '00000000-0000-0000-0000-000000000000';
  }

  /**
   * Returns device public key in PEM format.
   * @returns {Promise<string>}
   */
  async getDevicePublicKey() {
    if (typeof this.keyManager.getPublicKey === 'function') {
      return this.keyManager.getPublicKey();
    }
    if (typeof this.keyManager.getPublicKeyPem === 'function') {
      return this.keyManager.getPublicKeyPem();
    }
    return '';
  }

  /**
   * Signs a canonical UTF-8 payload using the device's safeStorage-wrapped private key.
   * Strictly sign-only: private key is never extracted or returned.
   *
   * @param {string} canonicalPayload
   * @returns {Promise<string>} Base64 ASN.1 DER signature
   */
  async sign(canonicalPayload) {
    return this.keyManager.sign(canonicalPayload);
  }

  /**
   * Returns pinned central server public key for lease and time-anchor verification.
   * Reads from encrypted SQLite table scoped_reference_data.
   *
   * @returns {Promise<string>}
   */
  async getServerPinnedPublicKey() {
    const db = this.getRawDb();
    if (db) {
      try {
        const row = db
          .prepare(
            'SELECT data FROM scoped_reference_data WHERE collection_name = ? AND item_id = ?'
          )
          .get('security', 'pinned_server_key');
        if (row && row.data) {
          const parsed = JSON.parse(row.data);
          if (parsed && parsed.publicKey) {
            return parsed.publicKey;
          }
        }
      } catch {}
    }
    if (this.defaultServerPinnedPublicKey) {
      return this.defaultServerPinnedPublicKey;
    }
    throw new Error('Server pinned public key is not configured');
  }

  /**
   * Updates pinned central server public key upon verified dual-signed rotation.
   *
   * @param {string} newKey
   * @returns {Promise<void>}
   */
  async updateServerPinnedPublicKey(newKey) {
    if (!newKey || typeof newKey !== 'string') {
      throw new Error('Invalid server public key format');
    }
    const db = this.getRawDb();
    if (!db) {
      throw new Error('Database unavailable to update pinned server public key');
    }

    const now = new Date().toISOString();
    const payload = JSON.stringify({ publicKey: newKey, updatedAt: now });

    db.prepare(`
      INSERT INTO scoped_reference_data (collection_name, item_id, data, version, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(collection_name, item_id) DO UPDATE SET
        data = excluded.data,
        version = scoped_reference_data.version + 1,
        updated_at = excluded.updated_at
    `).run('security', 'pinned_server_key', payload, 1, now);
  }
}

module.exports = {
  ElectronKeyStorePort,
};
