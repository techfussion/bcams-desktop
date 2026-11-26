/**
 * @vitest-environment jsdom
 */
import React from 'react';
import { createRequire } from 'module';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import DeviceConsolePage from '@/pages/admin/devices';
import { GateAttendancePage } from '@/pages/gate';
import { KioskExitDialog } from '@/components/device/kiosk-exit-dialog';
import { api } from '@/api';
import { useAuthStore } from '@/stores/auth-store';
import { useSyncStore } from '@/stores/sync-store';

const require = createRequire(import.meta.url);

const { mockHookToast } = vi.hoisted(() => {
  const fn: any = vi.fn();
  fn.success = vi.fn();
  fn.error = vi.fn();
  fn.info = vi.fn();
  fn.warning = vi.fn();
  return { mockHookToast: fn };
});

vi.mock('@/hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks')>();
  return {
    ...actual,
    useToast: () => ({
      toast: mockHookToast,
    }),
  };
});

beforeEach(() => {
  vi.restoreAllMocks();
  mockHookToast.mockReset();
  Element.prototype.scrollIntoView = vi.fn();
  HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
  useAuthStore.setState({
    user: {
      id: 'usr-sa-1',
      personId: 'per-sa-1',
      email: 'admin@bcams.edu',
      fullName: 'Super Admin',
      firstName: 'Super',
      lastName: 'Admin',
      role: 'super_admin',
      roles: ['super_admin'],
      isSuperAdmin: true,
      departmentIds: [],
    } as any,
    isAuthenticated: true,
    isLoading: false,
  });
  useSyncStore.setState({ connection: 'online' } as any);
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
});

afterEach(() => {
  delete (window as any).bcamsDesktop;
  cleanup();
});

