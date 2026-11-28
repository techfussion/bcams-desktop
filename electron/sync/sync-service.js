/**
 * BCAMS Desktop — Main Process Sync Service
 *
 * Wires @bcams/core SyncOrchestrator, PushEngine, PullEngine, and OutboxStateMachine
 * to local production adapters in the Electron main process.
 * Manages push, pull, server check-in (lease, permission snapshot, time anchor),
 * and periodic device heartbeat.
 */

const { DEFAULT_DEV_API_ORIGIN } = require('../config/api-origin.constants');

const BACKOFF_DELAYS_MS = [2000, 4000, 8000, 16000, 32000, 60000];

class SyncService {
  constructor({
    encDb,
    storageAdapter,
    networkPort,
    keyStorePort,
    clockPort,
    cryptoPort,
    deviceManager = null,
    templateCacheManager = null,
    decryptBiometricPackage = null,
    isOnline = () => true,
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
    this.templateCacheManager = templateCacheManager;
    this.decryptBiometricPackage = typeof decryptBiometricPackage === 'function' ? decryptBiometricPackage : null;
    this.isOnline = typeof isOnline === 'function' ? isOnline : () => true;
    this.getApiBaseUrl = getApiBaseUrl;
    this.logger = logger || console;
    this.notifyUi = notifyUi;

    this.orchestrator = null;
    this.pushEngine = null;
    this.pullEngine = null;
    this.outbox = null;
    this.isSyncing = false;
    this._syncQueued = false;
    this._activeCyclePromise = null;
    this._retryTimer = null;
    this._retryAttempt = 0;
    this._stopped = false;
    this.lastSyncAt = null;
  }

  _clearRetryTimer() {
    if (this._retryTimer) {
      clearTimeout(this._retryTimer);
      this._retryTimer = null;
    }
  }

  _countActivePending() {
    const rawDb = this.encDb ? this.encDb.getRawDb() : null;
    if (!rawDb) return 0;
    try {
      const devState = this.deviceManager?.getState?.();
      const devId = devState?.deviceId || null;
      if (devId) {
        const row = rawDb
          .prepare(
            "SELECT COUNT(*) AS cnt FROM outbox_events WHERE state IN ('pending', 'sending') AND (source_device_id IS NULL OR source_device_id = ?)",
          )
          .get(devId);
        return Number(row?.cnt || 0);
      }
      const row = rawDb.prepare("SELECT COUNT(*) AS cnt FROM outbox_events WHERE state IN ('pending', 'sending')").get();
      return Number(row?.cnt || 0);
    } catch {
      return 0;
    }
  }

  _scheduleBackoffRetry(reason = 'retry') {
    if (this._stopped) return;
    const state = this.deviceManager?.getState?.();
    if (state && state.status !== 'ACTIVE') {
      this._clearRetryTimer();
      return;
    }
    if (!this.isOnline() || this._countActivePending() === 0) {
      this._clearRetryTimer();
      return;
    }
    if (this._retryTimer) return;
    const delayMs = BACKOFF_DELAYS_MS[Math.min(this._retryAttempt, BACKOFF_DELAYS_MS.length - 1)];
    this._retryAttempt += 1;
    this._retryTimer = setTimeout(() => {
      this._retryTimer = null;
      if (this._stopped) return;
      this.runFullCycle().catch(() => { });
    }, delayMs);
    if (typeof this._retryTimer.unref === 'function') {
      this._retryTimer.unref();
    }
  }

  stop() {
    this._stopped = true;
    this._clearRetryTimer();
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

      const deviceNetworkAdapter = {
        send: async (req) => this.networkPort.send({ ...req, deviceAuthOnly: true }),
      };

      const pullNetworkAdapter = {
        send: async (req) => {
          const res = await this.networkPort.send({ ...req, deviceAuthOnly: true });
          if (res && res.status === 200 && res.data && Array.isArray(res.data.changes)) {
            const mappedChanges = res.data.changes.map((c) => ({
              id: c.id || String(c.sequenceNumber || c.entityId),
              sequenceNumber: String(c.sequenceNumber ?? '0'),
              entityType: c.entityType,
              entityId: c.entityId,
              operation: c.operation || c.changeType || 'UPDATE',
              payload: c.payload || {},
              deletedAt: c.deletedAt,
            }));
            const mappedTombstones = Array.isArray(res.data.tombstones)
              ? res.data.tombstones.map((t) => ({
                  id: `tomb-${t.sequenceNumber || t.entityId}`,
                  sequenceNumber: String(t.sequenceNumber ?? '0'),
                  entityType: t.entityType,
                  entityId: t.entityId,
                  operation: 'DELETE',
                  deletedAt: t.createdAt || new Date().toISOString(),
                  payload: {},
                }))
              : [];
            return {
              ...res,
              data: {
                ...res.data,
                changes: [...mappedChanges, ...mappedTombstones],
                latestSequenceNumber: String(
                  res.data.nextCursor ?? res.data.latestSequenceNumber ?? res.data.cursor ?? '0',
                ),
                hasMore: Boolean(res.data.hasMore),
              },
            };
          }
          return res;
        },
      };

      this.pushEngine = new PushEngine(
        this.outbox,
        deviceNetworkAdapter,
        this.keyStorePort,
        this.clockPort,
        `${apiBase}/sync/events`
      );

      this.pullEngine = new PullEngine(
        this.storageAdapter,
        pullNetworkAdapter,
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
   * Executes outbound batch push (draining queued batches sequentially).
   */
  async push(batchSize = 50) {
    if (!this.pushEngine) await this.initialize();
    let totalProcessed = 0;
    let acknowledgedCount = 0;
    let rejectedCount = 0;
    let quarantinedCount = 0;
    let lastRes = null;

    while (true) {
      lastRes = await this.pushEngine.pushBatch(batchSize);
      totalProcessed += lastRes.totalProcessed || 0;
      acknowledgedCount += lastRes.acknowledgedCount || 0;
      rejectedCount += lastRes.rejectedCount || 0;
      quarantinedCount += lastRes.quarantinedCount || 0;

      if (lastRes.networkError || (lastRes.statusCode && lastRes.statusCode >= 400)) {
        break;
      }
      if ((lastRes.totalProcessed || 0) < batchSize || this._countActivePending() === 0) {
        break;
      }
    }

    return {
      ...(lastRes || { totalProcessed: 0, acknowledgedCount: 0, rejectedCount: 0, quarantinedCount: 0 }),
      totalProcessed,
      acknowledgedCount,
      rejectedCount,
      quarantinedCount,
    };
  }

  /**
   * Executes inbound delta pull.
   */
  async pull(limit = 100) {
    if (!this.pullEngine) await this.initialize();
    let totalApplied = 0;
    let lastRes = null;
    for (let page = 0; page < 10; page++) {
      lastRes = await this.pullEngine.pullChanges(limit);
      totalApplied += lastRes.appliedCount || 0;
      if (!lastRes.hasMore) break;
    }
    return {
      ...(lastRes || { appliedCount: 0, latestCursor: '0', hasMore: false }),
      appliedCount: totalApplied,
    };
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
        deviceAuthOnly: true,
        body: {
          bootId: this.clockPort?.getBootId ? this.clockPort.getBootId() : `boot-${Date.now()}`,
          deviceMonotonicMs: this.clockPort?.nowMonotonicMs ? this.clockPort.nowMonotonicMs() : 0,
        },
      });
      if ((checkInRes.status === 200 || checkInRes.status === 201) && checkInRes.data) {
        if (
          checkInRes.data.policySnapshot?.serverPublicKey &&
          typeof this.keyStorePort?.updateServerPinnedPublicKey === 'function'
        ) {
          try {
            await this.keyStorePort.updateServerPinnedPublicKey(checkInRes.data.policySnapshot.serverPublicKey);
          } catch { }
        }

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
              leaseObj.id || leaseObj.leaseId || `lease-${deviceId}`,
              leaseDoc?.user?.id || leaseDoc?.user || 'system',
              leaseDoc?.roles?.[0] || 'GATE_TERMINAL',
              leaseObj.issuedAt || new Date().toISOString(),
              leaseObj.expiresAt,
              leaseObj.serverSignature || 'server-sig',
              deviceId
            );
            checkInResults.lease = leaseObj;
          } catch { }
        }

