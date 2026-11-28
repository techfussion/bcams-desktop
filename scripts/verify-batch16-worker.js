/**
 * BCAMS Desktop — Batch 16 Real-Electron Worker Harness
 *
 * Persistent JSON-line RPC worker driven under `ELECTRON_RUN_AS_NODE=1` using the
 * real desktop EncryptedDatabase, DeviceKeyManager, DeviceManager, ElectronNetworkPort,
 * SyncService, TemplateCacheManager, and GateWorkflow against a real NestJS server.
 *
 * Commands via stdin JSON lines: { id, cmd, payload }
 * Responses via stdout JSON lines: { id, ok, result?, error? }
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const readline = require('readline');

const { EncryptedDatabase } = require('../electron/storage/encrypted-database');
const { DbKeyManager } = require('../electron/storage/db-key-manager');
const { SqliteStorageAdapter } = require('../electron/storage/sqlite-storage-adapter');
const { DeviceKeyManager } = require('../electron/device/device-key-manager');
const { DeviceManager } = require('../electron/device/device-manager');
const { ElectronClockPort } = require('../electron/core-adapters/electron-clock-port');
const { ElectronCryptoPort } = require('../electron/core-adapters/electron-crypto-port');
const { ElectronKeyStorePort } = require('../electron/core-adapters/electron-keystore-port');
const { ElectronNetworkPort } = require('../electron/core-adapters/electron-network-port');
const { TemplateCacheManager } = require('../electron/scanner/template-cache-manager');
const { GateWorkflow } = require('../electron/workflows/gate-workflow');
const { SyncService } = require('../electron/sync/sync-service');
const { getOutboxDiagnostics } = require('../electron/storage/repositories/outbox.repository');
const { SafeStorageWrapper } = require('../electron/safe-storage');

const mockSafeStorage = new SafeStorageWrapper({
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from('enc:' + s, 'utf8'),
  decryptString: (b) => b.toString('utf8').replace(/^enc:/, ''),
});

let state = {
  dir: null,
  apiBaseUrl: null,
  encDb: null,
  dkm: null,
  dm: null,
  storageAdapter: null,
  clockPort: null,
  cryptoPort: null,
  keyStorePort: null,
  networkPort: null,
  tplMgr: null,
  syncSvc: null,
  gateWf: null,
  online: true,
  wallClockOverride: null,
  matchedPersonId: null,
  autoSyncOnQueued: true,
  warnings: [],
  uiEvents: [],
};

function ensureDirs(baseDir) {
  fs.mkdirSync(path.join(baseDir, 'keys'), { recursive: true });
}

function bootRuntime({ dir, apiBaseUrl, matchedPersonId, autoSyncOnQueued = true, syncIntervalMs = 60000 }) {
  ensureDirs(dir);
  const dbKeyMgr = new DbKeyManager(path.join(dir, 'keys/db.key.enc'), mockSafeStorage);
  const encDb = new EncryptedDatabase(path.join(dir, 'bcams-data.db'), dbKeyMgr);
  encDb.open();

  const dkm = new DeviceKeyManager(path.join(dir, 'keys/device-key.enc'), mockSafeStorage);
  const dm = new DeviceManager({
    keyManager: dkm,
    getRawDb: () => encDb.getRawDb(),
    appVersion: '1.0.0',
  });

  const storageAdapter = new SqliteStorageAdapter(encDb);
  const clockPort = new ElectronClockPort();
  if (state.wallClockOverride) {
    clockPort.nowWallClock = () => state.wallClockOverride;
  }
  const cryptoPort = new ElectronCryptoPort();
  const keyStorePort = new ElectronKeyStorePort({
    deviceKeyManager: dkm,
    getRawDb: () => encDb.getRawDb(),
  });
  const networkPort = new ElectronNetworkPort({
    getApiBaseUrl: () => state.apiBaseUrl,
    keyManager: dkm,
    tokenManager: null,
    getDeviceId: () => dm.getState().deviceId,
    getDeviceToken: () => dm.getDeviceToken(),
    refreshDeviceToken: () => dm.ensureDeviceToken(state.apiBaseUrl),
    onDeviceNotFound: ({ message }) => dm.markDeviceUnknown(message),
  });

  const tplMgr = new TemplateCacheManager({
    getRawDb: () => encDb.getRawDb(),
    safeStorage: mockSafeStorage,
    scannerPort: {
      getStatus: async () => ({ hardwareStatus: 'ready', hardwareAvailable: true, connected: true }),
      loadTemplates: async () => {},
      identify: async ({ probeMinutiae } = {}) => {
        if (probeMinutiae === 'unmatched-probe') return { matched: false };
        if (!state.matchedPersonId) return { matched: false };
        return { matched: true, personId: state.matchedPersonId, score: 94 };
      },
    },
    logger: { info: () => {}, warn: () => {}, error: () => {} },
  });

  const syncSvc = new SyncService({
    encDb,
    storageAdapter,
    networkPort,
    keyStorePort,
    clockPort,
    cryptoPort,
    deviceManager: dm,
    templateCacheManager: tplMgr,
    decryptBiometricPackage: (pkg) => dkm.decryptEcdhPackage(pkg),
    getApiBaseUrl: () => state.apiBaseUrl,
    isOnline: () => state.online,
    syncIntervalMs,
    notifyUi: (channel, data) => state.uiEvents.push({ channel, data }),
    logger: {
      info: () => {},
      warn: (m) => state.warnings.push(String(m)),
      error: (m) => state.warnings.push(String(m)),
    },
  });

  const gateWf = new GateWorkflow({
    encDb,
    storageAdapter,
    clockPort,
    cryptoPort,
    keyStorePort,
    templateCacheManager: tplMgr,
    deviceManager: dm,
    onEventQueued: () => {
      if (state.autoSyncOnQueued && state.online) {
        syncSvc.triggerImmediateSync().catch(() => {});
      }
    },
    isOnline: () => state.online,
  });

  state = {
    ...state,
    dir,
    apiBaseUrl,
    encDb,
    dkm,
    dm,
    storageAdapter,
    clockPort,
    cryptoPort,
    keyStorePort,
    networkPort,
    tplMgr,
    syncSvc,
    gateWf,
    matchedPersonId,
    autoSyncOnQueued,
  };
}

function stopAndClose() {
  if (state.syncSvc) {
    try { state.syncSvc.stop(); } catch {}
  }
  if (state.encDb) {
    try { state.encDb.close(); } catch {}
  }
}

async function handleCommand(cmd, payload = {}) {
  switch (cmd) {
    case 'init': {
      const dir = payload.dir || fs.mkdtempSync(path.join(os.tmpdir(), 'bcams-b16-worker-'));
      state.apiBaseUrl = payload.apiBaseUrl;
      state.online = payload.online !== undefined ? payload.online : true;
      state.matchedPersonId = payload.matchedPersonId || null;
      state.autoSyncOnQueued = payload.autoSyncOnQueued !== undefined ? payload.autoSyncOnQueued : true;
      bootRuntime({
        dir,
        apiBaseUrl: payload.apiBaseUrl,
        matchedPersonId: state.matchedPersonId,
        autoSyncOnQueued: state.autoSyncOnQueued,
        syncIntervalMs: payload.syncIntervalMs || 60000,
      });
      await state.syncSvc.initialize();
      return { dir, state: state.dm.getState() };
    }
    case 'restart': {
      stopAndClose();
      if (payload.apiBaseUrl) state.apiBaseUrl = payload.apiBaseUrl;
      if (payload.online !== undefined) state.online = payload.online;
      if (payload.matchedPersonId !== undefined) state.matchedPersonId = payload.matchedPersonId;
      bootRuntime({
        dir: state.dir,
        apiBaseUrl: state.apiBaseUrl,
        matchedPersonId: state.matchedPersonId,
        autoSyncOnQueued: payload.autoSyncOnQueued !== undefined ? payload.autoSyncOnQueued : state.autoSyncOnQueued,
        syncIntervalMs: payload.syncIntervalMs || 60000,
      });
      const initRes = await state.syncSvc.initialize();
      let startupSync = null;
      if (payload.runStartupSync && state.online && state.dm.getState().status === 'ACTIVE') {
        startupSync = await state.syncSvc.runFullCycle().catch((e) => ({ error: e.message }));
      }
      return { initRes, startupSync, state: state.dm.getState() };
    }
    case 'setConfig': {
      if (payload.apiBaseUrl !== undefined) state.apiBaseUrl = payload.apiBaseUrl;
      if (payload.online !== undefined) state.online = payload.online;
      if (payload.matchedPersonId !== undefined) state.matchedPersonId = payload.matchedPersonId;
      if (payload.autoSyncOnQueued !== undefined) state.autoSyncOnQueued = payload.autoSyncOnQueued;
      if (payload.wallClockOverride !== undefined) {
        state.wallClockOverride = payload.wallClockOverride;
        if (state.clockPort) {
          state.clockPort.nowWallClock = payload.wallClockOverride
            ? () => state.wallClockOverride
            : () => new Date().toISOString();
        }
      }
      return { ok: true };
    }
    case 'enroll': {
      return await state.dm.enrollDevice({
        apiBaseUrl: state.apiBaseUrl,
        enrollmentCode: payload.enrollmentCode,
        scannerSerial: payload.scannerSerial,
      });
    }
    case 'pollStatus': {
      return await state.dm.pollStatus(payload.apiBaseUrl || state.apiBaseUrl);
    }
    case 'startSync': {
      state.syncSvc.start(payload.intervalMs || 60000);
      return { started: true };
    }
    case 'stopSync': {
      state.syncSvc.stop();
      return { stopped: true };
    }
    case 'runFullCycle': {
      return await state.syncSvc.runFullCycle();
    }
    case 'handleReconnect': {
      return await state.syncSvc.handleReconnect();
    }
    case 'heartbeat': {
      const diag = getOutboxDiagnostics(state.encDb.getRawDb(), state.dm.getState().deviceId);
      return await state.dm.sendHeartbeat(payload.apiBaseUrl || state.apiBaseUrl, {
        pendingEventsCount: diag.pending + diag.sending,
        rejectedEventsCount: diag.rejected,
      });
    }
    case 'scan': {
      if (payload.wallClock) {
        state.clockPort.nowWallClock = () => payload.wallClock;
      }
      return await state.gateWf.processGateScan({
        probeMinutiae: payload.probeMinutiae || 'probe-b16',
        qualityScore: payload.qualityScore ?? 92,
        scannerSerial: payload.scannerSerial || 'SCN-B16-01',
      });
    }
    case 'insertRawOutbox': {
      const { appendOutboxEventTransaction } = require('../electron/storage/repositories/outbox.repository');
      const devId = state.dm.getState().deviceId;
      return await appendOutboxEventTransaction(state.encDb, {
        deviceId: devId,
        eventType: payload.eventType || 'CLOCK_IN',
        aggregateId: payload.staffId,
        createdAt: payload.claimedTime || new Date().toISOString(),
        wireEnvelope: {
          staffId: payload.staffId,
          workDate: payload.workDate,
          clockType: payload.clockType || 'IN',
          monotonicMs: 1000,
          bootId: 'boot-b16',
          matchScore: 90,
        },
        payload: {
          staffId: payload.staffId,
          workDate: payload.workDate,
          clockType: payload.clockType || 'IN',
        },
        signer: (s) => state.keyStorePort.sign(s),
      });
    }
    case 'verifyExitCode': {
      return await state.dm.verifyKioskExitCode(payload.pin);
    }
    case 'exitKiosk': {
      const check = await state.dm.verifyKioskExitCode(payload.pin);
      if (check.valid) {
        state.dm.setKioskActive(false);
      }
      return { ...check, state: state.dm.getState() };
    }
    case 'resetRegistration': {
      return state.dm.resetRegistration();
    }
    case 'getState': {
      return state.dm.getState();
    }
    case 'getOutbox': {
      const rows = state.encDb
        .getRawDb()
        .prepare('SELECT id, sequence_number, event_type, aggregate_id, state, retry_count, error_message, source_device_id, created_at FROM outbox_events ORDER BY sequence_number ASC')
        .all();
      const diag = getOutboxDiagnostics(state.encDb.getRawDb(), state.dm.getState().deviceId);
      return { rows, diag, warnings: state.warnings };
    }
    case 'getSyncedData': {
      const rawDb = state.encDb.getRawDb();
      const staff = rawDb.prepare("SELECT item_id, data FROM scoped_reference_data WHERE collection_name = 'staff'").all();
      const policies = rawDb.prepare("SELECT item_id, data FROM scoped_reference_data WHERE collection_name = 'policies'").get();
      const templates = rawDb.prepare('SELECT template_id, person_id, finger_index, algorithm FROM encrypted_templates').all();
      const syncCursor = rawDb.prepare('SELECT entity_name, cursor_value, last_synced_at FROM sync_cursor').all();
      return {
        staffCount: staff.length,
        policies: policies ? JSON.parse(policies.data) : null,
        templates,
        syncCursor,
        state: state.dm.getState(),
      };
    }
    case 'cleanup': {
      stopAndClose();
      if (state.dir && fs.existsSync(state.dir)) {
        fs.rmSync(state.dir, { recursive: true, force: true });
      }
      return { cleaned: true };
    }
    default:
      throw new Error(`Unknown worker command: ${cmd}`);
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', async (line) => {
  if (!line.trim()) return;
  let req;
  try {
    req = JSON.parse(line);
  } catch (e) {
    process.stdout.write(JSON.stringify({ id: null, ok: false, error: 'Invalid JSON: ' + e.message }) + '\n');
    return;
  }
  try {
    const result = await handleCommand(req.cmd, req.payload);
    process.stdout.write(JSON.stringify({ id: req.id, ok: true, result }) + '\n');
    if (req.cmd === 'cleanup') {
      process.exit(0);
    }
  } catch (err) {
    process.stdout.write(
      JSON.stringify({ id: req.id, ok: false, error: err?.message || String(err), code: err?.code || null }) + '\n',
    );
  }
});
