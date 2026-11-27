// @vitest-environment jsdom
import React from 'react';
import { createRequire } from 'module';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, waitFor, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import Database from 'better-sqlite3-multiple-ciphers';
import { useAuthStore } from '@/stores/auth-store';
import { useDeviceStore } from '@/stores/device-store';
import { AppShell } from '@/components/layout/app-shell';
import { AttendanceCapturePage } from '@/pages/attendance/capture';
import { DeviceEnrollmentPage, NO_SCANNER_SENTINEL } from '@/pages/device/enrollment';
import { IdleLockModal } from '@/components/auth/idle-lock-modal';
import { RoleGuard } from '@/components/common/role-guard';
import { api } from '@/api';

const require = createRequire(import.meta.url);
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DeviceManager, NO_SCANNER_SENTINEL: DM_NO_SCANNER } = require('../../electron/device/device-manager');
const { DeviceKeyManager } = require('../../electron/device/device-key-manager');
const { ZkAdapter } = require('../../electron/scanner/zk-adapter');
const { runMigrations } = require('../../electron/storage/migrations');
const { GateWorkflow } = require('../../electron/workflows/gate-workflow');
const { EncryptedDatabase } = require('../../electron/storage/encrypted-database');
const { DbKeyManager } = require('../../electron/storage/db-key-manager');
const { ElectronClockPort } = require('../../electron/core-adapters/electron-clock-port');
const { ElectronKeyStorePort } = require('../../electron/core-adapters/electron-keystore-port');
const { TemplateCacheManager } = require('../../electron/scanner/template-cache-manager');
const { SimulatedAdapter } = require('../../electron/scanner/simulated-adapter');

const mockSafeStorage = {
  isAvailable: () => true,
  isEncryptionAvailable: () => true,
  encryptString: (s: string) => Buffer.from(`enc:${s}`, 'utf8'),
  decryptString: (b: Buffer) => b.toString('utf8').replace(/^enc:/, ''),
};

const activeWorkstationSnapshot = {
  isEnrolled: true,
  hasFetchedStatus: true,
  status: 'ACTIVE' as const,
  deviceRole: 'WORKSTATION' as const,
  deviceId: 'dev-b11-ws',
  humanDeviceId: 'WS-B11001',
  deviceName: 'WORKSTATION (CS Lab)',
  publicKeyFingerprint: 'aa11-bb22-cc33-dd44',
  scannerSerial: null,
  assignedLocation: 'CS Lab',
  updateRequired: false,
  minVersion: null,
  appVersion: '1.0.0',
  registrationIssue: null,
  isLoading: false,
  error: null,
};

const capturerUser = {
  id: 'cap-b11-1',
  email: 'capturer@bcams.edu',
  username: 'capturer_b11',
  fullName: 'Ada Capturer',
  role: 'student' as const,
  captureCapability: 'session_capture' as const,
  isSuperAdmin: false,
  isHOD: false,
  departmentId: 'dept-cs',
};

const superAdminUser = {
  id: 'sa-b11-1',
  email: 'sa@bcams.edu',
  username: 'superadmin_b11',
  fullName: 'Root Admin',
  role: 'super_admin' as const,
  isSuperAdmin: true,
  isHOD: false,
};

const hodUser = {
  id: 'hod-b11-1',
  email: 'hod@bcams.edu',
  username: 'hod_b11',
  fullName: 'Prof. HOD',
  role: 'hod' as const,
  isSuperAdmin: false,
  isHOD: true,
  departmentId: 'dept-cs',
};

const lecturerUser = {
  id: 'lec-b11-1',
  email: 'lec@bcams.edu',
  username: 'lec_b11',
  fullName: 'Dr. Lecturer',
  role: 'lecturer' as const,
  isSuperAdmin: false,
  isHOD: false,
  departmentId: 'dept-cs',
};