describe('Batch 8 Part F2/F3: Gate Terminal Exit Code End-to-End Desktop & Electron', () => {
  it('DeviceConsolePage enforces strong codes, Step-Up, generate-once memory lifecycle, and clear on GATE_TERMINAL only', async () => {
    let gateDeviceState: any = {
      id: 'dev-gate-1',
      humanDeviceId: 'GATE-ALPHA1',
      deviceRole: 'GATE_TERMINAL',
      assignedLocation: 'North Gate',
      status: 'ACTIVE',
      hasExitCode: false,
      exitCodeVersion: 0,
    };
    const wsDevice: any = {
      id: 'dev-ws-1',
      humanDeviceId: 'WS-LAB1',
      deviceRole: 'WORKSTATION',
      assignedLocation: 'Lab 1',
      status: 'ACTIVE',
      hasExitCode: false,
      exitCodeVersion: 0,
    };

    vi.spyOn(api, 'getAdminDevices').mockImplementation(async () => [gateDeviceState, wsDevice]);
    vi.spyOn(api, 'stepUp').mockResolvedValue({ stepUpToken: 'tok-step', expiresAt: 9999999999 } as any);
    const setSpy = vi.spyOn(api, 'setDeviceExitCode').mockImplementation(async (_id, body) => {
      gateDeviceState = { ...gateDeviceState, hasExitCode: true, exitCodeVersion: 1 };
      return {
        deviceId: 'dev-gate-1',
        humanDeviceId: 'GATE-ALPHA1',
        hasExitCode: true,
        exitCodeVersion: 1,
        exitCodeSetAt: new Date().toISOString(),
        generatedCode: body?.mode === 'generate' ? '83920471' : undefined,
      };
    });
    const rotateSpy = vi.spyOn(api, 'rotateDeviceExitCode').mockImplementation(async (_id, body) => {
      gateDeviceState = { ...gateDeviceState, hasExitCode: true, exitCodeVersion: 2 };
      return {
        deviceId: 'dev-gate-1',
        humanDeviceId: 'GATE-ALPHA1',
        hasExitCode: true,
        exitCodeVersion: 2,
        exitCodeSetAt: new Date().toISOString(),
        generatedCode: body?.mode === 'generate' ? '95173824' : undefined,
      };
    });
    const clearSpy = vi.spyOn(api, 'clearDeviceExitCode').mockImplementation(async () => {
      gateDeviceState = { ...gateDeviceState, hasExitCode: false, exitCodeVersion: 3 };
      return {
        deviceId: 'dev-gate-1',
        humanDeviceId: 'GATE-ALPHA1',
        hasExitCode: false,
        exitCodeVersion: 3,
        exitCodeSetAt: null,
      };
    });

    render(
      <MemoryRouter>
        <DeviceConsolePage />
      </MemoryRouter>
    );

    expect(await screen.findByText('GATE-ALPHA1')).toBeTruthy();

    // Only GATE_TERMINAL row gets Exit Code action button
    const setButtons = screen.getAllByRole('button', { name: /set exit code/i });
    expect(setButtons.length).toBe(1);
    expect(screen.getByText('Exit Code: Not set')).toBeTruthy();

    // 1. Weak manual codes rejected before StepUp
    fireEvent.click(setButtons[0]);
    const codeInput = await screen.findByPlaceholderText('Enter 6 to 8 digits');
    fireEvent.change(codeInput, { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: /save exit code/i }));
    expect(await screen.findByText(/cannot use sequential digits/i)).toBeTruthy();
    expect(setSpy).not.toHaveBeenCalled();

    fireEvent.change(codeInput, { target: { value: '777777' } });
    fireEvent.click(screen.getByRole('button', { name: /save exit code/i }));
    expect(await screen.findByText(/cannot repeat a single digit/i)).toBeTruthy();

    // 2. Strong 6-digit manual code + StepUp -> calls POST /exit-code
    fireEvent.change(codeInput, { target: { value: '492718' } });
    fireEvent.click(screen.getByRole('button', { name: /save exit code/i }));

    const pw = await screen.findByPlaceholderText('••••••••••••');
    fireEvent.change(pw, { target: { value: 'AdminSecret1!' } });
    fireEvent.click(screen.getByRole('button', { name: /confirm & proceed/i }));

    await waitFor(() => {
      expect(setSpy).toHaveBeenCalledWith('dev-gate-1', { mode: 'manual', exitCode: '492718' });
    });
    expect(await screen.findByText('Exit Code v1')).toBeTruthy();

    // 3. Rotate using Generate One-Time Code -> shown ONCE, wiped cleanly on close
    fireEvent.click(screen.getByRole('button', { name: /rotate exit code/i }));
    fireEvent.click(await screen.findByRole('button', { name: /generate one-time code/i }));
    fireEvent.click(screen.getByRole('button', { name: /^rotate exit code$/i }));

    const pw2 = await screen.findByPlaceholderText('••••••••••••');
    fireEvent.change(pw2, { target: { value: 'AdminSecret1!' } });
    fireEvent.click(screen.getByRole('button', { name: /confirm & proceed/i }));

    expect(await screen.findByText('95173824')).toBeTruthy();
    expect(rotateSpy).toHaveBeenCalledWith('dev-gate-1', { mode: 'generate' });

    // Never persisted to storage
    for (let i = 0; i < localStorage.length; i++) {
      expect(localStorage.getItem(localStorage.key(i)!) || '').not.toContain('95173824');
    }
    fireEvent.click(screen.getByRole('button', { name: /^done$/i }));
    expect(screen.queryByText('95173824')).toBeNull();
    expect(await screen.findByText('Exit Code v2')).toBeTruthy();

    // 4. Clear Exit Code
    fireEvent.click(screen.getByRole('button', { name: /rotate exit code/i }));
    fireEvent.click(await screen.findByRole('button', { name: /clear exit code/i }));
    const pw3 = await screen.findByPlaceholderText('••••••••••••');
    fireEvent.change(pw3, { target: { value: 'AdminSecret1!' } });
    fireEvent.click(screen.getByRole('button', { name: /confirm & proceed/i }));

    await waitFor(() => {
      expect(clearSpy).toHaveBeenCalledWith('dev-gate-1');
    });
    expect(await screen.findByText('Exit Code: Not set')).toBeTruthy();
  });

  it('GateTerminalPage blocks scanning and displays unconfigured warning when exit code is missing', async () => {
    (window as any).bcamsDesktop = {
      gate: {
        getTerminalState: vi.fn().mockResolvedValue({
          mode: 'GATE_TERMINAL',
          status: 'ACTIVE',
          hasExitCode: false,
          exitCodeVersion: 0,
        }),
      },
      db: {
        getOutboxStatus: vi.fn().mockResolvedValue({ queueSize: 0, isOnline: false }),
      },
    };

    render(
      <MemoryRouter>
        <GateAttendancePage />
      </MemoryRouter>
    );

    expect(await screen.findByText(/exit code not configured/i)).toBeTruthy();
    const scanBtn = screen.getByRole('button', { name: /scan fingerprint to clock in or out/i }) as HTMLButtonElement;
    expect(scanBtn.disabled).toBe(true);
  });

  it('KioskExitDialog surfaces progressive lockout and rejects attempts cleanly while locked', async () => {
    const exitMock = vi.fn().mockRejectedValue(
      new Error('Too many failed exit attempts. Kiosk exit locked for 15 minutes.'),
    );
    (window as any).bcamsDesktop = {
      kiosk: { exit: exitMock },
    };

    render(<KioskExitDialog isOpen={true} onClose={vi.fn()} onSuccess={vi.fn()} />);
    const input = screen.getByPlaceholderText('••••••') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '492718' } });
    fireEvent.click(screen.getByRole('button', { name: /exit kiosk/i }));

    expect(await screen.findByText(/locked for 15 minutes/i)).toBeTruthy();
    expect(input.disabled).toBe(true);
  });

  it('Electron DeviceManager + SyncService + GateWorkflow handle offline exit verification, rotation invalidation, 5-attempt lockout, and outbox audit queue', async () => {
    const fs = require('fs');
    const path = require('path');
    const os = require('os');
    const { EncryptedDatabase } = require('../../electron/storage/encrypted-database');
    const { DbKeyManager } = require('../../electron/storage/db-key-manager');
    const { DeviceKeyManager } = require('../../electron/device/device-key-manager');
    const { DeviceManager } = require('../../electron/device/device-manager');
    const { hashOfflinePassword } = require('../../electron/storage/credential-verifier');
    const { SyncService } = require('../../electron/sync/sync-service');
    const { SqliteStorageAdapter } = require('../../electron/storage/sqlite-storage-adapter');
    const { ElectronClockPort } = require('../../electron/core-adapters/electron-clock-port');
    const { ElectronCryptoPort } = require('../../electron/core-adapters/electron-crypto-port');
    const { ElectronKeyStorePort } = require('../../electron/core-adapters/electron-keystore-port');
    const { GateWorkflow } = require('../../electron/workflows/gate-workflow');

    const mockSafeStorage = {
      isAvailable: () => true,
      isEncryptionAvailable: () => true,
      encrypt: (b: any) => `enc-${typeof b === 'string' ? b : Buffer.from(b).toString('hex')}`,
      decrypt: (s: string) => s.replace(/^enc-/, ''),
      encryptString: (s: string) => Buffer.from(`enc-${s}`, 'utf8'),
      decryptString: (b: Buffer) => b.toString('utf8').replace(/^enc-/, ''),
    };

    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcams-ec-electron-'));
    const dbKeyMgr = new DbKeyManager(path.join(tempDir, 'db.key'), mockSafeStorage);
    const encDb = new EncryptedDatabase(path.join(tempDir, 'test.db'), dbKeyMgr);
    encDb.open();

    try {
      const devKeyMgr = new DeviceKeyManager(path.join(tempDir, 'dev.key'), mockSafeStorage);
      devKeyMgr.generateAndWrapKeyPair();
      const rawDb = encDb.getRawDb();

      rawDb.prepare(`
        INSERT INTO device_identity (device_id, institution_id, public_key, enrolled_at, status, device_role)
        VALUES ('gate-ec-term', 'INST-01', ?, ?, 'ACTIVE', 'GATE_TERMINAL')
      `).run(devKeyMgr.getPublicKey(), new Date().toISOString());

      const deviceManager = new DeviceManager({
        keyManager: devKeyMgr,
        getRawDb: () => encDb.getRawDb(),
      });

      // 1. Unconfigured Gate Terminal blocks GateWorkflow AND verifyKioskExitCode
      const unconfRes = await deviceManager.verifyKioskExitCode('492718');
      expect(unconfRes.valid).toBe(false);
      expect(unconfRes.notConfigured).toBe(true);
      expect(unconfRes.reason).toContain('Contact your Super Administrator');

      const wf = new GateWorkflow({
        encDb,
        clockPort: new ElectronClockPort(),
        cryptoPort: new ElectronCryptoPort(),
        keyStorePort: new ElectronKeyStorePort({
          deviceKeyManager: devKeyMgr,
          getRawDb: () => encDb.getRawDb(),
          defaultServerPinnedPublicKey: 'pin',
        }),
        templateCacheManager: {
          identify: async () => ({ matched: true, personId: 'p1', score: 95 }),
          getQualityMinimum: () => 50,
        } as any,
        deviceManager,
        isOnline: () => false,
      });
      const blockedScan = await wf.processGateScan({ probeMinutiae: 'p', qualityScore: 95 });
      expect(blockedScan.success).toBe(false);
      expect(blockedScan.status).toBe('EXIT_CODE_NOT_CONFIGURED');

      // 2. SyncService.checkIn delivers hashed exit code v1 via /sync/check-in
      const hashV1 = await hashOfflinePassword('492718');
      const hashV2 = await hashOfflinePassword('83920471');
      let activeCheckInPayload: any = {
        offlineLease: {
          id: 'lease-1',
          issuedAt: new Date().toISOString(),
          expiresAt: new Date(Date.now() + 7 * 86400 * 1000).toISOString(),
          serverSignature: 'sig-1',
          leaseDocument: {
            policyVersion: 1,
            gateSnapshot: {
              hours: { start: '09:00', end: '17:00' },
              clockInGraceMinutes: 20,
              clockOutGraceMinutes: 35,
              timezone: 'Africa/Lagos',
              exitCode: { configured: true, hash: hashV1, salt: 'salt-1', version: 1, setAt: new Date().toISOString() },
            },
          },
        },
      };

      const syncService = new SyncService({
        encDb,
        storageAdapter: new SqliteStorageAdapter(encDb),
        networkPort: {
          send: async ({ url }: any) => {
            if (url === '/sync/check-in') {
              return { status: 200, data: activeCheckInPayload };
            }
            return { status: 404, data: null };
          },
        },
        keyStorePort: new ElectronKeyStorePort({
          deviceKeyManager: devKeyMgr,
          getRawDb: () => encDb.getRawDb(),
          defaultServerPinnedPublicKey: 'pin',
        }),
        clockPort: new ElectronClockPort(),
        cryptoPort: new ElectronCryptoPort(),
        deviceManager,
      });

      await syncService.checkIn();
      expect(deviceManager.getState().hasExitCode).toBe(true);
      expect(deviceManager.getState().exitCodeVersion).toBe(1);

      // Verify offline valid exit with v1
      const okV1 = await deviceManager.verifyKioskExitCode('492718');
      expect(okV1.valid).toBe(true);

      // Reject downgrade (v0 < v1)
      expect(deviceManager.applySyncedExitCode({ configured: false, hash: null, version: 0 })).toBe(false);
      expect(deviceManager.getState().exitCodeVersion).toBe(1);

      // 3. Rotate to v2 via checkIn -> old code fails, new code succeeds
      activeCheckInPayload.offlineLease.leaseDocument.gateSnapshot.exitCode = {
        configured: true,
        hash: hashV2,
        salt: 'salt-2',
        version: 2,
        setAt: new Date().toISOString(),
      };
      await syncService.checkIn();
      expect(deviceManager.getState().exitCodeVersion).toBe(2);
      expect((await deviceManager.verifyKioskExitCode('492718')).valid).toBe(false);
      expect((await deviceManager.verifyKioskExitCode('83920471')).valid).toBe(true);

      // Reset lockout counter cleanly via v2 success, then fail 5 times -> triggers 15m lockout & queues signed outbox audit without plaintext
      for (let attempt = 1; attempt <= 4; attempt++) {
        const failRes = await deviceManager.verifyKioskExitCode('000001');
        expect(failRes.valid).toBe(false);
        expect(failRes.locked).toBe(false);
      }
      const lockRes = await deviceManager.verifyKioskExitCode('000002');
      expect(lockRes.valid).toBe(false);
      expect(lockRes.locked).toBe(true);
      expect(lockRes.remainingLockMs).toBeGreaterThan(0);

      // Locked even if right code is entered immediately!
      const blockedValid = await deviceManager.verifyKioskExitCode('83920471');
      expect(blockedValid.valid).toBe(false);
      expect(blockedValid.locked).toBe(true);

      // Outbox recorded KIOSK_EXIT_FAILED audit events without attempted plaintext codes
      const outboxFails = rawDb
        .prepare("SELECT payload FROM outbox_events WHERE event_type = 'KIOSK_EXIT_FAILED'")
        .all() as any[];
      expect(outboxFails.length).toBeGreaterThanOrEqual(5);
      for (const row of outboxFails) {
        expect(row.payload).not.toContain('000001');
        expect(row.payload).not.toContain('000002');
        expect(row.payload).not.toContain('83920471');
      }
    } finally {
      try { encDb.close(); } catch {}
      try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
    }
  });
});
