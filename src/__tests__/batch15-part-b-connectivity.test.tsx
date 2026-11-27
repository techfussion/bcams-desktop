// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { GateAttendancePage } from '../pages/gate';
import { BackendConnectivityMonitor } from '../../electron/config/backend-connectivity';
import { EncryptedDatabase } from '../../electron/storage/encrypted-database';
import { DbKeyManager } from '../../electron/storage/db-key-manager';
import { DeviceKeyManager } from '../../electron/device/device-key-manager';
import { TemplateCacheManager } from '../../electron/scanner/template-cache-manager';
import { ElectronClockPort } from '../../electron/core-adapters/electron-clock-port';
import { ElectronCryptoPort } from '../../electron/core-adapters/electron-crypto-port';
import { ElectronKeyStorePort } from '../../electron/core-adapters/electron-keystore-port';
import { SqliteStorageAdapter } from '../../electron/storage/sqlite-storage-adapter';
import { GateWorkflow } from '../../electron/workflows/gate-workflow';
import { OutboxStateMachine } from '../../packages/core/dist/outbox/state-machine';
import { PushEngine } from '../../packages/core/dist/sync/push-engine';

describe('Batch 15 Part B — Kiosk Backend Reachability & Offline Gate Recovery', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    delete (window as any).bcamsDesktop;
  });

  it('reports offline when backend is unreachable even with network interface up, and recovers within 30s', async () => {
    let fakeNow = 1_700_000_000_000;
    let backendUp = false;
    const transitions: boolean[] = [];

    const monitor = new BackendConnectivityMonitor({
      getApiBaseUrl: () => 'http://127.0.0.1:3999',
      now: () => fakeNow,
      probeIntervalMs: 10000,
      staleThresholdMs: 25000,
      requestTimeoutMs: 4000,
      onStatusChanged: (online: boolean) => transitions.push(online),
      fetchFn: async () => {
        if (!backendUp) {
          throw new Error('connect ECONNREFUSED 127.0.0.1:3999');
        }
        return { ok: true, status: 200 } as any;
      },
    });

    // 1. Backend stopped while network ON (navigator.onLine = true)
    await monitor.checkNow();
    expect(monitor.isOnline()).toBe(false);

    // 2. Backend recovers -> online immediately on next probe (within 10s < 30s)
    backendUp = true;
    fakeNow += 10000;
    await monitor.checkNow();
    expect(monitor.isOnline()).toBe(true);
    expect(transitions).toEqual([true]);

    // 3. Backend stops again -> transitions to offline within <= 30s (immediate probe fail or >25s stale)
    backendUp = false;
    fakeNow += 10000;
    await monitor.checkNow();
    expect(monitor.isOnline()).toBe(false);
    expect(transitions).toEqual([true, false]);

    // 4. Stale threshold test: even without failed probe, >25s without contact flips offline
    backendUp = true;
    fakeNow += 10000;
    await monitor.checkNow();
    expect(monitor.isOnline()).toBe(true);
    fakeNow += 26000;
    expect(monitor.isOnline()).toBe(false);
  });

  it('GateAttendancePage transitions Offline -> Online -> Offline within 30s using existing StatusChip wording', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let monitorOnline = false;

    (window as any).bcamsDesktop = {
      gate: {
        getTerminalState: vi.fn().mockImplementation(async () => ({
          mode: 'GATE_TERMINAL',
          status: 'ACTIVE',
          hasExitCode: true,
          leaseExpired: false,
          leaseRemainingMs: 5 * 86400_000,
          pendingEventsCount: 0,
          isOnline: monitorOnline,
        })),
      },
      db: {
        getOutboxStatus: vi.fn().mockImplementation(async () => ({
          queueSize: 0,
          isOnline: monitorOnline,
          lastSyncAt: null,
        })),
      },
      scanner: {
        getStatus: vi.fn().mockResolvedValue({ connected: false }),
        connect: vi.fn().mockResolvedValue({ connected: false }),
        onStatusChange: vi.fn().mockReturnValue(() => {}),
      },
    };

    render(
      <MemoryRouter>
        <GateAttendancePage />
      </MemoryRouter>,
    );

    // Initially offline when backend unreachable even though navigator.onLine is true
    await waitFor(() => {
      expect(screen.getByText('offline')).toBeTruthy();
    });

    // Backend recovers -> within one 3s UI poll (<30s) renders online
    monitorOnline = true;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3500);
    });
    expect(screen.getByText('online')).toBeTruthy();

    // Backend stops while network still on -> flips back to offline
    monitorOnline = false;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3500);
    });
    expect(screen.getByText('offline')).toBeTruthy();

    // OS network interface turns off while monitor cached true -> flips offline immediately
    monitorOnline = true;
    await act(async () => {
      Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
      window.dispatchEvent(new Event('offline'));
    });
    expect(screen.getByText('offline')).toBeTruthy();
  });

  it('queues offline gate clock events within lease while unreachable and drains them upon reconnect', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcams-b15-b-queue-'));
    try {
      const mockSafeStorage = {
        isAvailable: () => true,
        isEncryptionAvailable: () => true,
        encrypt: (v: any) => `enc-${typeof v === 'string' ? v : Buffer.from(v).toString('hex')}`,
        decrypt: (v: string) => v.replace(/^enc-/, ''),
        encryptString: (s: string) => Buffer.from(`enc-${s}`, 'utf8'),
        decryptString: (b: Buffer) => b.toString('utf8').replace(/^enc-/, ''),
      };

      const dbKeyMgr = new DbKeyManager(path.join(tmpDir, 'db.key'), mockSafeStorage as any);
      const encDb = new EncryptedDatabase(path.join(tmpDir, 'gate.db'), dbKeyMgr);
      encDb.open();

      const devKeyMgr = new DeviceKeyManager(path.join(tmpDir, 'dev.key'), mockSafeStorage as any);
      const keyInfo = devKeyMgr.generateAndWrapKeyPair();

      const futureLease = new Date(Date.now() + 7 * 86400_000).toISOString();
      encDb.getRawDb().prepare(`
        INSERT INTO device_identity (device_id, institution_id, public_key, enrolled_at, status, device_role, exit_code_hash, exit_code_salt, exit_code_version)
        VALUES ('gate-b15-01', 'INST-01', ?, ?, 'ACTIVE', 'GATE_TERMINAL', 'hash', 'salt', 1)
      `).run(keyInfo.publicKey, new Date().toISOString());

      encDb.getRawDb().prepare(`
        INSERT INTO offline_leases (id, user_id, role, granted_at, expires_at, signature, device_id)
        VALUES ('lease-b15-1', 'system', 'GATE_TERMINAL', ?, ?, 'sig', 'gate-b15-01')
      `).run(new Date().toISOString(), futureLease);

      encDb.getRawDb().prepare(`
        INSERT INTO scoped_reference_data (collection_name, item_id, data, version, updated_at)
        VALUES ('staff', 'staff-b15-1', ?, 1, ?)
      `).run(JSON.stringify({ staffId: 'STF-B15-01', fullName: 'Ada Lovelace', departmentName: 'Computing' }), new Date().toISOString());

      const clockPort = new ElectronClockPort();
      const cryptoPort = new ElectronCryptoPort();
      const keyStorePort = new ElectronKeyStorePort({
        deviceKeyManager: devKeyMgr,
        getRawDb: () => encDb.getRawDb(),
        defaultServerPinnedPublicKey: 'srv-key',
      });
      const storageAdapter = new SqliteStorageAdapter(encDb);
      const templateCache = new TemplateCacheManager({
        getRawDb: () => encDb.getRawDb(),
        scannerPort: {
          identify: vi.fn().mockResolvedValue({ matched: true, personId: 'staff-b15-1', score: 96 }),
        } as any,
      });

      let backendReachable = false;
      const pushRequests: any[] = [];
      const monitor = new BackendConnectivityMonitor({
        getApiBaseUrl: () => 'http://127.0.0.1:3999',
        fetchFn: async () => {
          if (!backendReachable) throw new Error('ECONNREFUSED');
          return { ok: true, status: 200 } as any;
        },
      });

      const gate = new GateWorkflow({
        encDb,
        clockPort,
        cryptoPort,
        keyStorePort,
        templateCacheManager: templateCache,
        isOnline: () => monitor.isOnline(),
      });

      await monitor.checkNow();
      expect(monitor.isOnline()).toBe(false);

      // Clock in while offline (backend down, valid lease)
      const scanRes = await gate.processGateScan({
        probeMinutiae: 'probe-ada',
        qualityScore: 95,
      });
      expect(scanRes.success).toBe(true);
      expect(scanRes.leaseExpired).toBe(false);

      const outbox = new OutboxStateMachine(storageAdapter, clockPort);
      const pendingBefore = await outbox.getPendingBatch(50);
      expect(pendingBefore.length).toBe(1);

      // Backend recovers -> push engine drains queue
      backendReachable = true;
      await monitor.checkNow();
      expect(monitor.isOnline()).toBe(true);

      const pushEngine = new PushEngine(
        outbox,
        {
          send: async (req: any) => {
            pushRequests.push(req);
            return {
              status: 200,
              headers: {},
              data: {
                acknowledgedEventIds: req.body.events.map((e: any) => e.eventId),
                rejectedEvents: [],
              },
            };
          },
        } as any,
        keyStorePort,
        clockPort,
        'http://127.0.0.1:3999/sync/events',
      );

      const pushRes = await pushEngine.pushBatch(50);
      expect(pushRes.acknowledgedCount).toBe(1);
      expect(pushRequests.length).toBe(1);

      const pendingAfter = await outbox.getPendingBatch(50);
      expect(pendingAfter.length).toBe(0);
      encDb.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
