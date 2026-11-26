// @vitest-environment jsdom
/**
 * BCAMS Desktop — Batch 7 Session Capture Gate & Device Lifecycle Tests
 *
 * Verifies:
 * - B1: Un-enrolled / non-ACTIVE session capturer is redirected to /device/enrollment on login & /attendance/capture
 * - C1: DeviceManager handles server 404 (DEVICE_NOT_FOUND) and PENDING_EXPIRED; resetRegistration returns UNENROLLED;
 *       DeviceEnrollmentPage displays error banners and Cancel & Restart Registration flow
 * - C2: Corrupted / locked SQLite database cannot be opened silently; wipeAndResetLocalDatabase deletes corrupted/locked
 *       artifacts and re-initializes fresh empty encrypted DB in UNENROLLED state; DatabaseLockedPage preserves Retry &
 *       documented recovery steps while requiring exact "RESET DATABASE" typed confirmation before wipe
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { createRequire } from 'module';

import { useAuthStore } from '@/stores/auth-store';
import { useDeviceStore } from '@/stores/device-store';
import { LoginPage } from '@/pages/auth/login';
import { AttendanceCapturePage } from '@/pages/attendance/capture';
import { DeviceEnrollmentPage } from '@/pages/device/enrollment';
import { DatabaseLockedPage } from '@/pages/device/database-locked';
import { api } from '@/api';
import type { User } from '@/types';

const require = createRequire(import.meta.url);
const { DeviceManager } = require('../../electron/device/device-manager');
const { DbKeyManager } = require('../../electron/storage/db-key-manager');
const { EncryptedDatabase } = require('../../electron/storage/encrypted-database');
const { wipeAndResetLocalDatabase } = require('../../electron/storage/db-recovery');

const capturerUser: User = {
  id: 'stu-cap-b7',
  email: 'capturer@famsas.edu.ng',
  fullName: 'Amina Capturer',
  role: 'student',
  captureCapability: 'session_capture',
  departmentId: 'dept-csc',
  departmentName: 'Computer Science',
};

function createMockRawDb() {
  const rows: any[] = [];
  return {
    rows,
    prepare(sql: string) {
      return {
        get() {
          return rows[0] || null;
        },
        run(...args: any[]) {
          if (/DELETE FROM device_identity/i.test(sql)) {
            rows.length = 0;
          } else if (/INSERT INTO device_identity/i.test(sql)) {
            rows.push({
              device_id: args[0],
              institution_id: args[1],
              public_key: args[2],
              enrolled_at: args[3],
              status: args[4],
              scanner_serial: args[5],
              human_device_id: args[6],
              is_wiped: 0,
              updated_at: args[7],
            });
          } else if (/UPDATE device_identity/i.test(sql) && rows[0]) {
            rows[0].status = args[0] || rows[0].status;
          }
          return { changes: 1 };
        },
      };
    },
  };
}

describe('Batch 7 — Session Capturer Device Gate & Device Lifecycle Recovery', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    cleanup();
    (globalThis as any).window = (globalThis as any).window || {};
  });

  afterEach(() => {
    vi.restoreAllMocks();
    cleanup();
    delete (window as any).bcamsDesktop;
  });

  describe('Part B1: Session Capturer Enrollment Redirect', () => {
    it('redirects authenticated session capturer to /device/enrollment when device is UNENROLLED or PENDING', async () => {
      (window as any).bcamsDesktop = {
        device: {
          getStatus: vi.fn().mockResolvedValue({
            isEnrolled: false,
            status: 'PENDING',
            deviceRole: null,
          }),
        },
      };

      useDeviceStore.setState({
        isEnrolled: false,
        hasFetchedStatus: false,
        status: 'PENDING',
        deviceRole: null,
      });

      useAuthStore.setState({
        isAuthenticated: true,
        isLoading: false,
        user: capturerUser,
        mfaPending: null,
      } as any);

      render(
        <MemoryRouter initialEntries={['/login']}>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/device/enrollment" element={<div>Device Enrollment Screen Target</div>} />
            <Route path="/attendance/capture" element={<div>Capture Terminal Screen Target</div>} />
          </Routes>
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByText('Device Enrollment Screen Target')).toBeTruthy();
      });
    });

    it('redirects direct /attendance/capture access to /device/enrollment when device is not ACTIVE', async () => {
      useDeviceStore.setState({
        isEnrolled: false,
        hasFetchedStatus: true,
        status: 'UNENROLLED',
        deviceRole: null,
      });

      useAuthStore.setState({
        isAuthenticated: true,
        isLoading: false,
        user: capturerUser,
      } as any);

      vi.spyOn(api, 'getSessions').mockResolvedValue([]);
      vi.spyOn(api, 'getEligibleOfferings').mockResolvedValue([]);

      render(
        <MemoryRouter initialEntries={['/attendance/capture']}>
          <Routes>
            <Route path="/attendance/capture" element={<AttendanceCapturePage />} />
            <Route path="/device/enrollment" element={<div>Device Enrollment Screen Target</div>} />
          </Routes>
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByText('Device Enrollment Screen Target')).toBeTruthy();
      });
    });
  });

  describe('Part C1: Pending Device Not Found, Expiry & Cancel/Restart Recovery', () => {
    it('sets registrationIssue on 404 DEVICE_NOT_FOUND and PENDING_EXPIRED, and resets cleanly to UNENROLLED', async () => {
      const mockDb = createMockRawDb();
      mockDb.rows.push({
        device_id: 'dev-pending-001',
        institution_id: 'DEFAULT',
        public_key: '-----BEGIN PUBLIC KEY-----\nTEST\n-----END PUBLIC KEY-----',
        status: 'PENDING',
        scanner_serial: 'ZK-B7-001',
        human_device_id: 'BCAMS-B7-001',
        is_wiped: 0,
      });

      const keyManager = {
        hasKey: vi.fn().mockReturnValue(true),
        loadKey: vi.fn().mockReturnValue({ publicKey: 'pub', fingerprint: 'fp-b7-001' }),
        getPublicKeyFingerprint: vi.fn().mockReturnValue('fp-b7-001'),
        wipeKey: vi.fn(),
        sign: vi.fn().mockReturnValue('sig'),
      };

      const sentUpdates: any[] = [];
      const manager = new DeviceManager({
        getRawDb: () => mockDb,
        keyManager,
        getMainWindow: () => ({
          isDestroyed: () => false,
          webContents: {
            send: (_ch: string, payload: any) => sentUpdates.push(payload),
          },
        }),
        logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() },
      });

      const fetchMock = vi.spyOn(globalThis, 'fetch');

      // 1. Server returns 404 DEVICE_NOT_FOUND
      fetchMock.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            statusCode: 404,
            code: 'DEVICE_NOT_FOUND',
            message: 'Pending device record not found on server.',
          }),
          { status: 404, headers: { 'Content-Type': 'application/json' } }
        )
      );

      const state404 = await manager.pollStatus('http://127.0.0.1:3000');
      expect(state404.status).toBe('PENDING');
      expect(state404.registrationIssue).toEqual({
        code: 'DEVICE_NOT_FOUND',
        message: 'Pending device record not found on server.',
      });

      // 2. Server returns PENDING_EXPIRED
      fetchMock.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            status: 'EXPIRED',
            code: 'PENDING_EXPIRED',
            expired: true,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );

      const stateExpired = await manager.pollStatus('http://127.0.0.1:3000');
      expect(stateExpired.registrationIssue).toEqual(
        expect.objectContaining({ code: 'PENDING_EXPIRED' })
      );

      // 3. Reset registration wipes local device_identity and keypair back to UNENROLLED
      const resetState = await manager.resetRegistration();
      expect(keyManager.wipeKey).toHaveBeenCalledTimes(1);
      expect(mockDb.rows).toHaveLength(0);
      expect(resetState.status).toBe('UNENROLLED');
      expect(resetState.isEnrolled).toBe(false);
      expect(resetState.registrationIssue).toBeNull();
      expect(sentUpdates.length).toBeGreaterThanOrEqual(3);
    });

    it('renders visible issue banner and Cancel & Restart Registration button in DeviceEnrollmentPage', async () => {
      const resetMock = vi.fn().mockResolvedValue({
        isEnrolled: false,
        status: 'UNENROLLED',
        deviceRole: null,
        deviceId: null,
        humanDeviceId: null,
        publicKeyFingerprint: null,
        scannerSerial: null,
        assignedLocation: null,
        updateRequired: false,
        minVersion: null,
        appVersion: '1.0.0',
        registrationIssue: null,
      });

      (window as any).bcamsDesktop = {
        device: {
          getStatus: vi.fn().mockResolvedValue({
            isEnrolled: true,
            status: 'PENDING',
            deviceRole: null,
            deviceId: 'dev-pend-ui',
            humanDeviceId: 'BCAMS-PEND-UI',
            publicKeyFingerprint: 'fp-ui',
            scannerSerial: 'ZK-UI',
            registrationIssue: {
              code: 'DEVICE_NOT_FOUND',
              message: 'Pending registration disappeared from server.',
            },
          }),
          pollStatus: vi.fn(),
          resetRegistration: resetMock,
        },
        scanner: {
          getStatus: vi.fn().mockResolvedValue({ connected: false }),
        },
      };

      render(
        <MemoryRouter initialEntries={['/device/enrollment']}>
          <Routes>
            <Route path="/device/enrollment" element={<DeviceEnrollmentPage />} />
            <Route path="/login" element={<div>Login</div>} />
          </Routes>
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByText(/Pending Registration Not Found on Server/i)).toBeTruthy();
        expect(screen.getByText(/Pending registration disappeared from server\./i)).toBeTruthy();
      });

      const cancelBtn = screen.getByRole('button', { name: /Cancel & Restart Registration/i });
      fireEvent.click(cancelBtn);

      await waitFor(() => {
        expect(resetMock).toHaveBeenCalledTimes(1);
        expect(screen.getByRole('button', { name: /Enroll Device/i })).toBeTruthy();
      });
    });
  });

  describe('Part C2: Corrupted / Locked Local DB Recovery & Wipe Confirmation', () => {
    it('fails to open physically corrupted SQLite DB, then wipes and re-initializes fresh empty UNENROLLED DB', () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcams-c2-recovery-'));
      try {
        const dbPath = path.join(tmpDir, 'bcams.db');
        const keyPath = path.join(tmpDir, 'db.key.enc');
        const deviceKeyPath = path.join(tmpDir, 'device-key.enc');
        const tokenPath = path.join(tmpDir, 'refresh.token.enc');
        const corruptedDir = path.join(tmpDir, 'corrupted');

        const mockSafeStorage = {
          isEncryptionAvailable: () => true,
          encryptString: (s: string) => Buffer.from(`ENC:${s}`),
          decryptString: (b: Buffer) => b.toString('utf8').replace(/^ENC:/, ''),
        };

        // Create and populate an encrypted DB first
        const km1 = new DbKeyManager(keyPath, mockSafeStorage);
        const db1 = new EncryptedDatabase(dbPath, km1, { autoQuarantine: false });
        db1.open();
        db1.getRawDb().prepare('DELETE FROM device_identity').run();
        db1.getRawDb()
          .prepare(
            `INSERT INTO device_identity (device_id, institution_id, public_key, enrolled_at, status)
             VALUES ('dev-old', 'DEFAULT', 'pk', '2026-01-01T00:00:00Z', 'ACTIVE')`
          )
          .run();
        db1.close();

        // Corrupt database file & create stale companion artifacts
        fs.writeFileSync(dbPath, Buffer.from('CORRUPTED_NOT_SQLITE_HEADER_1234567890'));
        fs.writeFileSync(`${dbPath}-wal`, Buffer.from('corrupt-wal'));
        fs.writeFileSync(`${dbPath}-shm`, Buffer.from('corrupt-shm'));
        fs.writeFileSync(deviceKeyPath, Buffer.from('stale-device-key'));
        fs.writeFileSync(tokenPath, Buffer.from('stale-refresh-token'));
        fs.mkdirSync(corruptedDir, { recursive: true });
        fs.writeFileSync(path.join(corruptedDir, 'old.db'), Buffer.from('old-corrupted'));

        // Opening corrupted DB throws and stays locked
        const km2 = new DbKeyManager(keyPath, mockSafeStorage);
        const dbCorrupt = new EncryptedDatabase(dbPath, km2, { autoQuarantine: false });
        expect(() => dbCorrupt.open()).toThrow();

        // Execute wipeAndResetLocalDatabase -> cleanly removes all locked/corrupted files & re-opens fresh DB
        let freshDeviceCount = -1;
        const wipeResult = wipeAndResetLocalDatabase({
          dbPath,
          keyPath,
          deviceKeyPath,
          tokenPath,
          closeDb: () => {},
          wipeDeviceKey: () => {},
          clearTokens: () => {},
          onResetComplete: () => {
            const kmFresh = new DbKeyManager(keyPath, mockSafeStorage);
            const dbFresh = new EncryptedDatabase(dbPath, kmFresh);
            dbFresh.open();
            const row = dbFresh.getRawDb().prepare('SELECT COUNT(*) as cnt FROM device_identity').get();
            freshDeviceCount = row.cnt;
            dbFresh.close();
          },
        });

        expect(wipeResult.success).toBe(true);
        expect(fs.existsSync(deviceKeyPath)).toBe(false);
        expect(fs.existsSync(tokenPath)).toBe(false);
        expect(fs.existsSync(corruptedDir)).toBe(false);
        expect(freshDeviceCount).toBe(0);
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    });

    it('preserves recovery instructions & Retry on DatabaseLockedPage and requires exact RESET DATABASE confirmation', async () => {
      const wipeMock = vi.fn().mockResolvedValue({ success: true, redirectTo: '/device/enrollment' });
      const getStatusMock = vi.fn().mockResolvedValue({
        isEnrolled: false,
        status: 'UNENROLLED',
        deviceRole: null,
      });

      (window as any).bcamsDesktop = {
        db: { wipeAndReset: wipeMock },
        device: { getStatus: getStatusMock },
        auth: { logout: vi.fn().mockResolvedValue(undefined) },
      };

      useDeviceStore.setState({
        isEnrolled: false,
        hasFetchedStatus: true,
        status: 'DATABASE_LOCKED',
        deviceRole: null,
        error: 'Encrypted database unwrap failed',
      });

      render(
        <MemoryRouter>
          <DatabaseLockedPage />
        </MemoryRouter>
      );

      // Existing documented recovery steps & Retry preserved
      expect(screen.getByText('Zero data deleted or quarantined')).toBeTruthy();
      expect(screen.getByText('Verify OS User Account')).toBeTruthy();
      expect(screen.getByText('Documented Recovery Instructions')).toBeTruthy();
      expect(screen.getByRole('button', { name: /Retry/i })).toBeTruthy();

      // Open Wipe confirmation panel
      fireEvent.click(screen.getByRole('button', { name: /Wipe Local Database & Reset Device/i }));

      const confirmBtn = screen.getByRole('button', { name: /Confirm Wipe & Reset/i }) as HTMLButtonElement;
      expect(confirmBtn.disabled).toBe(true);

      const input = screen.getByLabelText(/Type.*RESET DATABASE.*to confirm/i);
      fireEvent.change(input, { target: { value: 'WRONG' } });
      expect(confirmBtn.disabled).toBe(true);

      fireEvent.change(input, { target: { value: 'RESET DATABASE' } });
      expect(confirmBtn.disabled).toBe(false);

      fireEvent.click(confirmBtn);

      await waitFor(() => {
        expect(wipeMock).toHaveBeenCalledWith('RESET DATABASE');
      });
    });
  });
});