describe('BCAMS Batch 11 Desktop Workflows (Parts B & D)', () => {
  let tmpDirs: string[] = [];

  beforeEach(() => {
    vi.restoreAllMocks();
    cleanup();
    useDeviceStore.setState(activeWorkstationSnapshot);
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
    for (const dir of tmpDirs) {
      if (fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
    tmpDirs = [];
  });

  describe('Part B: Honest Scanner Serial Detection & NO_SCANNER Contract', () => {
    it('ZkAdapter exposes null serialNumber/model when disconnected and blocked instead of ZK-UNKNOWN', async () => {
      const adapter = new ZkAdapter({ transport: 'usb' });
      const status = await adapter.getStatus();
      expect(status.connected).toBe(false);
      expect(status.serialNumber).toBeNull();
      expect(status.model).toBeNull();
      await adapter.terminate();
    });

    it('DeviceEnrollmentPage sends NO_SCANNER when no scanner is connected and sends detected serial when connected', async () => {
      useDeviceStore.setState({
        ...activeWorkstationSnapshot,
        isEnrolled: false,
        status: 'UNENROLLED',
        deviceRole: null,
      });

      const enrollIpc = vi.fn().mockResolvedValue({
        ...activeWorkstationSnapshot,
        isEnrolled: true,
        status: 'PENDING',
        scannerSerial: null,
      });

      const getStatusSpy = vi.fn().mockResolvedValue({ connected: false, serialNumber: null });
      (window as any).bcamsDesktop = {
        scanner: {
          getStatus: getStatusSpy,
        },
        device: {
          getStatus: vi.fn().mockResolvedValue({ isEnrolled: false, status: 'UNENROLLED' }),
          enroll: enrollIpc,
          pollStatus: vi.fn(),
          resetRegistration: vi.fn(),
        },
      };

      render(
        <MemoryRouter initialEntries={['/device/enrollment']}>
          <Routes>
            <Route path="/device/enrollment" element={<DeviceEnrollmentPage />} />
            <Route path="/login" element={<div>Login Page</div>} />
          </Routes>
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(getStatusSpy).toHaveBeenCalledTimes(1);
      });

      fireEvent.change(screen.getByPlaceholderText('XXXX-XXXX-XX'), {
        target: { value: '4K7T9W2MPX' },
      });
      fireEvent.click(screen.getByRole('button', { name: /Enroll Device/i }));

      await waitFor(() => {
        expect(enrollIpc).toHaveBeenCalledWith('4K7T-9W2M-PX', NO_SCANNER_SENTINEL);
      });

      // Now verify real connected scanner serial flows through faithfully
      cleanup();
      enrollIpc.mockClear();
      useDeviceStore.setState({
        ...activeWorkstationSnapshot,
        isEnrolled: false,
        status: 'UNENROLLED',
        deviceRole: null,
      });
      const connectedGetStatusSpy = vi.fn().mockResolvedValue({
        connected: true,
        model: 'Futronic FS80H',
        serialNumber: 'FUT-REAL-8001',
      });
      (window as any).bcamsDesktop.scanner.getStatus = connectedGetStatusSpy;

      render(
        <MemoryRouter initialEntries={['/device/enrollment']}>
          <Routes>
            <Route path="/device/enrollment" element={<DeviceEnrollmentPage />} />
            <Route path="/login" element={<div>Login Page</div>} />
          </Routes>
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(connectedGetStatusSpy).toHaveBeenCalledTimes(1);
      });

      fireEvent.change(screen.getByPlaceholderText('XXXX-XXXX-XX'), {
        target: { value: '4K7T9W2MPX' },
      });
      fireEvent.click(screen.getByRole('button', { name: /Enroll Device/i }));

      await waitFor(() => {
        expect(enrollIpc).toHaveBeenCalledWith('4K7T-9W2M-PX', 'FUT-REAL-8001');
      });
    });

    it('DeviceManager.enrollDevice defaults to NO_SCANNER (not ZK-4500-DESKTOP-01), signs exact payload, and stores null scanner_serial', async () => {
      expect(DM_NO_SCANNER).toBe('NO_SCANNER');

      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcams-b11-dm-'));
      tmpDirs.push(dir);
      const rawDb = new Database(path.join(dir, 'bcams.db'));
      runMigrations(rawDb, path.join(dir, 'bcams.db'));

      const keyMgr = new DeviceKeyManager(path.join(dir, 'dev.key'), mockSafeStorage);
      const devMgr = new DeviceManager({
        keyManager: keyMgr,
        getRawDb: () => rawDb,
        logger: { log: () => {}, warn: () => {}, error: () => {} },
      });

      const origFetch = globalThis.fetch;
      let capturedEnrollBody: any = null;
      let capturedHbBody: any = null;
      globalThis.fetch = vi.fn(async (url: any, init: any) => {
        if (String(url).endsWith('/devices/enroll/challenge')) {
          return { ok: true, json: async () => ({ challenge: 'chg-b11-1' }) } as any;
        }
        if (String(url).endsWith('/devices/enroll')) {
          capturedEnrollBody = JSON.parse(init.body);
          return {
            ok: true,
            json: async () => ({
              deviceId: 'dev-b11-uuid',
              humanDeviceId: 'WS-B11AA',
              status: 'PENDING',
            }),
          } as any;
        }
        if (String(url).endsWith('/devices/heartbeat')) {
          capturedHbBody = JSON.parse(init.body);
          return { ok: true, json: async () => ({ status: 'HEALTHY', updateRequired: false }) } as any;
        }
        throw new Error(`Unexpected fetch ${url}`);
      }) as any;

      try {
        const res = await devMgr.enrollDevice({
          apiBaseUrl: 'http://127.0.0.1:3000',
          enrollmentCode: '4K7T-9W2M-PX',
        });

        expect(capturedEnrollBody.scannerSerial).toBe('NO_SCANNER');
        expect(capturedEnrollBody.scannerSerial).not.toBe('ZK-4500-DESKTOP-01');
        expect(capturedEnrollBody.scannerModel).toBeUndefined();
        expect(res.scannerSerial).toBeNull();

        const fp = keyMgr.computePublicKeyFingerprint(capturedEnrollBody.publicKey);
        const signedMsg = `chg-b11-1\n4K7T9W2MPX\n${fp}\nNO_SCANNER`;
        expect(
          crypto.verify(
            'sha256',
            Buffer.from(signedMsg, 'utf8'),
            capturedEnrollBody.publicKey,
            Buffer.from(capturedEnrollBody.proofOfPossession, 'base64'),
          ),
        ).toBe(true);

        // Simulate device activation in local SQLite -> heartbeat without scanner omits scannerSerial
        rawDb
          .prepare("UPDATE device_identity SET status = 'ACTIVE', token = 'tok-1'")
          .run();
        await devMgr.sendHeartbeat('http://127.0.0.1:3000', {});
        expect(capturedHbBody.scannerSerial).toBeUndefined();

        // Later attaching real scanner sends the real serial cleanly
        await devMgr.sendHeartbeat('http://127.0.0.1:3000', { scannerSerial: 'FUT-ATTACHED-77' });
        expect(capturedHbBody.scannerSerial).toBe('FUT-ATTACHED-77');
      } finally {
        globalThis.fetch = origFetch;
        rawDb.close();
      }
    });

    it('GateWorkflow does not inject hardcoded ZK-OPTICAL-SENSOR fallback when scannerSerial is omitted', async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcams-b11-gw-'));
      tmpDirs.push(dir);
      const dbKeyMgr = new DbKeyManager(path.join(dir, 'db.key'), mockSafeStorage);
      const encDb = new EncryptedDatabase(path.join(dir, 'gate.db'), dbKeyMgr);
      encDb.open();

      const rawDb = encDb.getRawDb();
      rawDb
        .prepare(
          `INSERT INTO device_identity (device_id, institution_id, public_key, enrolled_at, status, device_role, exit_code_version, updated_at)
           VALUES ('dev-gw', 'DEFAULT', 'pk', '2026-11-27T00:00:00Z', 'ACTIVE', 'GATE_TERMINAL', 1, '2026-11-27T00:00:00Z')`,
        )
        .run();
      rawDb
        .prepare(
          `INSERT INTO offline_leases (id, user_id, role, granted_at, expires_at, signature, device_id)
           VALUES ('lease-1', 'sys', 'GATE_TERMINAL', '2026-11-26T00:00:00Z', '2099-01-01T00:00:00Z', 'sig', 'dev-gw')`,
        )
        .run();
      rawDb
        .prepare(
          `INSERT INTO scoped_reference_data (collection_name, item_id, data, version, updated_at)
           VALUES ('staff', 'staff-1', ?, 1, '2026-11-26T00:00:00Z')`,
        )
        .run(JSON.stringify({ id: 'staff-1', fullName: 'Adaeze Staff', staffId: 'STF-1', departmentName: 'CS' }));

      const adapter = new SimulatedAdapter();
      await adapter.connect('usb');
      const tplCache = new TemplateCacheManager({
        getRawDb: () => rawDb,
        scannerPort: adapter,
        safeStorage: mockSafeStorage,
      });
      const tplBuf = Buffer.alloc(512, 7).toString('base64');
      await adapter.loadTemplates([
        { templateId: 't1', personId: 'staff-1', fingerIndex: 1, minutiae: tplBuf, algorithm: 'test' },
      ]);
      adapter.identify = vi.fn().mockResolvedValue({
        matched: true,
        score: 88,
        personId: 'staff-1',
        matchedPersonId: 'staff-1',
      });

      const keyMgr = new DeviceKeyManager(path.join(dir, 'dev.key'), mockSafeStorage);
      keyMgr.generateAndWrapKeyPair(true);
      const wf = new GateWorkflow({
        encDb,
        clockPort: new ElectronClockPort(),
        keyStorePort: new ElectronKeyStorePort({ deviceKeyManager: keyMgr, getRawDb: () => rawDb }),
        templateCacheManager: tplCache,
        isOnline: () => false,
      });

      const res = await wf.processGateScan({ probeMinutiae: tplBuf, qualityScore: 90 });
      expect(res.success).toBe(true);

      const outboxRow = rawDb.prepare('SELECT payload FROM outbox_events ORDER BY sequence_number DESC LIMIT 1').get() as any;
      const parsedPayload = JSON.parse(outboxRow.payload);
      expect(parsedPayload.scannerSerial).toBeUndefined();
      await adapter.disconnect();
      encDb.close();
    });
  });

  describe('Part D: Session Capturer Sidebar Removal, Header Sign Out & Non-Capturer Regression', () => {
    it('Session Capturer renders AppShell with NO Sidebar, places Sign Out beside Initiate Class Session & Close session, and signs out cleanly to /login', async () => {
      const logoutSpy = vi.fn(async () => {
        useAuthStore.setState({ user: null, isAuthenticated: false });
      });

      useAuthStore.setState({
        user: capturerUser as any,
        isAuthenticated: true,
        logout: logoutSpy,
      });

      vi.spyOn(api, 'getSessions').mockResolvedValue([]);
      vi.spyOn(api, 'getEligibleOfferings').mockResolvedValue([]);

      const { container } = render(
        <MemoryRouter initialEntries={['/attendance/capture']}>
          <Routes>
            <Route element={<AppShell />}>
              <Route path="/attendance/capture" element={<AttendanceCapturePage />} />
            </Route>
            <Route path="/login" element={<div>Login Screen Reached</div>} />
          </Routes>
        </MemoryRouter>,
      );

      // 1. Zero sidebar rendered for session capturer
      expect(container.querySelector('aside')).toBeNull();
      expect(screen.queryByLabelText(/Collapse sidebar/i)).toBeNull();

      await waitFor(() => {
        expect(screen.getAllByRole('button', { name: /Initiate Class Session/i }).length).toBeGreaterThan(0);
      });

      // 2. Sign Out sits directly to the right beside Initiate Class Session in header container
      const initHeaderBtn = screen.getAllByRole('button', { name: /Initiate Class Session/i })[0];
      const headerButtonsRow = initHeaderBtn.parentElement!;
      const signOutBtn = screen.getByRole('button', { name: /Sign Out/i });
      expect(headerButtonsRow.contains(signOutBtn)).toBe(true);
      expect(initHeaderBtn.nextElementSibling).toBe(signOutBtn);

      // 3. Clicking Sign Out triggers logout() and navigates to /login
      fireEvent.click(signOutBtn);
      await waitFor(() => {
        expect(logoutSpy).toHaveBeenCalledTimes(1);
        expect(screen.getByText('Login Screen Reached')).toBeTruthy();
      });

      // 4. Repeat when an active session is open: Sign Out sits beside Close session and navigates to /login
      cleanup();
      logoutSpy.mockClear();
      useAuthStore.setState({
        user: capturerUser as any,
        isAuthenticated: true,
        logout: logoutSpy,
      });
      vi.spyOn(api, 'getSessions').mockResolvedValue([
        {
          id: 'sess-active-b11',
          courseId: 'crs-1',
          courseCode: 'CSC 301',
          courseTitle: 'Algorithms',
          lecturerId: 'lec-1',
          lecturerName: 'Dr. Turing',
          status: 'active',
          state: 'active',
          venue: 'ETF Hall',
          enrolledCount: 25,
        } as any,
      ]);
      vi.spyOn(api, 'getAttendanceEvents').mockResolvedValue([]);

      const activeView = render(
        <MemoryRouter initialEntries={['/attendance/capture']}>
          <Routes>
            <Route element={<AppShell />}>
              <Route path="/attendance/capture" element={<AttendanceCapturePage />} />
            </Route>
            <Route path="/login" element={<div>Active Logout Reached Login</div>} />
          </Routes>
        </MemoryRouter>,
      );

      expect(activeView.container.querySelector('aside')).toBeNull();
      const closeBtn = await screen.findByRole('button', { name: /Close session/i });
      const activeSignOutBtn = screen.getByRole('button', { name: /Sign Out/i });
      expect(closeBtn.parentElement!.contains(activeSignOutBtn)).toBe(true);
      expect(closeBtn.nextElementSibling).toBe(activeSignOutBtn);

      fireEvent.click(activeSignOutBtn);
      await waitFor(() => {
        expect(logoutSpy).toHaveBeenCalledTimes(1);
        expect(screen.getByText('Active Logout Reached Login')).toBeTruthy();
      });
    });

    it.each([
      { label: 'Super Admin', user: superAdminUser },
      { label: 'HOD', user: hodUser },
      { label: 'Lecturer', user: lecturerUser },
    ])('$label keeps Sidebar and functional sidebar logout button in AppShell', async ({ user }) => {
      const logoutSpy = vi.fn(async () => {});
      useAuthStore.setState({
        user: user as any,
        isAuthenticated: true,
        logout: logoutSpy,
      });

      const { container } = render(
        <MemoryRouter initialEntries={['/']}>
          <Routes>
            <Route element={<AppShell />}>
              <Route path="/" element={<div>Dashboard Workspace</div>} />
            </Route>
          </Routes>
        </MemoryRouter>,
      );

      expect(container.querySelector('aside')).not.toBeNull();
      expect(screen.getByText('Dashboard')).toBeTruthy();

      const sidebarLogoutBtn = screen.getByTitle('Sign out');
      fireEvent.click(sidebarLogoutBtn);
      expect(logoutSpy).toHaveBeenCalledTimes(1);
    });

    it('Session Capturer can also reach logout from IdleLockModal and RoleGuard restricted fallback', async () => {
      const logoutSpy = vi.fn(async () => {
        useAuthStore.setState({ user: null, isAuthenticated: false, isLocked: false });
      });

      // IdleLockModal
      useAuthStore.setState({
        user: capturerUser as any,
        isAuthenticated: true,
        isLocked: true,
        logout: logoutSpy,
      });
      render(
        <MemoryRouter>
          <IdleLockModal />
        </MemoryRouter>,
      );
      fireEvent.click(screen.getByRole('button', { name: /Switch Account or Sign Out/i }));
      expect(logoutSpy).toHaveBeenCalledTimes(1);

      // RoleGuard Access Restricted fallback
      cleanup();
      logoutSpy.mockClear();
      useAuthStore.setState({
        user: capturerUser as any,
        isAuthenticated: true,
        logout: logoutSpy,
      });

      render(
        <MemoryRouter initialEntries={['/restricted']}>
          <Routes>
            <Route
              path="/restricted"
              element={
                <RoleGuard roles={['super_admin']}>
                  <div>Hidden</div>
                </RoleGuard>
              }
            />
            <Route path="/login" element={<div>Login From Fallback</div>} />
          </Routes>
        </MemoryRouter>,
      );

      const fallbackSignOut = await screen.findByRole('button', { name: /Sign Out/i });
      fireEvent.click(fallbackSignOut);
      await waitFor(() => {
        expect(logoutSpy).toHaveBeenCalledTimes(1);
        expect(screen.getByText('Login From Fallback')).toBeTruthy();
      });
    });
  });
});
