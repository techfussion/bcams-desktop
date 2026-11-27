// @vitest-environment jsdom
import React from 'react';
import { createRequire } from 'module';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, waitFor, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import Database from 'better-sqlite3-multiple-ciphers';
import { useDeviceStore, formatDeviceError } from '@/stores/device-store';
import { useAuthStore } from '@/stores/auth-store';
import { DeviceEnrollmentPage } from '@/pages/device/enrollment';
import { AuditViewerPage } from '@/pages/admin/audit';
import { AccessCodesPage } from '@/pages/admin/access-codes';
import { api } from '@/api';
import {
  AUDIT_ACTION_LABELS,
  AUDIT_ACTION_FILTER_OPTIONS,
  AUDIT_ENTITY_FILTER_OPTIONS,
  getAuditActionLabel,
  getAuditEntityLabel,
} from '@/lib/audit-labels';

const require = createRequire(import.meta.url);
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DeviceManager } = require('../../electron/device/device-manager');
const { DeviceKeyManager } = require('../../electron/device/device-key-manager');
const { runMigrations } = require('../../electron/storage/migrations');
const {
  GateWorkflow,
  evaluateProvisionalPunctuality,
} = require('../../electron/workflows/gate-workflow');

const mockSafeStorage = {
  isAvailable: () => true,
  isEncryptionAvailable: () => true,
  encryptString: (s: string) => Buffer.from(`enc:${s}`, 'utf8'),
  decryptString: (b: Buffer) => b.toString('utf8').replace(/^enc:/, ''),
};

const defaultDeviceSnapshot = {
  isEnrolled: false,
  hasFetchedStatus: true,
  status: 'UNENROLLED' as const,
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
  isLoading: false,
  error: null,
};

