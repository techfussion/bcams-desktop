/**
 * BCAMS Desktop — Device Manager & Mode Enforcement
 *
 * Implements:
 * - Device identity lifecycle: UNENROLLED -> PENDING -> ACTIVE -> SUSPENDED -> REVOKED
 * - First-run enrollment challenge-response ceremony
 * - Server-confirmed mode determination: WORKSTATION vs GATE_TERMINAL
 * - Fail-closed main process mode enforcement on all IPC channels
 * - Continuous device heartbeat reporting, minimum-version enforcement, and scanner serial validation
 * - Remote revocation and atomic local wipe routine
 * - Admin PIN kiosk exit verification
 */

const os = require('os');
const crypto = require('crypto');
const { getChannelClass, CHANNEL_CLASSES } = require('../security-config');

const NO_SCANNER_SENTINEL = 'NO_SCANNER';
const LEGACY_PLACEHOLDER_SCANNER_SERIALS = new Set([
  'ZK-4500-DESKTOP-01',
  'UNVERIFIED-SCANNER',
  'ZK-UNKNOWN',
  'ZK-OPTICAL-SENSOR',
]);

function resolveEnrollmentScannerSerial(rawSerial) {
  if (typeof rawSerial !== 'string') return NO_SCANNER_SENTINEL;
  const trimmed = rawSerial.trim();
  if (!trimmed || LEGACY_PLACEHOLDER_SCANNER_SERIALS.has(trimmed)) {
    return NO_SCANNER_SENTINEL;
  }
  return trimmed;
}

function normalizeRealScannerSerial(rawSerial) {
  if (typeof rawSerial !== 'string') return null;
  const trimmed = rawSerial.trim();
  if (!trimmed || trimmed === NO_SCANNER_SENTINEL || LEGACY_PLACEHOLDER_SCANNER_SERIALS.has(trimmed)) {
    return null;
  }
  return trimmed;
}

// Channels classified by device mode trust boundaries
const WORKSTATION_ONLY_CHANNELS = new Set([
  'auth:storeTokens',
  'auth:setAccessToken',
  'auth:getAccessToken',
  'auth:refreshToken',
  'auth:clearTokens',
  'auth:hasSession',
  'auth:getDeepLinkPayload',
  'db:getReferenceData',
  'db:verifyOfflineCredentials',
]);

const GATE_ONLY_CHANNELS = new Set([
  'gate:clock',
  'gate:getTerminalState',
  'kiosk:enter',
  'kiosk:exit',
]);

const ENROLLMENT_AND_INFRA_CHANNELS = new Set([
  'app:getVersion',
  'app:getPlatform',
  'app:getSystemTime',
  'window:minimize',
  'window:maximize',
  'window:close',
  'scanner:getStatus',
  'scanner:connect',
  'scanner:disconnect',
  'scanner:setTransport',
  'scanner:cancelCapture',
  'device:getStatus',
  'device:getInfo',
  'device:enroll',
  'device:pollStatus',
  'device:reportUnknown',
  'device:signRequest',
]);

function isConfirmedDeviceNotFoundResponse(status, body) {
  if (status !== 404 && status !== 401 && status !== 403) return false;
  return Boolean(body && typeof body === 'object' && body.code === 'DEVICE_NOT_FOUND');
}

class ApiOriginNotConfiguredError extends Error {
  constructor(message = 'API origin not configured') {
    super(message);
    this.name = 'ApiOriginNotConfiguredError';
    this.code = 'API_ORIGIN_NOT_CONFIGURED';
  }
}

class DeviceManager {
  /**
   * @param {object} options
   * @param {import('./device-key-manager').DeviceKeyManager} options.keyManager
   * @param {() => any} options.getRawDb Function returning the raw better-sqlite3 database handle
   * @param {() => void} [options.onWipeComplete] Callback when wipe completes to re-initialize DB
   * @param {() => import('electron').BrowserWindow | null} [options.getMainWindow]
   * @param {string} [options.appVersion]
   * @param {object} [options.logger]
   */
  constructor({
    keyManager,
    getRawDb,
    onWipeComplete,
    getMainWindow = () => null,
    appVersion = '1.0.0',
    logger = console,
    storageDir = '',
  }) {
    this.keyManager = keyManager;
    this.getRawDb = getRawDb;
    this.onWipeComplete = onWipeComplete;
    this.getMainWindow = getMainWindow;
    this.appVersion = appVersion;
    this.logger = logger;
    this.storageDir = storageDir;

    this.cachedRecord = null;
    this.updateRequired = false;
    this.minVersion = null;
    this.registrationIssue = null;
    this.kioskExited = false;
  }

  /**
   * Reads current device record from SQLite `device_identity` table.
   * @returns {object|null}
   */
  getDeviceRecord() {
    try {
      const db = this.getRawDb();
      if (!db) return null;
      const row = db.prepare('SELECT * FROM device_identity LIMIT 1').get();
      this.cachedRecord = row || null;
      return row || null;
    } catch {
      return null;
    }
  }

