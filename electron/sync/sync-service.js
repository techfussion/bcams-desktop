/**
 * BCAMS Desktop — Main Process Sync Service
 *
 * Wires @bcams/core SyncOrchestrator, PushEngine, PullEngine, and OutboxStateMachine
 * to local production adapters in the Electron main process.
 * Manages push, pull, server check-in (lease, permission snapshot, time anchor),
 * and periodic device heartbeat.
 */

const { DEFAULT_DEV_API_ORIGIN } = require('../config/api-origin.constants');

class SyncService {
  constructor({
    encDb,
    storageAdapter,
    networkPort,
    keyStorePort,
    clockPort,
    cryptoPort,
    deviceManager = null,
    getApiBaseUrl = () => DEFAULT_DEV_API_ORIGIN,
    logger = null,
    notifyUi = () => { },
  }) {
    if (!encDb) throw new Error('SyncService requires encDb');
    if (!storageAdapter) throw new Error('SyncService requires storageAdapter');
    if (!networkPort) throw new Error('SyncService requires networkPort');
    if (!keyStorePort) throw new Error('SyncService requires keyStorePort');
    if (!clockPort) throw new Error('SyncService requires clockPort');

    this.encDb = encDb;
    this.storageAdapter = storageAdapter;
    this.networkPort = networkPort;
    this.keyStorePort = keyStorePort;
    this.clockPort = clockPort;
    this.cryptoPort = cryptoPort;
    this.deviceManager = deviceManager;
    this.getApiBaseUrl = getApiBaseUrl;
    this.logger = logger || console;
    this.notifyUi = notifyUi;

    this.orchestrator = null;
    this.pushEngine = null;
    this.pullEngine = null;
    this.outbox = null;
    this.isSyncing = false;
  }

  /**
   * Initializes the core sync subsystem and recovers any crashed SENDING items.
   */
  async initialize() {
    if (!this.orchestrator) {
      const { SyncOrchestrator } = await import('../../packages/core/dist/sync/sync-orchestrator.js');
      const { PushEngine } = await import('../../packages/core/dist/sync/push-engine.js');
      const { PullEngine } = await import('../../packages/core/dist/sync/pull-engine.js');
      const { OutboxStateMachine } = await import('../../packages/core/dist/outbox/state-machine.js');

      this.outbox = new OutboxStateMachine(this.storageAdapter, this.clockPort);
      const apiBase = typeof this.getApiBaseUrl === 'function' ? this.getApiBaseUrl() : this.getApiBaseUrl;

      this.pushEngine = new PushEngine(
        this.outbox,
        this.networkPort,
        this.keyStorePort,
        this.clockPort,
        `${apiBase}/sync/events`
      );

      this.pullEngine = new PullEngine(
        this.storageAdapter,
        this.networkPort,
        this.keyStorePort,
        `${apiBase}/sync/pull`
      );

      this.orchestrator = new SyncOrchestrator(this.pushEngine, this.pullEngine, this.outbox);
    }

    return await this.orchestrator.initialize();
  }

  getOrchestrator() {
    return this.orchestrator;
  }

  /**
   * Executes outbound batch push.
   */
  async push(batchSize = 50) {
    if (!this.pushEngine) await this.initialize();
    return await this.pushEngine.pushBatch(batchSize);
  }

  /**
   * Executes inbound delta pull.
   */
  async pull(limit = 100) {
    if (!this.pullEngine) await this.initialize();
    return await this.pullEngine.pullChanges(limit);
  }

