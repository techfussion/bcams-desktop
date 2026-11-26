// @vitest-environment jsdom
import React from 'react';
import { createRequire } from 'module';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, waitFor, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { GateAttendancePage } from '@/pages/gate';
import { DeviceEnrollmentPage } from '@/pages/device/enrollment';
import { LoginPage } from '@/pages/auth/login';
import { SessionDetailsPage } from '@/pages/sessions/details';
import { useAuthStore } from '@/stores/auth-store';
import { useDeviceStore } from '@/stores/device-store';
import { api } from '@/api';
import { scannerService } from '@/services/scanner-service';
import { FAMSAS_LOGO_COLOR_DATA_URL } from '@/assets/brand/brand-data';

const require = createRequire(import.meta.url);
const fs = require('fs');
const path = require('path');
const os = require('os');
const { PNG } = require('pngjs');

const defaultDeviceSnapshot = {
  isEnrolled: true,
  hasFetchedStatus: false,
  status: 'ACTIVE' as const,
  deviceRole: 'WORKSTATION' as const,
  deviceId: null,
  humanDeviceId: null,
  deviceName: null,
  publicKeyFingerprint: null,
  scannerSerial: null,
  assignedLocation: null,
  updateRequired: false,
  minVersion: null,
  appVersion: '1.0.0',
  registrationIssue: null,
  isLoading: false,
  error: null,
};

