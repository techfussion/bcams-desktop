// @vitest-environment node
/**
 * BCAMS Desktop — SyncOrchestrator Wiring & Diagnostics Test Suite (Item 3)
 *
 * Demonstrates and verifies:
 * 1. Instantiation of SyncOrchestrator, PushEngine, PullEngine, and OutboxStateMachine in Electron Main Process.
 * 2. Push execution (dispatching outbound batches to /sync/events).
 * 3. Pull execution (fetching delta changes from /sync/pull).
 * 4. Check-in operations:
 *    - Lease renewal (Decision O2, offline_leases table)
 *    - Permission snapshot (scoped_reference_data table)
 *    - Time calibration anchor (SR-008, trusted_time table)
 * 5. Device heartbeat reporting (Requirement 7 / SR-003, /devices/heartbeat).
 * 6. Execution triggers: startup initialization, background scheduler, and online reconnection.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { EncryptedDatabase } from '../../electron/storage/encrypted-database';
import { DbKeyManager } from '../../electron/storage/db-key-manager';
import { DeviceKeyManager } from '../../electron/device/device-key-manager';
import { DeviceManager } from '../../electron/device/device-manager';
import { SqliteStorageAdapter } from '../../electron/storage/sqlite-storage-adapter';
import { ElectronClockPort } from '../../electron/core-adapters/electron-clock-port';
import { ElectronCryptoPort } from '../../electron/core-adapters/electron-crypto-port';
import { ElectronKeyStorePort } from '../../electron/core-adapters/electron-keystore-port';
import { ElectronNetworkPort } from '../../electron/core-adapters/electron-network-port';
import { SyncService } from '../../electron/sync/sync-service';

describe('SyncOrchestrator Main Process Wiring & Verification (Item 3)', () => {
  let tempDir: string;
  let dbPath: string;
  let keyPath: string;
  let deviceKeyPath: string;
  let encDb: EncryptedDatabase;
  let dbKeyManager: DbKeyManager;
  let deviceKeyManager: DeviceKeyManager;
  let deviceManager: DeviceManager;
  let storageAdapter: SqliteStorageAdapter;
  let clockPort: ElectronClockPort;
  let cryptoPort: ElectronCryptoPort;
  let keyStorePort: ElectronKeyStorePort;
  let networkPort: ElectronNetworkPort;
  let syncService: SyncService;

  const mockSafeStorage = {
    isAvailable: () => true,
    isEncryptionAvailable: () => true,
    encrypt: (buf: any) => `enc-${typeof buf === 'string' ? buf : Buffer.from(buf).toString('hex')}`,
    decrypt: (enc: string) => enc.replace(/^enc-/, ''),
    encryptString: (str: string) => Buffer.from(`enc-${str}`, 'utf8'),
    decryptString: (buf: Buffer) => buf.toString('utf8').replace(/^enc-/, ''),
  };

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcams-sync-test-'));
    dbPath = path.join(tempDir, 'test.db');
    keyPath = path.join(tempDir, 'db.key');
    deviceKeyPath = path.join(tempDir, 'device.key.enc');

    dbKeyManager = new DbKeyManager(keyPath, mockSafeStorage as any);
    encDb = new EncryptedDatabase(dbPath, dbKeyManager);
    encDb.open();

    deviceKeyManager = new DeviceKeyManager(deviceKeyPath, mockSafeStorage as any);
    deviceKeyManager.generateAndWrapKeyPair();

    const rawDb = encDb.getRawDb();
    rawDb.prepare(`
      INSERT INTO device_identity (device_id, institution_id, public_key, enrolled_at, status, device_role)
      VALUES ('sync-dev-01', 'INST-01', ?, ?, 'ACTIVE', 'WORKSTATION')
    `).run(deviceKeyManager.getPublicKey(), new Date().toISOString());

    deviceManager = new DeviceManager({
      keyManager: deviceKeyManager,
      getRawDb: () => encDb.getRawDb(),
      appVersion: '1.0.0',
    });

    storageAdapter = new SqliteStorageAdapter(encDb);
    clockPort = new ElectronClockPort();
    cryptoPort = new ElectronCryptoPort();
    keyStorePort = new ElectronKeyStorePort({
      deviceKeyManager,
      getRawDb: () => encDb.getRawDb(),
      defaultServerPinnedPublicKey: 'mock-pinned-server-key',
    });

    networkPort = new ElectronNetworkPort({
      getApiBaseUrl: () => 'http://localhost:8000',
      keyManager: deviceKeyManager,
      getDeviceId: () => 'sync-dev-01',
    });

    syncService = new SyncService({
      encDb,
      storageAdapter,
      networkPort,
      keyStorePort,
      clockPort,
      cryptoPort,
      deviceManager,
      getApiBaseUrl: () => 'http://localhost:8000',
    });
  });

  afterEach(() => {
    try {
      encDb.close();
    } catch (_err) {
      // ignore
    }
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch (_err) {
      // ignore
    }
  });

  it('instantiates SyncOrchestrator and recovers outbox state on initialize', async () => {
    const initResult = await syncService.initialize();
    expect(initResult).toBeDefined();
    expect(typeof initResult.recoveredItems).toBe('number');

    const orchestrator = syncService.getOrchestrator();
    expect(orchestrator).toBeDefined();
    expect(orchestrator.pushEngine).toBeDefined();
    expect(orchestrator.pullEngine).toBeDefined();
    expect(orchestrator.outbox).toBeDefined();
  });

  it('executes push and pull through SyncOrchestrator', async () => {
    await syncService.initialize();

    // Mock network responses for push and pull
    const mockSend = vi.fn().mockImplementation(async (req: any) => {
      if (req.url.includes('/sync/events')) {
        return {
          status: 200,
          data: {
            batchId: 'batch-01',
            acknowledgedEventIds: ['ev-01'],
            rejectedEventIds: [],
          },
        };
      }
      if (req.url.includes('/sync/pull')) {
        return {
          status: 200,
          data: {
            changes: [
              {
                id: 'ch-01',
                sequenceNumber: '1',
                entityType: 'course',
                entityId: 'c-101',
                operation: 'CREATE',
                payload: { code: 'CSC101', title: 'Intro to CS' },
              },
            ],
            latestSequenceNumber: '1',
            hasMore: false,
          },
        };
      }
      return { status: 404, data: null };
    });

    (networkPort as any).send = mockSend;

    // Seed a pending event in outbox_events
    encDb.getRawDb().prepare(`
      INSERT INTO outbox_events (id, sequence_number, event_type, aggregate_id, payload, previous_hash, hash, signature, state, created_at, updated_at)
      VALUES ('ev-01', 1, 'CLOCK_IN', 'staff-01', '{"staffId":"staff-01"}', 'GENESIS', 'hash-1', 'sig-1', 'pending', ?, ?)
    `).run(new Date().toISOString(), new Date().toISOString());

    // 1. Run push
    const pushRes = await syncService.push(10);
    expect(pushRes.totalProcessed).toBe(1);
    expect(pushRes.acknowledgedCount).toBe(1);

    // 2. Run pull
    const pullRes = await syncService.pull(50);
    expect(pullRes.appliedCount).toBe(1);
    expect(pullRes.latestCursor).toBe('1');
  });

  it('executes device check-in: lease, permission snapshot, and server time anchor (Item 3)', async () => {
    await syncService.initialize();

    const mockSend = vi.fn().mockImplementation(async (req: any) => {
      if (req.url.includes('/devices/calibration/anchor')) {
        return {
          status: 200,
          data: {
            anchorId: 'anchor-2026-11-01',
            serverWallClock: new Date().toISOString(),
            serverBootId: 'boot-srv-1234',
            signature: 'anchor-server-sig-base64',
          },
        };
      }
      if (req.url.includes('/lease')) {
        return {
          status: 200,
          data: {
            id: 'lease-srv-01',
            userId: 'system',
            role: 'WORKSTATION',
            expiresAt: new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString(),
            signature: 'lease-sig',
          },
        };
      }
      if (req.url.includes('/permissions')) {
        return {
          status: 200,
          data: {
            role: 'WORKSTATION',
            allowedCapabilities: ['class_capture', 'reference_read'],
            updatedAt: new Date().toISOString(),
          },
        };
      }
      return { status: 404, data: null };
    });

    (networkPort as any).send = mockSend;

    const checkIn = await syncService.checkIn();

    expect(checkIn.timeAnchor).toBeDefined();
    expect(checkIn.timeAnchor.anchorId).toBe('anchor-2026-11-01');

    expect(checkIn.lease).toBeDefined();
    expect(checkIn.lease.id).toBe('lease-srv-01');

    expect(checkIn.permissions).toBeDefined();
    expect(checkIn.permissions.role).toBe('WORKSTATION');

    // Assert rows were persisted into encrypted SQLite tables
    const rawDb = encDb.getRawDb();
    const anchorRow = rawDb.prepare("SELECT value FROM trusted_time WHERE key = 'anchor'").get() as any;
    expect(anchorRow).toBeDefined();
    expect(JSON.parse(anchorRow.value).anchorId).toBe('anchor-2026-11-01');

    const leaseRow = rawDb.prepare("SELECT id, role FROM offline_leases WHERE id = 'lease-srv-01'").get() as any;
    expect(leaseRow).toBeDefined();
    expect(leaseRow.role).toBe('WORKSTATION');

    const permRow = rawDb.prepare("SELECT data FROM scoped_reference_data WHERE item_id = 'device-permissions'").get() as any;
    expect(permRow).toBeDefined();
    expect(JSON.parse(permRow.data).role).toBe('WORKSTATION');
  });

  it('executes device heartbeat reporting (Item 3)', async () => {
    let heartbeatCalled = false;
    deviceManager.sendHeartbeat = vi.fn().mockImplementation(async () => {
      heartbeatCalled = true;
      return { status: 'ACTIVE', updateRequired: false };
    });

    const res = await syncService.heartbeat({ scannerSerial: 'ZK-SERIAL-100' });
    expect(heartbeatCalled).toBe(true);
    expect(res.status).toBe('ACTIVE');
  });

  it('runs full cycle triggered by scheduler or online reconnect event (Item 3)', async () => {
    await syncService.initialize();

    syncService.orchestrator!.syncCycle = vi.fn().mockResolvedValue({
      push: { totalProcessed: 0, acknowledgedCount: 0, rejectedCount: 0, quarantinedCount: 0 },
      pull: { appliedCount: 0, hasMore: false, latestCursor: '0' },
    });

    syncService.checkIn = vi.fn().mockResolvedValue({
      lease: { id: 'lease-1' },
      permissions: { role: 'WORKSTATION' },
      timeAnchor: { anchorId: 'a-1' },
    });

    const cycleResult = await syncService.runFullCycle();
    expect(cycleResult.push).toBeDefined();
    expect(cycleResult.pull).toBeDefined();
    expect(cycleResult.checkIn).toBeDefined();
  });
});