describe('BCAMS Batch 10 Workflows', () => {
  let tmpDirs: string[] = [];

  beforeEach(() => {
    vi.restoreAllMocks();
    cleanup();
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
    for (const dir of tmpDirs) {
      if (fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
    tmpDirs = [];
  });

  describe('Part A: Device Enrolment PoP & Error Formatting', () => {
    it('strips hyphens cleanly in signed PoP payload and recovers from corrupt stale key file', async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcams-b10-dm-'));
      tmpDirs.push(dir);
      const dbPath = path.join(dir, 'bcams.db');
      const keyPath = path.join(dir, 'keys', 'device-key.enc');
      fs.mkdirSync(path.dirname(keyPath), { recursive: true });

      // Seed a corrupt key file as if left over from an interrupted/wiped run
      fs.writeFileSync(keyPath, Buffer.from('corrupted-not-valid-key-bytes'));

      const rawDb = new Database(dbPath);
      runMigrations(rawDb, dbPath);

      const keyManager = new DeviceKeyManager(keyPath, mockSafeStorage);
      const deviceManager = new DeviceManager({
        keyManager,
        getRawDb: () => rawDb,
        logger: { log: () => {}, warn: () => {}, error: () => {} },
      });

      const originalFetch = globalThis.fetch;
      let capturedBody: any = null;
      const challenge = 'b10-challenge-nonce-1234';

      globalThis.fetch = vi.fn(async (url: any, init: any) => {
        if (String(url).endsWith('/devices/enroll/challenge')) {
          return {
            ok: true,
            json: async () => ({ challenge }),
          } as any;
        }
        if (String(url).endsWith('/devices/enroll')) {
          capturedBody = JSON.parse(init.body);
          return {
            ok: true,
            json: async () => ({
              deviceId: 'dev-uuid-1',
              humanDeviceId: 'WS-4K7T9W',
              status: 'PENDING',
            }),
          } as any;
        }
        throw new Error(`Unexpected fetch URL: ${url}`);
      }) as any;

      try {
        const res = await deviceManager.enrollDevice({
          apiBaseUrl: 'http://127.0.0.1:3000',
          enrollmentCode: '4K7T-9W2M-PX',
          scannerSerial: 'ZK-SER-01',
          deviceName: 'Lab Workstation',
        });

        expect(res.status).toBe('PENDING');
        expect(res.humanDeviceId).toBe('WS-4K7T9W');
        expect(capturedBody).toBeTruthy();

        const fp = keyManager.computePublicKeyFingerprint(capturedBody.publicKey);
        // Backend canonicalizes code by stripping non-alphanumerics before verifying PoP
        const canonicalPayload = `${challenge}\n4K7T9W2MPX\n${fp}\nZK-SER-01`;
        const isValidSig = crypto.verify(
          'sha256',
          Buffer.from(canonicalPayload, 'utf8'),
          capturedBody.publicKey,
          Buffer.from(capturedBody.proofOfPossession, 'base64'),
        );
        expect(isValidSig).toBe(true);
      } finally {
        globalThis.fetch = originalFetch;
        rawDb.close();
      }
    });

    it('strips Electron IPC wrapper prefixes and maps PoP/code errors cleanly in UI', async () => {
      expect(
        formatDeviceError(
          new Error(
            "Error invoking remote method 'device:enroll': Error: Invalid proof of possession signature",
          ),
          'Fallback',
        ),
      ).toMatch(/Device registration signature could not be verified/i);

      expect(
        formatDeviceError(
          new Error(
            "Error invoking remote method 'device:enroll': Error: Enrollment code has expired",
          ),
          'Fallback',
        ),
      ).toMatch(/This enrollment code has expired/i);

      (window as any).bcamsDesktop = {
        scanner: {
          getStatus: vi.fn().mockResolvedValue({ connected: true, serialNumber: 'ZK-4500-01' }),
        },
        device: {
          getStatus: vi.fn().mockResolvedValue({ isEnrolled: false, status: 'UNENROLLED' }),
          enroll: vi.fn().mockRejectedValue(
            new Error(
              "Error invoking remote method 'device:enroll': Error: Invalid proof of possession signature",
            ),
          ),
          pollStatus: vi.fn(),
          resetRegistration: vi.fn(),
        },
      };

      render(
        <MemoryRouter initialEntries={['/device/enroll']}>
          <Routes>
            <Route path="/device/enroll" element={<DeviceEnrollmentPage />} />
          </Routes>
        </MemoryRouter>,
      );

      const input = await screen.findByPlaceholderText('XXXX-XXXX-XX');
      fireEvent.change(input, { target: { value: '4K7T9W2MPX' } });

      const btn = screen.getByRole('button', { name: /register|enroll|submit/i });
      fireEvent.click(btn);

      await waitFor(() => {
        expect(
          screen.getByText(/Device registration signature could not be verified/i),
        ).toBeTruthy();
      });
      expect(screen.queryByText(/Error invoking remote method/i)).toBeNull();
    });
  });

  describe('Part B: Audit Log Viewer Entity Labels & Complete AuditAction Coverage', () => {
    it('provides an explicit plain-language label for every backend AuditAction enum value and unique filter labels', () => {
      const enumPath = path.resolve(
        __dirname,
        '../../../bcams-be/src/modules/audit-security/audit-action.enum.ts',
      );
      const src = fs.readFileSync(enumPath, 'utf8');
      const enumBodyMatch = src.match(/export enum AuditAction\s*\{([\s\S]*?)\n\}/);
      expect(enumBodyMatch).toBeTruthy();

      const enumValues = new Set<string>();
      for (const line of enumBodyMatch![1].split('\n')) {
        const m = line.match(/^\s*[A-Z0-9_]+\s*=\s*'([A-Z0-9_]+)'\s*,?/);
        if (m) enumValues.add(m[1]);
      }
      expect(enumValues.size).toBeGreaterThan(90);

      const missing = [...enumValues].filter((val) => !AUDIT_ACTION_LABELS[val]);
      expect(missing).toEqual([]);

      // Also ensure every filter dropdown option has a non-empty unique display label
      const labelsSeen = new Set<string>();
      for (const opt of AUDIT_ACTION_FILTER_OPTIONS) {
        expect(opt.label.length).toBeGreaterThan(2);
        expect(labelsSeen.has(opt.label)).toBe(false);
        labelsSeen.add(opt.label);
      }

      // Every entity filter option must match what getAuditEntityLabel displays
      for (const opt of AUDIT_ENTITY_FILTER_OPTIONS) {
        expect(getAuditEntityLabel(opt.value)).toBe(opt.label);
      }
      expect(getAuditEntityLabel('UserAccount')).toBe('User account');
      expect(getAuditEntityLabel('User')).toBe('User account');
      expect(getAuditEntityLabel('DevicePolicy')).toBe('Policy');
      expect(getAuditEntityLabel('GateScan')).toBe('Attendance record');
      expect(getAuditEntityLabel(null)).toBe('System event');
    });

    it('renders actual entity labels instead of AuditLog and exposes raw action code in Technical details', async () => {
      vi.spyOn(api, 'verifyAuditChain').mockResolvedValue({
        verified: true,
        chainLength: 4,
      } as any);
      vi.spyOn(api, 'getLatestAuditCheckpoint').mockResolvedValue(null as any);
      vi.spyOn(api, 'getAuditLogs').mockResolvedValue({
        entries: [
          {
            id: 'aud-b10-1',
            action: 'LOGIN_SUCCESS',
            actorId: 'usr-1',
            actorName: 'Super Admin',
            actorEmail: 'sa@bcams.edu',
            entityType: 'UserAccount',
            entityId: 'acc-1',
            currentHash: 'a'.repeat(64),
            previousHash: '0'.repeat(64),
            timestamp: '2026-11-26T10:00:00Z',
          },
          {
            id: 'aud-b10-2',
            action: 'DEVICE_APPROVE',
            actorId: 'usr-1',
            actorName: 'Super Admin',
            entityType: 'Device',
            entityId: 'dev-1',
            currentHash: 'b'.repeat(64),
            previousHash: 'a'.repeat(64),
            timestamp: '2026-11-26T10:05:00Z',
          },
          {
            id: 'aud-b10-3',
            action: 'SECURITY_ACCESS_DENIED',
            actorId: 'system',
            entityType: '',
            currentHash: 'c'.repeat(64),
            previousHash: 'b'.repeat(64),
            timestamp: '2026-11-26T10:10:00Z',
          },
        ],
        total: 3,
        page: 1,
        limit: 25,
      } as any);

      render(
        <MemoryRouter>
          <AuditViewerPage />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByText(getAuditActionLabel('LOGIN_SUCCESS'))).toBeTruthy();
        expect(screen.getByText(getAuditActionLabel('DEVICE_APPROVE'))).toBeTruthy();
        expect(screen.getByText(getAuditActionLabel('SECURITY_ACCESS_DENIED'))).toBeTruthy();
      });

      expect(screen.getByText('User account')).toBeTruthy();
      expect(screen.getByText('Device')).toBeTruthy();
      expect(screen.getByText('System event')).toBeTruthy();
      expect(screen.queryByText('AuditLog')).toBeNull();

      // Open detail modal on first entry and check Technical details shows Action code
      const inspectButtons = screen.getAllByTitle('Inspect raw event payload');
      fireEvent.click(inspectButtons[0]);

      const dialog = await screen.findByRole('dialog');
      expect(dialog.textContent).toContain('LOGIN_SUCCESS');
      expect(dialog.textContent).toContain('UserAccount');
      expect(dialog.textContent).toContain('Action code');
    });
  });

  describe('Part C: Access Codes Shared Header', () => {
    it('renders the shared Header bar with identical title, subtitle, and Issue Single Code button', async () => {
      useAuthStore.setState({
        user: {
          id: 'sa-b10',
          email: 'sa@bcams.edu',
          fullName: 'Super Admin',
          role: 'super_admin' as any,
          isSuperAdmin: true,
          isHOD: false,
        },
        isAuthenticated: true,
      });

      vi.spyOn(api, 'getDepartments').mockResolvedValue([]);

      const { container } = render(
        <MemoryRouter>
          <AccessCodesPage />
        </MemoryRouter>,
      );

      const headerEl = container.querySelector('header');
      expect(headerEl).toBeTruthy();
      expect(headerEl?.className).toContain('h-14');
      expect(headerEl?.className).toContain('border-b');
      expect(screen.getByText('Access Codes & Credentials')).toBeTruthy();
      expect(
        screen.getByText(
          'Issue and manage one-time activation and password reset codes for institution personnel.',
        ),
      ).toBeTruthy();
      expect(screen.getByRole('button', { name: /Issue Single Code/i })).toBeTruthy();
    });
  });

  describe('Part D: Offline Gate Punctuality Second-Level Precision', () => {
    it('evaluates exact cutoff seconds for both Clock-In and Clock-Out on real GateWorkflow', async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcams-b10-gate-'));
      tmpDirs.push(dir);
      const dbPath = path.join(dir, 'gate.db');
      const rawDb = new Database(dbPath);
      runMigrations(rawDb, dbPath);

      rawDb
        .prepare(
          `INSERT INTO scoped_reference_data (collection_name, item_id, data, version, updated_at)
           VALUES ('staff', 'staff-1', ?, 1, '2026-11-26T00:00:00Z')`,
        )
        .run(
          JSON.stringify({
            id: 'staff-1',
            fullName: 'Adaeze Staff',
            staffId: 'STF-001',
            departmentName: 'Registry',
          }),
        );

      // Standard policy 09:00-17:00, 60m arrival & departure grace -> cutoffs 10:00:00 & 18:00:00 Africa/Lagos (UTC+1)
      rawDb
        .prepare(
          `INSERT INTO scoped_reference_data (collection_name, item_id, data, version, updated_at)
           VALUES ('gate_snapshot', 'current', ?, 1, '2026-11-26T00:00:00Z')`,
        )
        .run(
          JSON.stringify({
            hours: { start: '09:00', end: '17:00' },
            clockInGraceMinutes: 60,
            clockOutGraceMinutes: 60,
            timezone: 'Africa/Lagos',
          }),
        );

      let currentIso = '2026-11-26T09:00:00Z'; // 10:00:00 WAT (exact Clock-In cutoff -> on_time)
      const wf = new GateWorkflow({
        encDb: { getRawDb: () => rawDb },
        clockPort: {
          nowWallClock: () => currentIso,
          nowMonotonicMs: () => 1000,
          getBootId: () => 'boot-test',
        },
        keyStorePort: {
          getDeviceId: async () => 'GATE-TEST-1',
          sign: () => 'sig-test',
        },
        templateCacheManager: {
          getQualityMinimum: () => 40,
          identify: async (probe: string) => ({
            matched: true,
            personId: probe,
            score: 99,
          }),
        },
        isOnline: () => false,
      });

      try {
        // 10:00:00 WAT (exact second cutoff) -> Clock-In ON TIME
        const inExact = await wf.processGateScan({ probeMinutiae: 'staff-1', qualityScore: 90 });
        expect(inExact.clockType).toBe('IN');
        expect(inExact.provisionalPunctuality).toBe('on_time');

        // 18:00:01 WAT (17:00:01Z, 1 second after 18:00:00 cutoff) -> Clock-Out LATE ON LEAVE
        currentIso = '2026-11-26T17:00:01Z';
        const outLate1s = await wf.processGateScan({ probeMinutiae: 'staff-1', qualityScore: 90 });
        expect(outLate1s.clockType).toBe('OUT');
        expect(outLate1s.provisionalPunctuality).toBe('late_leave');

        // Next day: test 10:00:30 WAT (09:00:30Z -> previously misclassified as on_time!) -> LATE
        currentIso = '2026-11-27T09:00:30Z';
        const inLate30s = await wf.processGateScan({ probeMinutiae: 'staff-1', qualityScore: 90 });
        expect(inLate30s.clockType).toBe('IN');
        expect(inLate30s.provisionalPunctuality).toBe('late');

        // 18:00:00 WAT (17:00:00Z, exact Clock-Out cutoff) -> ON TIME
        currentIso = '2026-11-27T17:00:00Z';
        const outExact = await wf.processGateScan({ probeMinutiae: 'staff-1', qualityScore: 90 });
        expect(outExact.clockType).toBe('OUT');
        expect(outExact.provisionalPunctuality).toBe('on_time');

        // Custom grace boundaries verified at second granularity
        const customPolicy = {
          expectedStart: '08:30',
          expectedEnd: '16:15',
          gracePeriodMinutes: 15,
          clockOutGraceMinutes: 20,
        };
        // 08:45:00 -> on_time; 08:45:01 -> late
        expect(
          evaluateProvisionalPunctuality({
            clockType: 'IN',
            hours: 8,
            minutes: 45,
            seconds: 0,
            policy: customPolicy,
          }).provisionalPunctuality,
        ).toBe('on_time');
        expect(
          evaluateProvisionalPunctuality({
            clockType: 'IN',
            hours: 8,
            minutes: 45,
            seconds: 1,
            policy: customPolicy,
          }).provisionalPunctuality,
        ).toBe('late');
        // 16:35:00 -> on_time; 16:35:01 -> late_leave
        expect(
          evaluateProvisionalPunctuality({
            clockType: 'OUT',
            hours: 16,
            minutes: 35,
            seconds: 0,
            policy: customPolicy,
          }).provisionalPunctuality,
        ).toBe('on_time');
        expect(
          evaluateProvisionalPunctuality({
            clockType: 'OUT',
            hours: 16,
            minutes: 35,
            seconds: 1,
            policy: customPolicy,
          }).provisionalPunctuality,
        ).toBe('late_leave');
      } finally {
        rawDb.close();
      }
    });
  });
});