  /**
   * Returns current high-level device state.
   */
  getState() {
    const record = this.getDeviceRecord();
    const hasKey = this.keyManager.hasKey();

    if (!record || !hasKey) {
      return {
        isEnrolled: false,
        status: 'UNENROLLED',
        deviceRole: null,
        deviceId: null,
        humanDeviceId: null,
        deviceName: null,
        publicKeyFingerprint: hasKey ? this.keyManager.getPublicKeyFingerprint() : null,
        scannerSerial: null,
        assignedLocation: null,
        updateRequired: this.updateRequired,
        minVersion: this.minVersion,
        appVersion: this.appVersion,
        registrationIssue: this.registrationIssue,
        hasExitCode: false,
        exitCodeVersion: 0,
        exitCodeLockedUntil: null,
        kioskActive: false,
      };
    }

    const kioskActive = Boolean(
      (record.status === 'ACTIVE' || record.status === 'DEVICE_UNKNOWN') &&
      record.device_role === 'GATE_TERMINAL' &&
      !this.kioskExited &&
      record.exit_code_hash,
    );

    const registrationIssue =
      this.registrationIssue ||
      (record.status === 'DEVICE_UNKNOWN'
        ? {
            code: 'DEVICE_NOT_FOUND',
            message:
              record.unknown_reason ||
              'This device is not recognised on the server. Reset device registration to re-enrol.',
          }
        : null);

    let unsyncedEventsCount = 0;
    const db = this.getRawDb();
    if (db) {
      try {
        const cntRow = db
          .prepare(
            "SELECT COUNT(*) AS cnt FROM outbox_events WHERE state IN ('pending', 'sending') AND (source_device_id IS NULL OR source_device_id = ?)",
          )
          .get(record.device_id);
        if (cntRow && typeof cntRow.cnt === 'number') {
          unsyncedEventsCount = cntRow.cnt;
        }
      } catch { }
    }

    return {
      isEnrolled: record.status !== 'UNENROLLED' && record.is_wiped === 0,
      status: record.status,
      deviceRole: record.device_role || null,
      deviceId: record.device_id,
      humanDeviceId: record.human_device_id || record.device_id,
      deviceName: record.device_name || null,
      publicKeyFingerprint: this.keyManager.getPublicKeyFingerprint(),
      scannerSerial: record.scanner_serial || null,
      assignedLocation: record.assigned_location || null,
      updateRequired: this.updateRequired,
      minVersion: this.minVersion,
      appVersion: this.appVersion,
      registrationIssue,
      unsyncedEventsCount,
      hasExitCode: Boolean(record.exit_code_hash),
      exitCodeVersion: Number(record.exit_code_version ?? 0),
      exitCodeLockedUntil: record.exit_code_locked_until || null,
      kioskActive,
    };
  }

  /**
   * Returns whether kiosk lockdown is currently active (not exited via exit code and has exit code configured).
   * @returns {boolean}
   */
  isKioskActive() {
    return this.getState().kioskActive;
  }

  /**
   * Transitions in-memory kiosk active state (false after valid exit code; true on re-entry).
   * @param {boolean} active
   */
  setKioskActive(active) {
    this.kioskExited = !active;
    this._notifyRendererStatusChanged();
    return this.getState();
  }

  /**
   * Returns current confirmed device mode: 'WORKSTATION', 'GATE_TERMINAL', or null.
   * @returns {'WORKSTATION'|'GATE_TERMINAL'|null}
   */
  getMode() {
    const state = this.getState();
    if (state.status !== 'ACTIVE') return null;
    return state.deviceRole;
  }

  /**
   * Asserts whether an IPC channel is permitted under the current device mode and class.
   * Fails closed with typed error `DEVICE_MODE_VIOLATION`, `DEVICE_NOT_ACTIVE`, or `CHANNEL_CLASS_UNDEFINED`.
   *
   * @param {string} channel
   */
  assertChannelAllowed(channel) {
    const channelClass = getChannelClass(channel);
    if (!channelClass) {
      throw new Error(`CHANNEL_CLASS_UNDEFINED: Channel '${channel}' has no declared security class.`);
    }

    const state = this.getState();
    const role = state.deviceRole;

    // 1. Gate Terminal mode prohibits Workstation/User Auth channels while kiosk is active
    if (role === 'GATE_TERMINAL' && (state.status === 'ACTIVE' || state.status === 'DEVICE_UNKNOWN') && !this.kioskExited) {
      if (WORKSTATION_ONLY_CHANNELS.has(channel) || channelClass === CHANNEL_CLASSES.USER) {
        throw new Error(`DEVICE_MODE_VIOLATION: Channel '${channel}' is prohibited on Gate Terminal devices.`);
      }
    }

    const isGateExitAllowed =
      channel === 'kiosk:exit' &&
      role === 'GATE_TERMINAL' &&
      (state.status === 'ACTIVE' ||
        state.status === 'DEVICE_UNKNOWN' ||
        state.status === 'SUSPENDED' ||
        state.status === 'REVOKED');

    // 2. Workstation mode prohibits Gate channels
    if (GATE_ONLY_CHANNELS.has(channel) && !isGateExitAllowed) {
      if (state.status !== 'ACTIVE') {
        throw new Error(`DEVICE_NOT_ACTIVE: Device status is '${state.status}'. Channel '${channel}' requires ACTIVE device.`);
      }
      if (role !== 'GATE_TERMINAL') {
        throw new Error(`DEVICE_MODE_VIOLATION: Channel '${channel}' is prohibited on Workstation devices.`);
      }
    }

    // 3. Device capability channels require an ACTIVE device (except Gate Terminal kiosk exit)
    if (channelClass === CHANNEL_CLASSES.DEVICE_CAPABILITY && !isGateExitAllowed) {
      if (state.status !== 'ACTIVE') {
        throw new Error(`DEVICE_NOT_ACTIVE: Device status is '${state.status}'. Channel '${channel}' requires ACTIVE device.`);
      }
    }

    // 4. Public and User channels require no active device (already verified role above)
  }