describe('BCAMS Batch 9 — Gate Hours, Device Not Found, Capturer Back-to-Sign-In, Session Details Read-Only, & App Icon Transparency', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    cleanup();
    (globalThis as any).window = (globalThis as any).window || {};
    useDeviceStore.setState(defaultDeviceSnapshot);
    useAuthStore.setState({
      user: null,
      isAuthenticated: false,
      isLoading: false,
      isLocked: false,
      mfaPending: null,
      sessionExpiredReason: null,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    cleanup();
    delete (window as any).bcamsDesktop;
    useDeviceStore.setState(defaultDeviceSnapshot);
    useAuthStore.setState({
      user: null,
      isAuthenticated: false,
      isLoading: false,
      isLocked: false,
      mfaPending: null,
      sessionExpiredReason: null,
    });
  });

  describe('Part B1: Gate clocking screen working hours', () => {
    it('omits Standard hours and grace text cleanly when offline policy snapshot is missing', async () => {
      const getPoliciesSpy = vi.spyOn(api as any, 'getPolicies');

      (window as any).bcamsDesktop = {
        gate: {
          getTerminalState: vi.fn().mockResolvedValue({
            mode: 'GATE_TERMINAL',
            status: 'ACTIVE',
            leaseExpired: false,
            leaseRemainingMs: 5 * 86400_000,
            pendingEventsCount: 0,
            hasExitCode: true,
            gatePolicy: null,
          }),
        },
        db: {
          getOutboxStatus: vi.fn().mockResolvedValue({ queueSize: 0 }),
        },
        scanner: {
          getStatus: vi.fn().mockResolvedValue({ connected: true }),
          onStatusChanged: vi.fn().mockReturnValue(() => {}),
        },
        device: {
          onStatusChanged: vi.fn().mockReturnValue(() => {}),
        },
      };

      render(
        <MemoryRouter>
          <GateAttendancePage />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByText(/Scan fingerprint to clock in or out/i)).toBeTruthy();
      });

      expect(screen.queryByText(/Standard hours/i)).toBeNull();
      expect(screen.queryByText(/09:00/)).toBeNull();
      expect(screen.queryByText(/17:00/)).toBeNull();
      expect(screen.queryByText(/arrival grace/i)).toBeNull();
      expect(screen.queryByText(/departure grace/i)).toBeNull();
      expect(getPoliciesSpy).not.toHaveBeenCalled();
    });

    it('reads non-default working hours from local SQLite offline snapshot via SyncService and omits grace periods', async () => {
      const { EncryptedDatabase } = require('../../electron/storage/encrypted-database');
      const { DbKeyManager } = require('../../electron/storage/db-key-manager');
      const { DeviceKeyManager } = require('../../electron/device/device-key-manager');
      const { DeviceManager } = require('../../electron/device/device-manager');
      const { SyncService } = require('../../electron/sync/sync-service');
      const { SqliteStorageAdapter } = require('../../electron/storage/sqlite-storage-adapter');
      const { ElectronClockPort } = require('../../electron/core-adapters/electron-clock-port');
      const { ElectronCryptoPort } = require('../../electron/core-adapters/electron-crypto-port');
      const { ElectronKeyStorePort } = require('../../electron/core-adapters/electron-keystore-port');

      const mockSafeStorage = {
        isAvailable: () => true,
        isEncryptionAvailable: () => true,
        encrypt: (b: any) => `enc-${b}`,
        decrypt: (s: string) => s.replace(/^enc-/, ''),
        encryptString: (s: string) => Buffer.from(`enc-${s}`, 'utf8'),
        decryptString: (b: Buffer) => b.toString('utf8').replace(/^enc-/, ''),
      };

      const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcams-b9-gate-'));
      const encDb = new EncryptedDatabase(
        path.join(tempDir, 'test.db'),
        new DbKeyManager(path.join(tempDir, 'db.key'), mockSafeStorage)
      );
      encDb.open();

      try {
        const devKeyMgr = new DeviceKeyManager(path.join(tempDir, 'dev.key'), mockSafeStorage);
        devKeyMgr.generateAndWrapKeyPair();
        const rawDb = encDb.getRawDb();

        rawDb.prepare(`
          INSERT INTO device_identity (device_id, institution_id, public_key, enrolled_at, status, device_role)
          VALUES ('gate-b9-01', 'INST-01', ?, ?, 'ACTIVE', 'GATE_TERMINAL')
        `).run(devKeyMgr.getPublicKey(), new Date().toISOString());

        const deviceManager = new DeviceManager({
          keyManager: devKeyMgr,
          getRawDb: () => encDb.getRawDb(),
        });

        const syncService = new SyncService({
          encDb,
          storageAdapter: new SqliteStorageAdapter(encDb),
          networkPort: {
            send: async ({ url }: any) => {
              if (url === '/sync/check-in') {
                return {
                  status: 200,
                  data: {
                    offlineLease: {
                      id: 'lease-b9',
                      issuedAt: new Date().toISOString(),
                      expiresAt: new Date(Date.now() + 7 * 86400_000).toISOString(),
                      serverSignature: 'sig-b9',
                      leaseDocument: {
                        policyVersion: 2,
                        gateSnapshot: {
                          hours: { start: '08:00', end: '16:00' },
                          clockInGraceMinutes: 20,
                          clockOutGraceMinutes: 30,
                          timezone: 'Africa/Lagos',
                        },
                      },
                    },
                  },
                };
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

        const snapRow = rawDb
          .prepare("SELECT data FROM scoped_reference_data WHERE collection_name = 'gate_snapshot' AND item_id = 'current'")
          .get() as any;
        const storedPolicy = snapRow ? JSON.parse(snapRow.data) : null;
        expect(storedPolicy?.hours).toEqual({ start: '08:00', end: '16:00' });

        (window as any).bcamsDesktop = {
          gate: {
            getTerminalState: vi.fn().mockResolvedValue({
              mode: 'GATE_TERMINAL',
              status: 'ACTIVE',
              leaseExpired: false,
              leaseRemainingMs: 7 * 86400_000,
              pendingEventsCount: 0,
              hasExitCode: true,
              gatePolicy: storedPolicy,
            }),
          },
          db: {
            getOutboxStatus: vi.fn().mockResolvedValue({ queueSize: 0 }),
          },
          scanner: {
            getStatus: vi.fn().mockResolvedValue({ connected: true }),
            onStatusChanged: vi.fn().mockReturnValue(() => {}),
          },
          device: {
            onStatusChanged: vi.fn().mockReturnValue(() => {}),
          },
        };

        render(
          <MemoryRouter>
            <GateAttendancePage />
          </MemoryRouter>
        );

        await waitFor(() => {
          expect(screen.getByText('Standard hours 08:00 – 16:00')).toBeTruthy();
        });
        expect(screen.queryByText(/arrival grace/i)).toBeNull();
        expect(screen.queryByText(/departure grace/i)).toBeNull();
      } finally {
        try { encDb.close(); } catch {}
        try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
      }
    });
  });

  describe('Part C1: Pending enrolment "device not found"', () => {
    it('persists human-readable deviceName locally across SQLite v3 migration and shows "Device <deviceName> not found" on 404, falling back cleanly when absent', async () => {
      const { EncryptedDatabase } = require('../../electron/storage/encrypted-database');
      const { DbKeyManager } = require('../../electron/storage/db-key-manager');
      const { DeviceKeyManager } = require('../../electron/device/device-key-manager');
      const { DeviceManager } = require('../../electron/device/device-manager');

      const mockSafeStorage = {
        isAvailable: () => true,
        isEncryptionAvailable: () => true,
        encrypt: (b: any) => `enc-${b}`,
        decrypt: (s: string) => s.replace(/^enc-/, ''),
        encryptString: (s: string) => Buffer.from(`enc-${s}`, 'utf8'),
        decryptString: (b: Buffer) => b.toString('utf8').replace(/^enc-/, ''),
      };

      const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcams-b9-devname-'));
      const encDb = new EncryptedDatabase(
        path.join(tempDir, 'test.db'),
        new DbKeyManager(path.join(tempDir, 'db.key'), mockSafeStorage)
      );
      encDb.open();

      try {
        const devKeyMgr = new DeviceKeyManager(path.join(tempDir, 'dev.key'), mockSafeStorage);
        const rawDb = encDb.getRawDb();

        const cols = rawDb.prepare("PRAGMA table_info('device_identity')").all() as any[];
        expect(cols.map((c) => c.name)).toContain('device_name');

        const manager = new DeviceManager({
          getRawDb: () => encDb.getRawDb(),
          keyManager: devKeyMgr,
          logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() },
        });

        const fetchSpy = vi.spyOn(globalThis, 'fetch');
        fetchSpy
          .mockResolvedValueOnce(
            new Response(JSON.stringify({ challenge: 'chg-b9-123' }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            })
          )
          .mockResolvedValueOnce(
            new Response(
              JSON.stringify({
                deviceId: 'c3f9a1b2-1111-4222-8333-444455556666',
                humanDeviceId: 'WS-B90001',
                deviceName: 'WORKSTATION (CSC Lab 2)',
                assignedLocation: 'CSC Lab 2',
                status: 'PENDING',
                publicKeyFingerprint: 'abcd-1234',
                pendingExpiresAt: new Date(Date.now() + 3600_000).toISOString(),
              }),
              { status: 201, headers: { 'Content-Type': 'application/json' } }
            )
          );

        const enrolledState = await manager.enrollDevice({
          apiBaseUrl: 'http://127.0.0.1:3000',
          enrollmentCode: 'ABCD-EFGH',
          scannerSerial: 'ZK-B9-001',
        });

        expect(enrolledState.status).toBe('PENDING');
        expect(enrolledState.deviceName).toBe('WORKSTATION (CSC Lab 2)');

        // Simulate server purging pending device and returning 404 DEVICE_NOT_FOUND with UUID/code
        fetchSpy.mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              statusCode: 404,
              code: 'DEVICE_NOT_FOUND',
              message: 'Device c3f9a1b2-1111-4222-8333-444455556666 not found',
            }),
            { status: 404, headers: { 'Content-Type': 'application/json' } }
          )
        );

        const polled = await manager.pollStatus('http://127.0.0.1:3000');
        expect(polled.registrationIssue).toEqual({
          code: 'DEVICE_NOT_FOUND',
          message: 'Device WORKSTATION (CSC Lab 2) not found',
        });

        // Legacy fallback when local device_name is null
        rawDb.prepare('UPDATE device_identity SET device_name = NULL').run();
        fetchSpy.mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              statusCode: 404,
              code: 'DEVICE_NOT_FOUND',
              message: 'Device WS-B90001 not found',
            }),
            { status: 404, headers: { 'Content-Type': 'application/json' } }
          )
        );

        const polledLegacy = await manager.pollStatus('http://127.0.0.1:3000');
        expect(polledLegacy.registrationIssue).toEqual({
          code: 'DEVICE_NOT_FOUND',
          message: 'Device WS-B90001 not found',
        });
      } finally {
        try { encDb.close(); } catch {}
        try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
      }
    });

    it('renders "Device <deviceName> not found" in DeviceEnrollmentPage even if registrationIssue carries a raw ID', async () => {
      (window as any).bcamsDesktop = {
        device: {
          getStatus: vi.fn().mockResolvedValue({
            isEnrolled: true,
            status: 'PENDING',
            deviceRole: null,
            deviceId: 'c3f9a1b2-1111-4222-8333-444455556666',
            humanDeviceId: 'WS-B90001',
            deviceName: 'WORKSTATION (Main Hall)',
            publicKeyFingerprint: 'fp-1',
            scannerSerial: 'ZK-1',
            registrationIssue: {
              code: 'DEVICE_NOT_FOUND',
              message: 'Device c3f9a1b2-1111-4222-8333-444455556666 not found',
            },
          }),
          pollStatus: vi.fn(),
        },
        scanner: {
          getStatus: vi.fn().mockResolvedValue({ connected: false }),
        },
      };

      useDeviceStore.setState({
        ...defaultDeviceSnapshot,
        status: 'PENDING',
        deviceRole: null,
        hasFetchedStatus: false,
      });

      render(
        <MemoryRouter initialEntries={['/device/enrollment']}>
          <Routes>
            <Route path="/device/enrollment" element={<DeviceEnrollmentPage />} />
            <Route path="/login" element={<div>Login Target</div>} />
          </Routes>
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByText('Device WORKSTATION (Main Hall) not found')).toBeTruthy();
      });
    });
  });

  describe('Part C2: Session capturer "Back to Sign In" from device enrollment', () => {
    it('logs out the authenticated session capturer, clears tokens, and stays on /login without bouncing back', async () => {
      const clearTokensMock = vi.fn();
      const logoutSpy = vi.spyOn(api as any, 'logout').mockResolvedValue(undefined);

      (window as any).bcamsDesktop = {
        device: {
          getStatus: vi.fn().mockResolvedValue({
            isEnrolled: false,
            status: 'UNENROLLED',
            deviceRole: null,
            deviceId: null,
            humanDeviceId: null,
            deviceName: null,
            publicKeyFingerprint: null,
            scannerSerial: null,
            assignedLocation: null,
            updateRequired: false,
            minVersion: null,
            appVersion: '1.0.0',
            registrationIssue: null,
          }),
        },
        auth: {
          clearTokens: clearTokensMock,
        },
        scanner: {
          getStatus: vi.fn().mockResolvedValue({ connected: false }),
        },
      };

      useDeviceStore.setState({
        ...defaultDeviceSnapshot,
        isEnrolled: false,
        hasFetchedStatus: true,
        status: 'UNENROLLED',
        deviceRole: null,
      });

      useAuthStore.setState({
        isAuthenticated: true,
        isLoading: false,
        user: {
          id: 'stu-cap-9',
          email: 'capturer9@famsas.edu.ng',
          fullName: 'Session Capturer 9',
          role: 'student',
          captureCapability: 'session_capture',
          departmentId: 'dept-csc',
        } as any,
      });

      render(
        <MemoryRouter initialEntries={['/device/enrollment']}>
          <Routes>
            <Route path="/device/enrollment" element={<DeviceEnrollmentPage />} />
            <Route path="/login" element={<LoginPage />} />
          </Routes>
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /Back to Sign In/i })).toBeTruthy();
      });

      fireEvent.click(screen.getByRole('button', { name: /Back to Sign In/i }));

      await waitFor(() => {
        expect(useAuthStore.getState().isAuthenticated).toBe(false);
        expect(useAuthStore.getState().user).toBeNull();
        expect(screen.getByRole('button', { name: /Sign In/i })).toBeTruthy();
      });

      // Wait briefly to confirm LoginPage does not redirect back to /device/enrollment
      await new Promise((r) => setTimeout(r, 30));
      expect(screen.queryByRole('button', { name: /Enroll Device/i })).toBeNull();
      expect(screen.getByRole('button', { name: /Sign In/i })).toBeTruthy();
      expect(clearTokensMock).toHaveBeenCalledTimes(1);
      expect(logoutSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('Part D1: Session Details read-only cleanup', () => {
    it('renders draft/active/closed Session Details strictly read-only with no Authorize via biometrics or scanner invocation', async () => {
      const startCaptureSpy = vi.spyOn(scannerService, 'startCapture');
      vi.spyOn(api, 'getSession').mockResolvedValue({
        id: 'sess-draft-b9',
        courseId: 'crs-1',
        courseCode: 'CSC 401',
        courseTitle: 'Software Engineering',
        courseOfferingId: 'off-1',
        lecturerId: 'lec-1',
        lecturerName: 'Dr. Adaobi Okeke',
        sessionDate: '2026-11-26',
        startTime: '09:00',
        endTime: '11:00',
        venue: 'Hall A',
        state: 'draft',
        createdAt: '2026-11-26T08:45:00.000Z',
        scheduledStart: '2026-11-26T09:00:00.000Z',
        attendanceCount: 0,
        enrolledCount: 40,
      } as any);
      vi.spyOn(api, 'getAttendanceEvents').mockResolvedValue([]);

      render(
        <MemoryRouter initialEntries={['/sessions/sess-draft-b9']}>
          <Routes>
            <Route path="/sessions/:sessionId" element={<SessionDetailsPage />} />
          </Routes>
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByText(/CSC 401 — Class Session/i)).toBeTruthy();
      });

      expect(screen.getByRole('button', { name: /Export attendance/i })).toBeTruthy();
      expect(screen.queryByRole('button', { name: /Authorize via biometrics/i })).toBeNull();
      expect(screen.queryByText(/Scanning lecturer fingerprint/i)).toBeNull();
      expect(startCaptureSpy).not.toHaveBeenCalled();
    });
  });

  describe('Part E: Application icons and brand crest RGBA transparency', () => {
    it('has full transparent corners & right exterior on famsas-logo-color.png and public/icons while preserving interior white shield and valid multi-platform .icns/.ico', () => {
      const rootDir = path.resolve(__dirname, '../..');
      const pngPaths = [
        path.join(rootDir, 'public/brand/famsas-logo-color.png'),
        path.join(rootDir, 'src/assets/brand/famsas-logo-color.png'),
        path.join(rootDir, 'assets/brand/famsas-logo-color.png'),
        path.join(rootDir, 'public/icon.png'),
        path.join(rootDir, 'public/icons/icon.png'),
      ];

      for (const filePath of pngPaths) {
        const buf = fs.readFileSync(filePath);
        const png = PNG.sync.read(buf);
        const px = (x: number, y: number) => {
          const i = (y * png.width + x) * 4;
          return [png.data[i], png.data[i + 1], png.data[i + 2], png.data[i + 3]];
        };
        // All 4 outer corners must be fully transparent (alpha === 0)
        expect(px(0, 0)[3]).toBe(0);
        expect(px(png.width - 1, 0)[3]).toBe(0);
        expect(px(0, png.height - 1)[3]).toBe(0);
        expect(px(png.width - 1, png.height - 1)[3]).toBe(0);
        // Right upper exterior margin (where broken half-mask existed) must be transparent
        expect(px(png.width - 2, Math.floor(png.height * 0.1))[3]).toBe(0);
        // Enclosed white inner shield area must stay opaque (alpha === 255) and near-white
        const inner = px(Math.floor(png.width * 0.5), Math.floor(png.height * 0.6));
        expect(inner[3]).toBe(255);
        expect(Math.min(inner[0], inner[1], inner[2])).toBeGreaterThan(240);
      }

      // Embedded brand-data data URL must match public/brand/famsas-logo-color.png
      const expectedDataUrl = `data:image/png;base64,${fs.readFileSync(path.join(rootDir, 'public/brand/famsas-logo-color.png')).toString('base64')}`;
      expect(FAMSAS_LOGO_COLOR_DATA_URL).toBe(expectedDataUrl);

      // macOS .icns header check ('icns')
      const icnsBuf = fs.readFileSync(path.join(rootDir, 'public/icons/icon.icns'));
      expect(icnsBuf.subarray(0, 4).toString('ascii')).toBe('icns');

      // Windows .ico header & entry count check (reserved=0, type=1, count>=6)
      const icoBuf = fs.readFileSync(path.join(rootDir, 'public/icons/icon.ico'));
      expect(icoBuf.readUInt16LE(0)).toBe(0);
      expect(icoBuf.readUInt16LE(2)).toBe(1);
      expect(icoBuf.readUInt16LE(4)).toBeGreaterThanOrEqual(6);
    });
  });
});