  /**
   * Executes device check-in:
   * 1. Lease extension / verification (stores into offline_leases) 
   * 2. Permission snapshot update (stores into scoped_reference_data)
   * 3. Time calibration anchor (verifies server signature, stores in trusted_time)
   */
  async checkIn() {
    const rawDb = this.encDb ? this.encDb.getRawDb() : null;
    const deviceId = await this.keyStorePort.getDeviceId();

    const checkInResults = {
      lease: null,
      permissions: null,
      timeAnchor: null,
      gateSnapshot: null,
    };

    // 0. Unified Signed Server Check-In (POST /sync/check-in) for offline lease, hours/grace policy, and gate exit code
    try {
      const checkInRes = await this.networkPort.send({
        method: 'POST',
        url: '/sync/check-in',
        body: {
          bootId: this.clockPort?.getBootId ? this.clockPort.getBootId() : `boot-${Date.now()}`,
          deviceMonotonicMs: this.clockPort?.nowMonotonicMs ? this.clockPort.nowMonotonicMs() : 0,
        },
      });
      if ((checkInRes.status === 200 || checkInRes.status === 201) && checkInRes.data) {
        const leaseObj = checkInRes.data.offlineLease;
        const rawLeaseDoc = leaseObj?.leaseDocument;
        const leaseDoc =
          typeof rawLeaseDoc === 'string' ? JSON.parse(rawLeaseDoc) : rawLeaseDoc;

        if (rawDb && leaseObj?.expiresAt) {
          try {
            rawDb.prepare(`
              INSERT INTO offline_leases (id, user_id, role, granted_at, expires_at, signature, device_id)
              VALUES (?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(id) DO UPDATE SET
                expires_at = excluded.expires_at,
                signature = excluded.signature
            `).run(
              leaseObj.id || `lease-${deviceId}`,
              leaseDoc?.user?.id || 'system',
              leaseDoc?.roles?.[0] || 'GATE_TERMINAL',
              leaseObj.issuedAt || new Date().toISOString(),
              leaseObj.expiresAt,
              leaseObj.serverSignature || 'server-sig',
              deviceId
            );
            checkInResults.lease = leaseObj;
          } catch { }
        }

        if (leaseDoc?.gateSnapshot) {
          checkInResults.gateSnapshot = leaseDoc.gateSnapshot;
          if (
            leaseDoc.gateSnapshot.exitCode &&
            this.deviceManager &&
            typeof this.deviceManager.applySyncedExitCode === 'function'
          ) {
            this.deviceManager.applySyncedExitCode(leaseDoc.gateSnapshot.exitCode);
          }

          if (rawDb) {
            try {
              const policySnapshotData = {
                hours: leaseDoc.gateSnapshot.hours,
                clockInGraceMinutes:
                  leaseDoc.gateSnapshot.clockInGraceMinutes ?? leaseDoc.gateSnapshot.grace ?? 60,
                clockOutGraceMinutes:
                  leaseDoc.gateSnapshot.clockOutGraceMinutes ?? 60,
                timezone: leaseDoc.gateSnapshot.timezone || 'Africa/Lagos',
                exitCodeVersion: leaseDoc.gateSnapshot.exitCode?.version ?? 0,
              };
              rawDb.prepare(`
                INSERT INTO scoped_reference_data (collection_name, item_id, data, version, updated_at)
                VALUES ('gate_snapshot', 'current', ?, ?, ?)
                ON CONFLICT(collection_name, item_id) DO UPDATE SET
                  data = excluded.data,
                  version = excluded.version,
                  updated_at = excluded.updated_at
              `).run(
                JSON.stringify(policySnapshotData),
                Number(leaseDoc.policyVersion ?? 1),
                new Date().toISOString()
              );
            } catch { }
          }
        }
      }
    } catch (err) {
      if (this.logger?.warn) this.logger.warn(`Unified /sync/check-in notice: ${err.message}`);
    }

    // 1. Time Calibration Anchor
    try {
      const anchorRes = await this.networkPort.send({
        method: 'POST',
        url: '/devices/calibration/anchor',
        body: { deviceId },
      });
      if (anchorRes.status === 200 && anchorRes.data) {
        checkInResults.timeAnchor = anchorRes.data;
        if (rawDb && anchorRes.data.serverWallClock) {
          try {
            rawDb.prepare(`
              CREATE TABLE IF NOT EXISTS trusted_time (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL,
                updated_at TEXT NOT NULL
              )
            `).run();
            rawDb.prepare(`
              INSERT INTO trusted_time (key, value, updated_at)
              VALUES ('anchor', ?, ?)
              ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
            `).run(JSON.stringify(anchorRes.data), new Date().toISOString());
          } catch { }
        }
      }
    } catch (err) {
      if (this.logger?.warn) this.logger.warn(`Check-in time anchor notice: ${err.message}`);
    }

    // 2. Lease Renewal
    try {
      const leaseRes = await this.networkPort.send({
        method: 'GET',
        url: `/devices/${deviceId}/lease`,
      });
      if (leaseRes.status === 200 && leaseRes.data) {
        checkInResults.lease = leaseRes.data;
        if (rawDb && leaseRes.data.expiresAt) {
          try {
            rawDb.prepare(`
              INSERT INTO offline_leases (id, user_id, role, granted_at, expires_at, signature, device_id)
              VALUES (?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(id) DO UPDATE SET
                expires_at = excluded.expires_at,
                signature = excluded.signature
            `).run(
              leaseRes.data.id || `lease-${Date.now()}`,
              leaseRes.data.userId || 'system',
              leaseRes.data.role || 'WORKSTATION',
              leaseRes.data.grantedAt || new Date().toISOString(),
              leaseRes.data.expiresAt,
              leaseRes.data.signature || 'server-sig',
              deviceId
            );
          } catch { }
        }
      }
    } catch (err) {
      if (this.logger?.warn) this.logger.warn(`Check-in lease notice: ${err.message}`);
    }

    // 3. Permission Snapshot
    try {
      const permRes = await this.networkPort.send({
        method: 'GET',
        url: `/devices/${deviceId}/permissions`,
      });
      if (permRes.status === 200 && permRes.data) {
        checkInResults.permissions = permRes.data;
        if (rawDb) {
          try {
            rawDb.prepare(`
              INSERT INTO scoped_reference_data (collection_name, item_id, data, version, updated_at)
              VALUES ('permissions', 'device-permissions', ?, 1, ?)
              ON CONFLICT(collection_name, item_id) DO UPDATE SET
                data = excluded.data,
                updated_at = excluded.updated_at
            `).run(JSON.stringify(permRes.data), new Date().toISOString());
          } catch { }
        }
      }
    } catch (err) {
      if (this.logger?.warn) this.logger.warn(`Check-in permissions notice: ${err.message}`);
    }

    return checkInResults;
  }

  /**
   * Executes periodic device heartbeat reporting.
   */
  async heartbeat(metrics = {}) {
    if (this.deviceManager && typeof this.deviceManager.sendHeartbeat === 'function') {
      const apiBase = typeof this.getApiBaseUrl === 'function' ? this.getApiBaseUrl() : this.getApiBaseUrl;
      return await this.deviceManager.sendHeartbeat(apiBase, metrics);
    }
    return null;
  }

  /**
   * Executes complete bi-directional sync cycle + check-in.
   */
  async runFullCycle() {
    if (this.isSyncing) return { inProgress: true };
    this.isSyncing = true;
    try {
      if (!this.orchestrator) await this.initialize();
      const syncResult = await this.orchestrator.syncCycle();
      const checkInResult = await this.checkIn();
      return {
        ...syncResult,
        checkIn: checkInResult,
      };
    } finally {
      this.isSyncing = false;
    }
  }
}

module.exports = {
  SyncService,
};