  /**
   * Requests an enrollment challenge from the backend
   * @param {string} apiBaseUrl
   */
  async requestEnrollmentChallenge(apiBaseUrl) {
    if (!apiBaseUrl || typeof apiBaseUrl !== 'string' || !apiBaseUrl.trim()) {
      throw new ApiOriginNotConfiguredError('API origin not configured');
    }
    const res = await fetch(`${apiBaseUrl}/devices/enroll/challenge`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Client-Platform': 'bcams-desktop',
      },
    });

    if (!res.ok) {
      const errorText = await res.text();
      throw new Error(`Failed to request enrollment challenge: ${res.status} ${errorText}`);
    }

    return await res.json();
  }

  /**
   * Submits first-run device enrollment challenge-response ceremony.
   *
   * @param {object} params
   * @param {string} params.apiBaseUrl
   * @param {string} params.enrollmentCode
   * @param {string} [params.scannerSerial]
   * @param {string} [params.scannerModel]
   */
  async enrollDevice({
    apiBaseUrl,
    enrollmentCode,
    scannerSerial = NO_SCANNER_SENTINEL,
    scannerModel = undefined,
  }) {
    if (!apiBaseUrl || typeof apiBaseUrl !== 'string' || !apiBaseUrl.trim()) {
      throw new ApiOriginNotConfiguredError('API origin not configured');
    }

    if (!enrollmentCode || typeof enrollmentCode !== 'string') {
      throw new Error('Valid Crockford Base32 enrollment code is required');
    }

    const normalizedCode = enrollmentCode.replace(/[^0-9A-Z]/gi, '').toUpperCase();
    if (!normalizedCode) {
      throw new Error('Valid Crockford Base32 enrollment code is required');
    }
    const resolvedScannerSerial = resolveEnrollmentScannerSerial(scannerSerial);
    const hasRealScanner = resolvedScannerSerial !== NO_SCANNER_SENTINEL;
    const resolvedScannerModel =
      hasRealScanner && typeof scannerModel === 'string' && scannerModel.trim()
        ? scannerModel.trim()
        : undefined;

    // 1. Get or generate ECDSA P-256 key pair (recover cleanly if local key file is corrupt after wipe)
    const existingRecord = this.getDeviceRecord();
    let keyInfo;
    if (this.keyManager.hasKey()) {
      try {
        keyInfo = this.keyManager.loadKey();
      } catch (err) {
        if (!existingRecord || existingRecord.status !== 'ACTIVE') {
          this.keyManager.wipeKey();
          keyInfo = this.keyManager.generateAndWrapKeyPair();
        } else {
          throw err;
        }
      }
    } else {
      keyInfo = this.keyManager.generateAndWrapKeyPair();
    }

    // 2. Request enrollment challenge
    const challengeData = await this.requestEnrollmentChallenge(apiBaseUrl);
    const challenge = challengeData.challenge;

    // 3. Sign proof of possession over exact wire payload value:
    // message = `${challenge}\n${normalizedCode}\n${fingerprint}\n${scannerSerial}`
    const proofMessage = `${challenge}\n${normalizedCode}\n${keyInfo.fingerprint}\n${resolvedScannerSerial}`;
    const proofOfPossession = this.keyManager.sign(proofMessage);

    // 4. Construct submission DTO
    const submission = {
      enrollmentCode: normalizedCode,
      publicKey: keyInfo.publicKey,
      scannerSerial: resolvedScannerSerial,
      ...(resolvedScannerModel ? { scannerModel: resolvedScannerModel } : {}),
      os: `${process.platform}-${process.arch}`,
      appVersion: this.appVersion,
      hostname: os.hostname(),
      hardwareFingerprint: crypto.createHash('sha256').update(os.hostname() + process.arch).digest('hex').substring(0, 32),
      challenge,
      proofOfPossession,
    };

    // 5. Submit enrollment to backend
    const res = await fetch(`${apiBaseUrl}/devices/enroll`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Client-Platform': 'bcams-desktop',
      },
      body: JSON.stringify(submission),
    });

    if (!res.ok) {
      const errText = await res.text();
      let friendlyMsg = `Enrollment submission rejected (${res.status})`;
      try {
        const parsed = JSON.parse(errText);
        if (parsed?.message) {
          friendlyMsg = Array.isArray(parsed.message) ? parsed.message.join(', ') : parsed.message;
        }
      } catch {
        if (errText) friendlyMsg = errText;
      }
      throw new Error(friendlyMsg);
    }

    this.registrationIssue = null;
    const result = await res.json();
    // Expected result: { deviceId, humanDeviceId, status: 'PENDING', publicKeyFingerprint, pendingExpiresAt }

    // 6. Record in local SQLite device_identity table
    const db = this.getRawDb();
    if (db) {
      this._ensureExitCodeColumns(db);
      db.prepare('DELETE FROM device_identity').run();
      db.prepare(`
        INSERT INTO device_identity (
          device_id, institution_id, public_key, enrolled_at, status,
          scanner_serial, human_device_id, is_wiped, updated_at, device_name
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
      `).run(
        result.deviceId,
        'DEFAULT',
        keyInfo.publicKey,
        new Date().toISOString(),
        'PENDING',
        hasRealScanner ? resolvedScannerSerial : null,
        result.humanDeviceId || result.deviceId,
        new Date().toISOString(),
        result.deviceName || null
      );
    }

    return this.getState();
  }

  /**
   * Polls device approval status from the backend.
   * When status becomes ACTIVE, issues scoped rotating token and sets device role.
   *
   * @param {string} apiBaseUrl
   */
  async pollStatus(apiBaseUrl) {
    if (!apiBaseUrl || typeof apiBaseUrl !== 'string' || !apiBaseUrl.trim()) {
      throw new ApiOriginNotConfiguredError('API origin not configured');
    }

    const record = this.getDeviceRecord();
    if (!record || !record.device_id) {
      return this.getState();
    }

    const deviceId = record.device_id;
    const res = await fetch(`${apiBaseUrl}/devices/status/${encodeURIComponent(deviceId)}`, {
      headers: { 'X-Client-Platform': 'bcams-desktop' },
    });

    if (!res.ok) {
      let errBody = null;
      try {
        errBody = await res.json();
      } catch {}

      if (isConfirmedDeviceNotFoundResponse(res.status, errBody)) {
        const localDeviceName = record.device_name || null;
        const msg = localDeviceName
          ? `Device ${localDeviceName} not found`
          : errBody?.message ||
            'Pending device record was not found on the server. Cancel and restart registration with a fresh enrollment code.';
        if (record.status === 'PENDING') {
          this.registrationIssue = {
            code: 'DEVICE_NOT_FOUND',
            message: msg,
          };
          this._notifyRendererStatusChanged();
          return this.getState();
        }
        return this.markDeviceUnknown(msg);
      }

      if (record.status === 'DEVICE_UNKNOWN') {
        this.registrationIssue = {
          code: 'DEVICE_NOT_FOUND',
          message:
            record.unknown_reason ||
            'This device is not recognised on the server. Reset device registration to re-enrol.',
        };
        return this.getState();
      }

      this.registrationIssue = {
        code: 'STATUS_CHECK_FAILED',
        message: errBody?.message || `Unable to verify device status with server (HTTP ${res.status}).`,
      };
      this._notifyRendererStatusChanged();
      return this.getState();
    }

    const data = await res.json();
    const serverStatus = data.status; // 'PENDING', 'EXPIRED', 'ACTIVE', 'SUSPENDED', 'REVOKED'

    if (data.expired || data.code === 'PENDING_EXPIRED' || serverStatus === 'EXPIRED') {
      this.registrationIssue = {
        code: 'PENDING_EXPIRED',
        message: 'Pending registration approval window has expired. Cancel and restart registration with a fresh enrollment code.',
      };
      this._notifyRendererStatusChanged();
      return this.getState();
    }

    this.registrationIssue = null;
    const db = this.getRawDb();

    // Handle transition to ACTIVE or missing/expired token refresh
    const isTokenStaleOrMissing = this._isDeviceTokenExpiringOrExpired(record);
    if (
      serverStatus === 'ACTIVE' &&
      (record.status !== 'ACTIVE' || (isTokenStaleOrMissing && this.keyManager.hasKey()))
    ) {
      this.registrationIssue = null;
      // 1. Issue device token (omit scannerSerial cleanly if none recorded/attached)
      const tokenResult = await this.issueDeviceToken(
        apiBaseUrl,
        deviceId,
        normalizeRealScannerSerial(record.scanner_serial) || undefined,
      );

      this._persistRefreshedToken(deviceId, tokenResult);

      if (tokenResult.exitCode || tokenResult.exitPinHash) {
        this.applySyncedExitCode(
          tokenResult.exitCode || {
            configured: Boolean(tokenResult.exitPinHash),
            hash: tokenResult.exitPinHash,
            version: 1,
          },
        );
      }

      this.cachedRecord = null;
      this._notifyRendererStatusChanged();
      return this.getState();
    }

    // Handle SUSPENDED
    if (serverStatus === 'SUSPENDED' && record.status !== 'SUSPENDED') {
      if (db) {
        db.prepare(`UPDATE device_identity SET status = 'SUSPENDED', updated_at = ? WHERE device_id = ?`)
          .run(new Date().toISOString(), deviceId);
      }
      this.cachedRecord = null;
      this._notifyRendererStatusChanged();
      return this.getState();
    }

    // Handle REVOKED -> Trigger wipe
    if (serverStatus === 'REVOKED') {
      await this.wipeDevice(apiBaseUrl);
      return this.getState();
    }

    return this.getState();
  }

  /**
   * Issues device token via POST /devices/token using dual-factor request signing.
   *
   * @param {string} apiBaseUrl
   * @param {string} deviceId
   * @param {string} [scannerSerial]
   */
  async issueDeviceToken(apiBaseUrl, deviceId, scannerSerial) {
    const timestamp = new Date().toISOString();
    const nonce = crypto.randomBytes(16).toString('hex');
    const pathUrl = '/devices/token';
    const method = 'POST';
    const normalizedSerial = normalizeRealScannerSerial(scannerSerial);
    const body = {
      deviceId,
      ...(normalizedSerial ? { scannerSerial: normalizedSerial } : {}),
    };

    const signature = this.keyManager.signRequest(method, pathUrl, body, timestamp, nonce);

    const res = await fetch(`${apiBaseUrl}${pathUrl}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Client-Platform': 'bcams-desktop',
        'x-bcams-signature': signature,
        'x-signature': signature,
        'x-device-signature': signature,
        'x-bcams-timestamp': timestamp,
        'x-timestamp': timestamp,
        'x-bcams-nonce': nonce,
        'x-nonce': nonce,
      },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const errText = await res.text();
      let errJson = null;
      try {
        errJson = JSON.parse(errText);
      } catch { }
      const err = new Error(`Device token issue rejected: ${res.status} ${errText}`);
      if (isConfirmedDeviceNotFoundResponse(res.status, errJson)) {
        err.code = 'DEVICE_NOT_FOUND';
      }
      throw err;
    }

    return await res.json();
    // Returns: { deviceToken, expiresIn, expiresAt, deviceRole, assignedLocation }
  }

  /**
   * Checks whether the stored device JWT is missing or expired (or within 30s of expiry).
   * Non-JWT test tokens without an explicit expiry are treated as valid until rejected.
   * @private
   */
  _isDeviceTokenExpiringOrExpired(record) {
    if (!record || !record.token) return true;
    const nowMs = Date.now();
    if (record.token_expires_at) {
      const expMs = new Date(record.token_expires_at).getTime();
      if (Number.isFinite(expMs) && expMs <= nowMs + 30000) {
        return true;
      }
    }
    const parts = String(record.token).split('.');
    if (parts.length === 3) {
      try {
        const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
        if (typeof payload?.exp === 'number') {
          return payload.exp * 1000 <= nowMs + 30000;
        }
      } catch {
        return true;
      }
    }
    return false;
  }

  /**
   * Persists refreshed active status, role metadata, and short-lived device token into SQLite.
   * @private
   */
  _persistRefreshedToken(deviceId, tokenResult) {
    const db = this.getRawDb();
    if (!db || !tokenResult) return;
    if (typeof this._ensureExitCodeColumns === 'function') {
      this._ensureExitCodeColumns(db);
    }
    db.prepare(`
      UPDATE device_identity SET
        status = 'ACTIVE',
        device_role = ?,
        assigned_location = ?,
        device_name = COALESCE(?, device_name),
        token = ?,
        token_expires_at = ?,
        updated_at = ?
      WHERE device_id = ?
    `).run(
      tokenResult.deviceRole || null,
      tokenResult.assignedLocation || null,
      tokenResult.deviceName || null,
      tokenResult.deviceToken,
      tokenResult.expiresAt || null,
      new Date().toISOString(),
      deviceId,
    );
    this.cachedRecord = null;
  }

  /**
   * Sends periodic device heartbeat to backend.
   * Attaches dual-factor request signature, refreshes expired device JWTs automatically,
   * and works in kiosk mode / without any signed-in user.
   *
   * @param {string} apiBaseUrl
   * @param {object} [metrics]
   */
  async sendHeartbeat(apiBaseUrl, metrics = {}) {
    if (!apiBaseUrl || typeof apiBaseUrl !== 'string' || !apiBaseUrl.trim()) {
      return null;
    }

    let record = this.getDeviceRecord();
    if (!record || record.status === 'DEVICE_UNKNOWN' || (record.status !== 'ACTIVE' && record.status !== 'SUSPENDED')) {
      return null;
    }

    // If locally marked SUSPENDED, poll status first so reactivation/revocation recovers promptly
    if (record.status === 'SUSPENDED') {
      await this.pollStatus(apiBaseUrl);
      record = this.getDeviceRecord();
      if (!record || record.status !== 'ACTIVE') {
        return null;
      }
    }

    const liveSerial = normalizeRealScannerSerial(metrics.scannerSerial);

    // Refresh expired/missing device token before sending when device key is available
    if (this._isDeviceTokenExpiringOrExpired(record) && this.keyManager?.hasKey()) {
      try {
        const refreshed = await this.issueDeviceToken(
          apiBaseUrl,
          record.device_id,
          liveSerial || normalizeRealScannerSerial(record.scanner_serial) || undefined,
        );
        this._persistRefreshedToken(record.device_id, refreshed);
        if (refreshed?.exitCode) {
          this.applySyncedExitCode(refreshed.exitCode);
        }
        record = this.getDeviceRecord() || { ...record, token: refreshed.deviceToken };
      } catch (tokenErr) {
        if (tokenErr?.code === 'DEVICE_NOT_FOUND') {
          this.markDeviceUnknown('This device is not recognised on the server. Reset device registration to re-enrol.');
          return null;
        }
        // Proceed with signed headers if available, or handle response below
      }
    }

    const payload = {
      appVersion: this.appVersion,
      localClockOffsetMs: metrics.localClockOffsetMs || 0,
      pendingEventsCount: metrics.pendingEventsCount || 0,
      rejectedEventsCount: metrics.rejectedEventsCount || 0,
      leaseState: metrics.leaseState || 'VALID',
      ...(metrics.oldestUnsyncedEventAt ? { oldestUnsyncedEventAt: metrics.oldestUnsyncedEventAt } : {}),
      ...(liveSerial ? { scannerSerial: liveSerial } : {}),
    };

    const sendSignedHeartbeatRequest = async (activeRecord) => {
      const headers = {
        'Content-Type': 'application/json',
        'X-Client-Platform': 'bcams-desktop',
      };

      if (activeRecord.token && !this._isDeviceTokenExpiringOrExpired(activeRecord)) {
        headers['Authorization'] = `Bearer ${activeRecord.token}`;
      }

      if (this.keyManager && typeof this.keyManager.hasKey === 'function' && this.keyManager.hasKey()) {
        const timestamp = new Date().toISOString();
        const nonce = crypto.randomBytes(16).toString('hex');
        const signature = this.keyManager.signRequest('POST', '/devices/heartbeat', payload, timestamp, nonce);
        headers['x-device-id'] = activeRecord.device_id;
        headers['x-bcams-timestamp'] = timestamp;
        headers['x-bcams-nonce'] = nonce;
        headers['x-bcams-signature'] = signature;
        headers['x-device-timestamp'] = timestamp;
        headers['x-device-nonce'] = nonce;
        headers['x-device-signature'] = signature;
      }

      return fetch(`${apiBaseUrl}/devices/heartbeat`, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      });
    };

    let res = await sendSignedHeartbeatRequest(record);

    if (!res.ok) {
      let errJson = null;
      try {
        errJson = await res.clone().json();
      } catch { }
      if (isConfirmedDeviceNotFoundResponse(res.status, errJson)) {
        this.markDeviceUnknown(errJson?.message || 'This device is not recognised on the server.');
        return null;
      }

      if (res.status === 401) {
        // Server rejected expired/rotated token: re-issue token and retry once if still ACTIVE
        if (this.keyManager?.hasKey()) {
          try {
            const refreshed = await this.issueDeviceToken(
              apiBaseUrl,
              record.device_id,
              liveSerial || normalizeRealScannerSerial(record.scanner_serial) || undefined,
            );
            this._persistRefreshedToken(record.device_id, refreshed);
            if (refreshed?.exitCode) {
              this.applySyncedExitCode(refreshed.exitCode);
            }
            const updatedRecord = this.getDeviceRecord() || { ...record, token: refreshed.deviceToken };
            res = await sendSignedHeartbeatRequest(updatedRecord);
          } catch (retryErr) {
            if (retryErr?.code === 'DEVICE_NOT_FOUND') {
              this.markDeviceUnknown('This device is not recognised on the server.');
              return null;
            }
            await this.pollStatus(apiBaseUrl);
          }
        } else {
          await this.pollStatus(apiBaseUrl);
        }
      } else if (res.status === 403) {
        // Suspended or revoked - re-poll lifecycle status
        await this.pollStatus(apiBaseUrl);
      }

      if (!res.ok) {
        try {
          const finalErr = await res.clone().json();
          if (isConfirmedDeviceNotFoundResponse(res.status, finalErr)) {
            this.markDeviceUnknown(finalErr?.message || 'This device is not recognised on the server.');
          }
        } catch { }
        return null;
      }
    }

    const data = await res.json();
    // Expected: { status, updateRequired, minVersion, serverTime, wipe, leaseExpiresAt }

    if (liveSerial && liveSerial !== record.scanner_serial) {
      try {
        const db = this.getRawDb();
        if (db) {
          db.prepare('UPDATE device_identity SET scanner_serial = ?, updated_at = ? WHERE device_id = ?').run(
            liveSerial,
            new Date().toISOString(),
            record.device_id,
          );
          this.cachedRecord = null;
        }
      } catch { }
    }

    if (data.minVersion) {
      this.minVersion = data.minVersion;
    }

    if (data.updateRequired || (data.minVersion && this._isVersionOutdated(this.appVersion, data.minVersion))) {
      this.updateRequired = true;
      this._notifyRendererUpdateRequired();
    }

    if (data.wipe) {
      await this.wipeDevice(apiBaseUrl);
    }

    if (
      data.exitCodeVersion !== undefined &&
      record &&
      Number(data.exitCodeVersion) !== Number(record.exit_code_version ?? 0) &&
      record.device_role === 'GATE_TERMINAL' &&
      this.keyManager.hasKey()
    ) {
      try {
        const refreshed = await this.issueDeviceToken(
          apiBaseUrl,
          record.device_id,
          record.scanner_serial,
        );
        this._persistRefreshedToken(record.device_id, refreshed);
        if (refreshed?.exitCode) {
          this.applySyncedExitCode(refreshed.exitCode);
        }
      } catch { }
    }

    return data;
  }

  /**
   * Executes atomic device wipe upon revocation.
   * Shreds device key, drops local encrypted database, purges templates, and resets to unenrolled.
   *
   * @param {string} [apiBaseUrl]
   */
  async wipeDevice(apiBaseUrl) {
    this.logger.warn('[DeviceManager] Executing remote wipe routine per server revocation directive.');

    // 1. Wipe device key
    this.keyManager.wipeKey();

    // 2. Best-effort acknowledge wipe to server
    if (apiBaseUrl) {
      try {
        const record = this.getDeviceRecord();
        if (record && record.token) {
          await fetch(`${apiBaseUrl}/devices/wipe-ack`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Client-Platform': 'bcams-desktop',
              'Authorization': `Bearer ${record.token}`,
            },
          });
        }
      } catch { }
    }

    // 3. Mark wiped in SQLite if still open
    try {
      const db = this.getRawDb();
      if (db) {
        db.prepare('DELETE FROM device_identity').run();
        db.prepare('DELETE FROM outbox_events').run();
        db.prepare('DELETE FROM encrypted_templates').run();
        db.prepare('DELETE FROM scoped_reference_data').run();
      }
    } catch { }

    // 4. Notify onWipeComplete to close DB and unlink files
    if (typeof this.onWipeComplete === 'function') {
      try {
        this.onWipeComplete();
      } catch (err) {
        this.logger.error(`Error in onWipeComplete callback: ${err.message}`);
      }
    }

    this.cachedRecord = null;
    this.registrationIssue = null;
    this._notifyRendererStatusChanged();
    return this.getState();
  }

  getDeviceToken() {
    const record = this.getDeviceRecord();
    if (!record || record.status !== 'ACTIVE' || this._isDeviceTokenExpiringOrExpired(record)) {
      return null;
    }
    return record.token || null;
  }

  /**
   * Transitions an existing enrolled device into persistent DEVICE_UNKNOWN state
   * strictly upon server-confirmed DEVICE_NOT_FOUND. Preserves all outbox events and local DB.
   */
  markDeviceUnknown(
    reason = 'This device is not recognised on the server. Reset device registration to re-enrol.',
  ) {
    const record = this.getDeviceRecord();
    if (!record || record.status === 'REVOKED') {
      return this.getState();
    }
    const nowIso = new Date().toISOString();
    const db = this.getRawDb();
    if (db) {
      if (typeof this._ensureExitCodeColumns === 'function') {
        this._ensureExitCodeColumns(db);
      }
      try {
        db.prepare(`
          UPDATE device_identity SET
            status = 'DEVICE_UNKNOWN',
            unknown_reason = ?,
            unknown_detected_at = COALESCE(unknown_detected_at, ?),
            updated_at = ?
          WHERE device_id = ?
        `).run(reason, nowIso, nowIso, record.device_id);
      } catch {
        try {
          db.prepare(`UPDATE device_identity SET status = 'DEVICE_UNKNOWN', updated_at = ? WHERE device_id = ?`).run(
            nowIso,
            record.device_id,
          );
        } catch { }
      }
      this.cachedRecord = null;
    }
    this.registrationIssue = {
      code: 'DEVICE_NOT_FOUND',
      message: reason,
    };
    this._notifyRendererStatusChanged();
    return this.getState();
  }

  /**
   * Cancels and resets a local pending, failed, or unknown device registration so the device
   * can cleanly restart enrollment with a fresh enrollment code, preserving any queued outbox events.
   */
  async resetRegistration() {
    const record = this.getDeviceRecord();
    const state = this.getState();
    const isPending = state.status === 'PENDING' || record?.status === 'PENDING';
    const isUnknown = state.status === 'DEVICE_UNKNOWN' || record?.status === 'DEVICE_UNKNOWN';
    const isFailed =
      state.status === 'FAILED' ||
      record?.status === 'FAILED' ||
      Boolean(this.registrationIssue);

    if (!isPending && !isFailed && !isUnknown) {
      throw new Error(
        `Cannot reset device registration: device is not in a pending or failed state (current status: ${state.status}).`
      );
    }

    this.logger.warn('[DeviceManager] Resetting local device registration (preserving outbox events).');
    this.keyManager.wipeKey();
    let preservedUnsyncedCount = 0;
    try {
      const db = this.getRawDb();
      if (db) {
        if (record?.device_id) {
          try {
            db.prepare(`
              UPDATE outbox_events
              SET source_device_id = COALESCE(source_device_id, ?)
              WHERE state IN ('pending', 'sending')
            `).run(record.device_id);
          } catch { }
        }
        try {
          const cntRow = db
            .prepare("SELECT COUNT(*) AS cnt FROM outbox_events WHERE state IN ('pending', 'sending')")
            .get();
          preservedUnsyncedCount = Number(cntRow?.cnt || 0);
        } catch { }
        db.prepare('DELETE FROM device_identity').run();
      }
    } catch {}
    this.cachedRecord = null;
    this.registrationIssue = null;
    this.kioskExited = false;
    this._notifyRendererStatusChanged();
    return {
      success: true,
      ...this.getState(),
      preservedUnsyncedCount,
    };
  }

  /**
   * Ensures exit code and unknown-device metadata columns exist on device_identity (backward compatibility if DB wasn't opened via Migrator).
   * @private
   */
  _ensureExitCodeColumns(db) {
    try {
      const cols = db.prepare(`PRAGMA table_info('device_identity')`).all();
      const names = new Set((cols || []).map((c) => c.name));
      const addCol = (name, defSql) => {
        if (!names.has(name)) {
          db.prepare(`ALTER TABLE device_identity ADD COLUMN ${name} ${defSql}`).run();
        }
      };
      addCol('exit_code_hash', 'TEXT');
      addCol('exit_code_salt', 'TEXT');
      addCol('exit_code_version', 'INTEGER NOT NULL DEFAULT 0');
      addCol('exit_code_set_at', 'TEXT');
      addCol('exit_code_failed_attempts', 'INTEGER NOT NULL DEFAULT 0');
      addCol('exit_code_locked_until', 'TEXT');
      addCol('device_name', 'TEXT');
      addCol('unknown_reason', 'TEXT');
      addCol('unknown_detected_at', 'TEXT');
    } catch { }
  }

  /**
   * Applies server-synced Gate Terminal exit code hash/salt/version into encrypted local SQLite.
   * Rejects downgrade when incoming version < current local version.
   * @param {object|null} exitCodeMeta
   * @returns {boolean} True if applied cleanly
   */
  applySyncedExitCode(exitCodeMeta) {
    if (!exitCodeMeta || typeof exitCodeMeta !== 'object') return false;
    const db = this.getRawDb();
    if (!db) return false;
    this._ensureExitCodeColumns(db);

    const record = this.getDeviceRecord();
    if (!record) return false;

    const currentVersion = Number(record.exit_code_version ?? 0);
    const incomingVersion = Number(exitCodeMeta.version ?? (exitCodeMeta.hash ? 1 : 0));
    const configured =
      exitCodeMeta.configured !== undefined
        ? Boolean(exitCodeMeta.configured && exitCodeMeta.hash)
        : Boolean(exitCodeMeta.hash);

    if (incomingVersion < currentVersion) {
      return false;
    }
    if (
      incomingVersion === currentVersion &&
      Boolean(record.exit_code_hash) === configured &&
      (!configured || record.exit_code_hash === exitCodeMeta.hash)
    ) {
      return false;
    }

    const now = new Date().toISOString();
    const versionChanged = incomingVersion !== currentVersion || !configured;

    db.prepare(`
      UPDATE device_identity SET
        exit_code_hash = ?,
        exit_code_salt = ?,
        exit_code_version = ?,
        exit_code_set_at = ?,
        exit_code_failed_attempts = CASE WHEN ? = 1 THEN 0 ELSE exit_code_failed_attempts END,
        exit_code_locked_until = CASE WHEN ? = 1 THEN NULL ELSE exit_code_locked_until END,
        updated_at = ?
      WHERE device_id = ?
    `).run(
      configured ? exitCodeMeta.hash : null,
      configured ? (exitCodeMeta.salt || null) : null,
      incomingVersion,
      configured ? (exitCodeMeta.setAt || now) : null,
      versionChanged ? 1 : 0,
      versionChanged ? 1 : 0,
      now,
      record.device_id
    );

    this.cachedRecord = null;
    this._notifyRendererStatusChanged();
    return true;
  }

  /**
   * Queues a tamper-evident security audit event in the outbox (never contains plaintext exit code).
   * @private
   */
  async _queueKioskExitAuditEvent(db, eventType, metadata) {
    if (!db || !this.keyManager?.hasKey?.()) return;
    try {
      const record = this.getDeviceRecord();
      if (!record?.device_id) return;
      const { appendOutboxEventTransaction } = require('../storage/repositories/outbox.repository');
      const claimedTime = new Date().toISOString();
      await appendOutboxEventTransaction(db, {
        deviceId: record.device_id,
        eventType,
        aggregateId: record.device_id,
        createdAt: claimedTime,
        wireEnvelope: {
          claimedTime,
          monotonicMs: 0,
          bootId: `kiosk-${os.hostname()}`,
          metadata,
        },
        payload: {
          claimedTime,
          bootId: `kiosk-${os.hostname()}`,
          metadata,
        },
        signer: (canonical) => this.keyManager.sign(canonical),
      });
    } catch { }
  }

  /**
   * Verifies Gate Terminal Exit Code with offline Argon2id verification,
   * 5-attempt lockout (15m), and signed outbox audit telemetry on failures.
   *
   * @param {string} pin
   * @returns {Promise<{ valid: boolean, locked?: boolean, remainingLockMs?: number, notConfigured?: boolean, failedAttempts?: number, exitCodeVersion?: number, reason?: string }>}
   */
  async verifyKioskExitCode(pin) {
    const MAX_ATTEMPTS = 5;
    const LOCKOUT_MS = 15 * 60 * 1000;

    if (!pin || typeof pin !== 'string') {
      return { valid: false, reason: 'Exit code is required.' };
    }

    const db = this.getRawDb();
    if (!db) {
      return { valid: false, notConfigured: true, reason: 'Local security store unavailable.' };
    }
    this._ensureExitCodeColumns(db);

    const record = this.getDeviceRecord();
    if (!record || !record.exit_code_hash) {
      return {
        valid: false,
        notConfigured: true,
        reason: 'Exit code not configured. Contact your Super Administrator.',
      };
    }

    const nowMs = Date.now();
    if (record.exit_code_locked_until) {
      const lockUntilMs = Date.parse(record.exit_code_locked_until);
      if (Number.isFinite(lockUntilMs) && lockUntilMs > nowMs) {
        return {
          valid: false,
          locked: true,
          remainingLockMs: lockUntilMs - nowMs,
          reason: 'Kiosk exit is temporarily locked after repeated invalid attempts. Try again later.',
        };
      }
    }

    const { verifyOfflinePassword } = require('../storage/credential-verifier');
    const matched = await verifyOfflinePassword(pin.trim(), record.exit_code_hash);
    const version = Number(record.exit_code_version ?? 0);

    if (matched) {
      db.prepare(`
        UPDATE device_identity
        SET exit_code_failed_attempts = 0, exit_code_locked_until = NULL, updated_at = ?
        WHERE device_id = ?
      `).run(new Date().toISOString(), record.device_id);
      this.cachedRecord = null;
      await this._queueKioskExitAuditEvent(db, 'KIOSK_EXIT_SUCCESS', { exitCodeVersion: version });
      return { valid: true, exitCodeVersion: version };
    }

    const nextAttempts = Number(record.exit_code_failed_attempts ?? 0) + 1;
    const triggerLock = nextAttempts >= MAX_ATTEMPTS;
    const lockedUntil = triggerLock ? new Date(nowMs + LOCKOUT_MS).toISOString() : null;

    db.prepare(`
      UPDATE device_identity
      SET exit_code_failed_attempts = ?, exit_code_locked_until = ?, updated_at = ?
      WHERE device_id = ?
    `).run(triggerLock ? 0 : nextAttempts, lockedUntil, new Date().toISOString(), record.device_id);
    this.cachedRecord = null;

    await this._queueKioskExitAuditEvent(db, 'KIOSK_EXIT_FAILED', {
      exitCodeVersion: version,
      failedAttempts: nextAttempts,
      lockedUntil,
      reason: triggerLock ? 'LOCKOUT_TRIGGERED' : 'INVALID_EXIT_CODE',
    });

    return {
      valid: false,
      locked: triggerLock,
      remainingLockMs: triggerLock ? LOCKOUT_MS : 0,
      failedAttempts: nextAttempts,
      exitCodeVersion: version,
      reason: triggerLock
        ? 'Too many failed exit attempts. Kiosk exit locked for 15 minutes.'
        : `Invalid exit code (${nextAttempts}/${MAX_ATTEMPTS} failed attempts).`,
    };
  }

  /**
   * Verifies Admin PIN / Gate Exit Code for kiosk exit.
   *
   * @param {string} pin
   * @returns {Promise<boolean>}
   */
  async verifyAdminPin(pin) {
    if (!pin || typeof pin !== 'string') return false;

    const record = this.getDeviceRecord();
    if (record?.exit_code_hash) {
      const res = await this.verifyKioskExitCode(pin);
      return Boolean(res.valid);
    }

    // Legacy fallback: explicit hashed offline admin credential (never hardcoded PINs)
    try {
      const db = this.getRawDb();
      if (db) {
        const adminCred = db.prepare("SELECT password_hash FROM offline_credentials WHERE username = 'admin' LIMIT 1").get();
        if (adminCred && adminCred.password_hash) {
          const { verifyOfflinePassword } = require('../storage/credential-verifier');
          return await verifyOfflinePassword(pin, adminCred.password_hash);
        }
      }
    } catch { }

    // D1 / DEC-10: Hardcoded fallback PIN removed. A gate terminal without a configured verifier strictly refuses exit.
    return false;
  }

  /**
   * Semver comparison: returns true if current version is less than minVersion.
   * @private
   */
  _isVersionOutdated(current, minVersion) {
    if (!current || !minVersion) return false;
    const cParts = current.split('.').map((p) => parseInt(p, 10) || 0);
    const mParts = minVersion.split('.').map((p) => parseInt(p, 10) || 0);

    for (let i = 0; i < 3; i++) {
      if ((cParts[i] || 0) < (mParts[i] || 0)) return true;
      if ((cParts[i] || 0) > (mParts[i] || 0)) return false;
    }
    return false;
  }

  /**
   * Notifies renderer window that device status has changed.
   * @private
   */
  _notifyRendererStatusChanged() {
    const win = this.getMainWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send('device:statusChanged', this.getState());
    }
  }

  /**
   * Notifies renderer window that an update is required.
   * @private
   */
  _notifyRendererUpdateRequired() {
    const win = this.getMainWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send('device:updateRequired', {
        minVersion: this.minVersion,
        currentVersion: this.appVersion,
      });
    }
  }
}

module.exports = {
  DeviceManager,
  ApiOriginNotConfiguredError,
  isConfirmedDeviceNotFoundResponse,
  WORKSTATION_ONLY_CHANNELS,
  GATE_ONLY_CHANNELS,
  ENROLLMENT_AND_INFRA_CHANNELS,
  NO_SCANNER_SENTINEL,
  normalizeRealScannerSerial,
};