        const gateSnapshot = leaseDoc?.gateSnapshot || checkInRes.data.gateSnapshot;
        if (gateSnapshot) {
          checkInResults.gateSnapshot = gateSnapshot;
          if (
            gateSnapshot.exitCode &&
            this.deviceManager &&
            typeof this.deviceManager.applySyncedExitCode === 'function'
          ) {
            this.deviceManager.applySyncedExitCode(gateSnapshot.exitCode);
          }

          if (rawDb) {
            const syncNowIso = new Date().toISOString();
            try {
              const policySnapshotData = {
                hours: gateSnapshot.hours,
                clockInGraceMinutes:
                  gateSnapshot.clockInGraceMinutes ?? gateSnapshot.grace ?? 60,
                clockOutGraceMinutes:
                  gateSnapshot.clockOutGraceMinutes ?? 60,
                timezone: gateSnapshot.timezone || 'Africa/Lagos',
                exitCodeVersion: gateSnapshot.exitCode?.version ?? 0,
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
                Number(leaseDoc?.policyVersion ?? 1),
                syncNowIso
              );
              rawDb.prepare(`
                INSERT INTO scoped_reference_data (collection_name, item_id, data, version, updated_at)
                VALUES ('policies', 'punctuality', ?, ?, ?)
                ON CONFLICT(collection_name, item_id) DO UPDATE SET
                  data = excluded.data,
                  version = excluded.version,
                  updated_at = excluded.updated_at
              `).run(
                JSON.stringify({
                  hours: policySnapshotData.hours,
                  clockInGraceMinutes: policySnapshotData.clockInGraceMinutes,
                  clockOutGraceMinutes: policySnapshotData.clockOutGraceMinutes,
                  grace: policySnapshotData.clockInGraceMinutes,
                  timezone: policySnapshotData.timezone,
                }),
                Number(leaseDoc?.policyVersion ?? 1),
                syncNowIso
              );
            } catch { }

            if (Array.isArray(gateSnapshot.roster)) {
              try {
                const seenStaffIds = [];
                const upsertStaffStmt = rawDb.prepare(`
                  INSERT INTO scoped_reference_data (collection_name, item_id, data, version, updated_at)
                  VALUES ('staff', ?, ?, 1, ?)
                  ON CONFLICT(collection_name, item_id) DO UPDATE SET
                    data = excluded.data,
                    version = version + 1,
                    updated_at = excluded.updated_at
                `);
                for (const s of gateSnapshot.roster) {
                  const staffItemId = s.personId || s.person?.id || s.id;
                  if (!staffItemId) continue;
                  seenStaffIds.push(staffItemId);
                  const fullName =
                    [s.person?.firstName, s.person?.lastName].filter(Boolean).join(' ').trim() ||
                    s.fullName ||
                    'Staff Member';
                  upsertStaffStmt.run(
                    staffItemId,
                    JSON.stringify({
                      id: staffItemId,
                      staffRecordId: s.id,
                      personId: staffItemId,
                      staffId: s.staffNumber || s.staffId || staffItemId,
                      staffNumber: s.staffNumber || s.staffId || staffItemId,
                      fullName,
                      departmentName: s.department?.name || s.departmentName || 'Staff Directory',
                    }),
                    syncNowIso
                  );
                }
                if (seenStaffIds.length > 0) {
                  const placeholders = seenStaffIds.map(() => '?').join(',');
                  rawDb
                    .prepare(`DELETE FROM scoped_reference_data WHERE collection_name = 'staff' AND item_id NOT IN (${placeholders})`)
                    .run(...seenStaffIds);
                }
              } catch { }
            }
          }
        }
      }
    } catch (err) {
      if (this.logger?.warn) this.logger.warn(`Unified /sync/check-in notice: ${err.message}`);
    }

    // 0b. Download and decrypt biometric template package when decryptor is configured
    try {
      const pkgRes = await this.networkPort.send({
        method: 'GET',
        url: `/sync/templates/package?deviceId=${encodeURIComponent(deviceId)}`,
        deviceAuthOnly: true,
      });
      if (
        pkgRes.status === 200 &&
        pkgRes.data &&
        pkgRes.data.encryptedPayload &&
        this.decryptBiometricPackage
      ) {
        const decryptedPkg = await this.decryptBiometricPackage(pkgRes.data);
        const tplList = Array.isArray(decryptedPkg?.templates) ? decryptedPkg.templates : [];
        checkInResults.biometricTemplatesCount = tplList.length;

        if (rawDb && this.templateCacheManager) {
          const nowIso = new Date().toISOString();
          const keepIds = [];
          const upsertTplStmt = rawDb.prepare(`
            INSERT INTO encrypted_templates (template_id, person_id, finger_index, encrypted_minutiae, algorithm, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(template_id) DO UPDATE SET
              person_id = excluded.person_id,
              finger_index = excluded.finger_index,
              encrypted_minutiae = excluded.encrypted_minutiae,
              algorithm = excluded.algorithm
          `);
          for (const tpl of tplList) {
            const tplId = tpl.id || tpl.templateId || `${tpl.personId}-${tpl.fingerIndex || 1}`;
            const rawMinutiae = tpl.templateBase64 || tpl.minutiae || tpl.template;
            if (!tpl.personId || !rawMinutiae) continue;
            keepIds.push(tplId);
            const encMinutiae = this.templateCacheManager.encryptTemplateForStorage(rawMinutiae);
            upsertTplStmt.run(
              tplId,
              tpl.personId,
              Number(tpl.fingerIndex ?? 1),
              encMinutiae,
              tpl.algorithm || 'ZKFinger10',
              tpl.createdAt || nowIso
            );
          }
          if (keepIds.length > 0) {
            const placeholders = keepIds.map(() => '?').join(',');
            rawDb.prepare(`DELETE FROM encrypted_templates WHERE template_id NOT IN (${placeholders})`).run(...keepIds);
          } else if (Number(pkgRes.data.templateCount) === 0) {
            rawDb.prepare('DELETE FROM encrypted_templates').run();
          }
          if (
            typeof this.templateCacheManager.loadScopedRoster === 'function' &&
            this.deviceManager?.getState?.()?.deviceRole === 'GATE_TERMINAL'
          ) {
            try {
              await this.templateCacheManager.loadScopedRoster('ALL', 'Gate Auto Sync');
            } catch { }
          }
        }
      }
    } catch (err) {
      if (this.logger?.warn) this.logger.warn(`Biometric package sync notice: ${err.message}`);
    }

    // 1. Time Calibration Anchor
    try {
      const anchorRes = await this.networkPort.send({
        method: 'POST',
        url: '/devices/calibration/anchor',
        deviceAuthOnly: true,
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
        deviceAuthOnly: true,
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
        deviceAuthOnly: true,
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
   * Resets internal push engine backoff (e.g. on fresh reconnect or newly captured event).
   */
  resetBackoff() {
    this._clearRetryTimer();
    this._retryAttempt = 0;
    if (this.pushEngine && typeof this.pushEngine.resetBackoff === 'function') {
      this.pushEngine.resetBackoff();
    }
  }

  /**
   * Called on offline -> online transition to drain pending queue immediately.
   */
  async handleReconnect() {
    this.resetBackoff();
    return this.runFullCycle();
  }

  /**
   * Triggers immediate sync after an event capture (non-blocking if another cycle is running).
   */
  triggerImmediateSync() {
    if (this._stopped) return Promise.resolve({ skipped: true });
    this.resetBackoff();
    if (this.isSyncing) {
      this._syncQueued = true;
      return this._activeCyclePromise || Promise.resolve({ inProgress: true });
    }
    return this.runFullCycle();
  }

  /**
   * Executes complete bi-directional sync cycle + check-in, with backoff retry on failure.
   */
  async runFullCycle() {
    if (this._stopped) return { stopped: true };
    const devState = this.deviceManager?.getState?.();
    if (devState && devState.status !== 'ACTIVE') {
      this._clearRetryTimer();
      return { skipped: true, reason: devState.status };
    }
    while (this.isSyncing) {
      this._hasDirectAwaiter = true;
      this._syncQueued = false;
      if (this._activeCyclePromise) {
        await this._activeCyclePromise.catch(() => {});
      } else {
        break;
      }
      if (this._stopped || !this.isOnline()) {
        return { skipped: true };
      }
    }

    this.isSyncing = true;
    this._activeCyclePromise = (async () => {
      try {
        if (!this.orchestrator) await this.initialize();

        const cycleRes = await this.orchestrator.syncCycle();
        let pushRes = cycleRes?.push || { totalProcessed: 0, acknowledgedCount: 0, rejectedCount: 0, quarantinedCount: 0 };
        let pullRes = cycleRes?.pull || { appliedCount: 0, hasMore: false, latestCursor: '0' };

        if (
          (pushRes.totalProcessed || 0) > 0 &&
          !pushRes.networkError &&
          !(pushRes.statusCode >= 400) &&
          this._countActivePending() > 0
        ) {
          const extraPush = await this.push(50);
          pushRes = {
            ...extraPush,
            totalProcessed: (pushRes.totalProcessed || 0) + (extraPush.totalProcessed || 0),
            acknowledgedCount: (pushRes.acknowledgedCount || 0) + (extraPush.acknowledgedCount || 0),
            rejectedCount: (pushRes.rejectedCount || 0) + (extraPush.rejectedCount || 0),
            quarantinedCount: (pushRes.quarantinedCount || 0) + (extraPush.quarantinedCount || 0),
          };
        }

        if (pullRes?.hasMore) {
          const extraPull = await this.pull(100);
          pullRes = {
            ...extraPull,
            appliedCount: (pullRes.appliedCount || 0) + (extraPull.appliedCount || 0),
          };
        }

        const checkInResult = await this.checkIn();

        const postState = this.deviceManager?.getState?.();
        if (postState && postState.status !== 'ACTIVE') {
          this._clearRetryTimer();
          return { push: pushRes, pull: pullRes, checkIn: checkInResult, haltedStatus: postState.status };
        }

        const pendingLeft = this._countActivePending();
        const pushHadError = Boolean(
          pushRes?.networkError && pushRes.networkError !== 'Backoff active',
        ) || (pushRes?.statusCode >= 500 || pushRes?.statusCode === 401 || pushRes?.statusCode === 403);

        if (!pushHadError && pendingLeft === 0) {
          this._retryAttempt = 0;
          this._clearRetryTimer();
          this.lastSyncAt = new Date().toISOString();
          try {
            const rawDb = this.encDb ? this.encDb.getRawDb() : null;
            if (rawDb) {
              rawDb.prepare(`
                INSERT INTO sync_cursor (entity_name, cursor_value, last_synced_at)
                VALUES ('last_successful_sync', ?, ?)
                ON CONFLICT(entity_name) DO UPDATE SET
                  cursor_value = excluded.cursor_value,
                  last_synced_at = excluded.last_synced_at
              `).run(this.lastSyncAt, this.lastSyncAt);
            }
          } catch { }
        } else if (pendingLeft > 0) {
          this._scheduleBackoffRetry(pushRes?.networkError || 'pending_events_remaining');
        }

        this.notifyUi('sync:updated', {
          lastSyncAt: this.lastSyncAt,
          pendingEventsCount: pendingLeft,
          push: pushRes,
        });

        return {
          push: pushRes,
          pull: pullRes,
          checkIn: checkInResult,
          pendingLeft,
        };
      } catch (err) {
        if (this.logger?.warn) this.logger.warn(`Sync cycle failed: ${err?.message || err}`);
        if (this._countActivePending() > 0) {
          this._scheduleBackoffRetry(err?.message || 'sync_exception');
        }
        throw err;
      } finally {
        this.isSyncing = false;
        this._activeCyclePromise = null;
        if (this._syncQueued && !this._hasDirectAwaiter && !this._stopped && this.isOnline()) {
          this._syncQueued = false;
          setImmediate(() => {
            this.runFullCycle().catch(() => { });
          });
        }
        this._hasDirectAwaiter = false;
      }
    })();

    return this._activeCyclePromise;
  }
}

module.exports = {
  SyncService,
};

