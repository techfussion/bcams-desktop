/**
 * @vitest-environment jsdom
 */
import React from 'react';
import { createRequire } from 'module';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { PoliciesTab } from '../pages/academic/academia/policies-tab';
import { GateRecordsPage } from '../pages/gate/records';
import { api } from '../api';
import { useAuthStore } from '../stores/auth-store';
import type { Policy } from '../types';

const require = createRequire(import.meta.url);

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

vi.mock('../hooks/use-toast', () => {
  const toastFn: any = vi.fn();
  toastFn.success = vi.fn();
  toastFn.error = vi.fn();
  toastFn.info = vi.fn();
  return {
    useToast: () => ({
      toast: toastFn,
    }),
  };
});

const { mockDownloadCSV } = vi.hoisted(() => ({
  mockDownloadCSV: vi.fn(),
}));

vi.mock('../domain/export-utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../domain/export-utils')>();
  return {
    ...actual,
    downloadCSV: mockDownloadCSV,
  };
});

beforeEach(() => {
  vi.restoreAllMocks();
  mockDownloadCSV.mockReset();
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
      departmentIds: [],
    } as any,
    isAuthenticated: true,
    isLoading: false,
  });
});

afterEach(() => {
  cleanup();
});

describe('Batch 8 Part D4/D5 Desktop: Clock-Out Grace Period & Gate Punctuality Labels', () => {
  it('parses clockOutGraceMinutes from backend policy config in api.getPolicies', async () => {
    vi.spyOn(api as any, 'request').mockResolvedValueOnce([
      {
        id: 'pol-punct-1',
        type: 'PUNCTUALITY_HOURS',
        scopeLevel: 'INSTITUTION',
        config: {
          expectedStartHour: 9,
          expectedEndHour: 17,
          expectedStart: '09:00',
          expectedEnd: '17:00',
          gracePeriodMinutes: 20,
          clockOutGraceMinutes: 45,
        },
        version: 2,
        effectiveFrom: '2026-11-01T00:00:00.000Z',
      },
    ]);

    const policies = await api.getPolicies();
    const punct = policies.find((p) => p.type === 'punctuality_hours');
    expect(punct).toBeDefined();
    expect((punct!.value as any).graceMinutes).toBe(20);
    expect((punct!.value as any).clockOutGraceMinutes).toBe(45);
  });

  it('renders and saves both Clock-In and Clock-Out Grace Periods in PoliciesTab after step-up', async () => {
    const mockPolicies: Policy[] = [
      {
        id: 'pol-gate',
        type: 'punctuality_hours',
        title: 'Gate Hours',
        description: 'Gate hours',
        scope: 'institution',
        value: {
          expectedStart: '09:00',
          expectedEnd: '17:00',
          graceMinutes: 15,
          clockOutGraceMinutes: 25,
        },
        effectiveFrom: '2026-09-01T00:00:00Z',
        createdBy: 'usr-sa-1',
        isActive: true,
      },
    ];

    const saveSpy = vi.spyOn(api, 'saveInstitutionalPolicies').mockResolvedValue([]);
    vi.spyOn(api, 'stepUp').mockResolvedValue({
      stepUpToken: 'mock-stepup-jwt',
      expiresAt: Math.floor(Date.now() / 1000) + 900,
    } as any);
    const onRefresh = vi.fn().mockResolvedValue(undefined);

    render(<PoliciesTab policies={mockPolicies} onRefresh={onRefresh} />);

    const inInput = screen.getByLabelText(/clock-in grace/i) as HTMLInputElement;
    const outInput = screen.getByLabelText(/clock-out grace/i) as HTMLInputElement;
    expect(inInput.value).toBe('15');
    expect(outInput.value).toBe('25');

    fireEvent.change(inInput, { target: { value: '20' } });
    fireEvent.change(outInput, { target: { value: '35' } });

    fireEvent.click(screen.getByRole('button', { name: /save institutional policies/i }));

    const pwInput = await screen.findByPlaceholderText('••••••••••••');
    fireEvent.change(pwInput, { target: { value: 'AdminPass123!' } });
    fireEvent.click(screen.getByRole('button', { name: /confirm & proceed/i }));

    await waitFor(() => {
      expect(saveSpy).toHaveBeenCalled();
    });

    const payload = saveSpy.mock.calls[0][0];
    const gateEntry = payload.find((p: any) => p.type === 'staff_gate_hours');
    expect(gateEntry?.value).toEqual({
      expectedStart: '09:00',
      expectedEnd: '17:00',
      graceMinutes: 20,
      clockOutGraceMinutes: 35,
    });
  });

  it('rejects out-of-range clockOutGraceMinutes (> 180) without calling saveInstitutionalPolicies', async () => {
    const mockPolicies: Policy[] = [
      {
        id: 'pol-gate',
        type: 'punctuality_hours',
        title: 'Gate Hours',
        description: 'Gate hours',
        scope: 'institution',
        value: {
          expectedStart: '09:00',
          expectedEnd: '17:00',
          graceMinutes: 15,
          clockOutGraceMinutes: 25,
        },
        effectiveFrom: '2026-09-01T00:00:00Z',
        createdBy: 'usr-sa-1',
        isActive: true,
      },
    ];

    const saveSpy = vi.spyOn(api, 'saveInstitutionalPolicies').mockResolvedValue([]);
    const stepUpSpy = vi.spyOn(api, 'stepUp').mockResolvedValue({
      stepUpToken: 'mock-stepup-jwt',
      expiresAt: Math.floor(Date.now() / 1000) + 900,
    } as any);

    const { container } = render(<PoliciesTab policies={mockPolicies} onRefresh={vi.fn()} />);

    const outInput = screen.getByLabelText(/clock-out grace/i) as HTMLInputElement;
    fireEvent.change(outInput, { target: { value: '240' } });

    const form = container.querySelector('form')!;
    fireEvent.submit(form);

    await waitFor(() => {
      expect(saveSpy).not.toHaveBeenCalled();
      expect(stepUpSpy).not.toHaveBeenCalled();
    });
  });

  it('displays and filters distinct Late on Arrival and Late on Leave labels in Gate Ledger and CSV export', async () => {
    vi.spyOn(api, 'getDepartments').mockResolvedValue([
      { id: 'dept-cs', code: 'CSC', name: 'Computer Science', finalLevel: 400, levels: [100, 200, 300, 400] },
    ] as any);

    vi.spyOn(api, 'getDailyClockRecords').mockResolvedValue([
      {
        staffId: 'STF-ON',
        staffName: 'Ada OnTime',
        staffDepartment: 'Computer Science',
        date: '2026-10-04',
        clockIn: {
          id: 'ce-1',
          staffId: 'STF-ON',
          staffName: 'Ada OnTime',
          staffDepartment: 'Computer Science',
          type: 'clock_in',
          timestamp: '2026-10-04T08:45:00Z',
          punctuality: 'on-time',
          deviceId: 'dev-1',
          clockIntegrity: 'verified',
          syncStatus: 'synced',
        },
        clockOut: {
          id: 'ce-2',
          staffId: 'STF-ON',
          staffName: 'Ada OnTime',
          staffDepartment: 'Computer Science',
          type: 'clock_out',
          timestamp: '2026-10-04T17:10:00Z',
          punctuality: 'on-time',
          deviceId: 'dev-1',
          clockIntegrity: 'verified',
          syncStatus: 'synced',
        },
      },
      {
        staffId: 'STF-ARR',
        staffName: 'Bola LateArrival',
        staffDepartment: 'Computer Science',
        date: '2026-10-04',
        clockIn: {
          id: 'ce-3',
          staffId: 'STF-ARR',
          staffName: 'Bola LateArrival',
          staffDepartment: 'Computer Science',
          type: 'clock_in',
          timestamp: '2026-10-04T10:25:00Z',
          punctuality: 'late-arrival',
          deviceId: 'dev-1',
          clockIntegrity: 'verified',
          syncStatus: 'synced',
        },
        clockOut: {
          id: 'ce-4',
          staffId: 'STF-ARR',
          staffName: 'Bola LateArrival',
          staffDepartment: 'Computer Science',
          type: 'clock_out',
          timestamp: '2026-10-04T17:05:00Z',
          punctuality: 'on-time',
          deviceId: 'dev-1',
          clockIntegrity: 'verified',
          syncStatus: 'synced',
        },
      },
      {
        staffId: 'STF-LEV',
        staffName: 'Chidi LateLeave',
        staffDepartment: 'Computer Science',
        date: '2026-10-04',
        clockIn: {
          id: 'ce-5',
          staffId: 'STF-LEV',
          staffName: 'Chidi LateLeave',
          staffDepartment: 'Computer Science',
          type: 'clock_in',
          timestamp: '2026-10-04T08:50:00Z',
          punctuality: 'on-time',
          deviceId: 'dev-1',
          clockIntegrity: 'verified',
          syncStatus: 'synced',
        },
        clockOut: {
          id: 'ce-6',
          staffId: 'STF-LEV',
          staffName: 'Chidi LateLeave',
          staffDepartment: 'Computer Science',
          type: 'clock_out',
          timestamp: '2026-10-04T18:45:00Z',
          punctuality: 'late-leave',
          deviceId: 'dev-1',
          clockIntegrity: 'verified',
          syncStatus: 'synced',
        },
      },
    ] as any);

    render(
      <MemoryRouter>
        <GateRecordsPage />
      </MemoryRouter>
    );

    expect(await screen.findByText('Ada OnTime')).toBeTruthy();
    expect(screen.getByText('Bola LateArrival')).toBeTruthy();
    expect(screen.getByText('Chidi LateLeave')).toBeTruthy();

    expect(screen.getByText('On Time')).toBeTruthy();
    expect(screen.getByText('Late on Arrival')).toBeTruthy();
    expect(screen.getByText('Late on Leave')).toBeTruthy();

    // Filter to Late on Leave only
    const punctualityTrigger = screen.getByRole('combobox', { name: /filter by punctuality/i });
    fireEvent.keyDown(punctualityTrigger, { key: 'ArrowDown' });
    const lateLeaveOpt = await screen.findByRole('option', { name: /late on leave/i });
    fireEvent.click(lateLeaveOpt);

    await waitFor(() => {
      expect(screen.queryByText('Ada OnTime')).toBeNull();
      expect(screen.queryByText('Bola LateArrival')).toBeNull();
      expect(screen.getByText('Chidi LateLeave')).toBeTruthy();
    });

    // Reset filter to All Statuses & verify CSV export includes distinct labels
    fireEvent.keyDown(punctualityTrigger, { key: 'ArrowDown' });
    const allOpt = await screen.findByRole('option', { name: /all statuses/i });
    fireEvent.click(allOpt);
    await screen.findByText('Ada OnTime');

    fireEvent.click(screen.getByRole('button', { name: /export gate attendance/i }));
    const downloadBtn = await screen.findByRole('button', { name: /download csv/i });
    fireEvent.click(downloadBtn);

    await waitFor(() => {
      expect(mockDownloadCSV).toHaveBeenCalled();
    });
    const csvContent: string = mockDownloadCSV.mock.calls[0][0];
    expect(csvContent).toContain('Late on Arrival');
    expect(csvContent).toContain('Late on Leave');
    expect(csvContent).toContain('On Time');
  });

  it('GateWorkflow computes provisional clock-out on_time vs late_leave against synced clockOutGraceMinutes', async () => {
    const fs = require('fs');
    const path = require('path');
    const os = require('os');
    const { EncryptedDatabase } = require('../../electron/storage/encrypted-database');
    const { DbKeyManager } = require('../../electron/storage/db-key-manager');
    const { DeviceKeyManager } = require('../../electron/device/device-key-manager');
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

    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcams-cog-wf-'));
    const dbKeyMgr = new DbKeyManager(path.join(tempDir, 'db.key'), mockSafeStorage);
    const encDb = new EncryptedDatabase(path.join(tempDir, 'test.db'), dbKeyMgr);
    encDb.open();

    try {
      const devKeyMgr = new DeviceKeyManager(path.join(tempDir, 'dev.key'), mockSafeStorage);
      devKeyMgr.generateAndWrapKeyPair();
      encDb.getRawDb().prepare(`
        INSERT INTO device_identity (device_id, institution_id, public_key, enrolled_at, status, device_role)
        VALUES ('gate-term-cog', 'INST-01', ?, ?, 'ACTIVE', 'GATE_TERMINAL')
      `).run(devKeyMgr.getPublicKey(), new Date().toISOString());

      encDb.getRawDb().prepare(`
        INSERT INTO scoped_reference_data (collection_name, item_id, data, version, updated_at)
        VALUES ('staff', 'staff-cog-1', ?, 1, ?)
      `).run(
        JSON.stringify({ id: 'staff-cog-1', staffId: 'STF-COG-1', fullName: 'Staff One', departmentName: 'CS' }),
        new Date().toISOString(),
      );
      encDb.getRawDb().prepare(`
        INSERT INTO scoped_reference_data (collection_name, item_id, data, version, updated_at)
        VALUES ('staff', 'staff-cog-2', ?, 1, ?)
      `).run(
        JSON.stringify({ id: 'staff-cog-2', staffId: 'STF-COG-2', fullName: 'Staff Two', departmentName: 'CS' }),
        new Date().toISOString(),
      );

      let probeTarget = 'staff-cog-1';
      let currentWallClock = '2026-10-25T07:55:00.000Z';
      const clockPort = new ElectronClockPort();
      clockPort.nowWallClock = () => currentWallClock;
      const cryptoPort = new ElectronCryptoPort();
      const keyStorePort = new ElectronKeyStorePort({
        deviceKeyManager: devKeyMgr,
        getRawDb: () => encDb.getRawDb(),
        defaultServerPinnedPublicKey: 'mock-key',
      });

      const wf = new GateWorkflow({
        encDb,
        clockPort,
        cryptoPort,
        keyStorePort,
        templateCacheManager: {
          identify: async () => ({ matched: true, personId: probeTarget, score: 0.99 }),
          getQualityMinimum: () => 50,
        } as any,
        deviceManager: {
          getMode: () => 'GATE_TERMINAL',
          getState: () => ({ deviceRole: 'GATE_TERMINAL', status: 'ACTIVE' }),
        } as any,
        policy: {
          hours: { start: '09:00', end: '17:00' },
          clockInGraceMinutes: 15,
          clockOutGraceMinutes: 30,
          timezone: 'Africa/Lagos',
        },
        isOnline: () => false,
      });

      // Staff 1: Clock in on-time, clock out at 17:30 Lagos (16:30 UTC -> exact 30m boundary -> on_time)
      probeTarget = 'staff-cog-1';
      currentWallClock = '2026-10-25T07:55:00.000Z';
      const in1 = await wf.processGateScan({ probeMinutiae: 'm1', qualityScore: 95 });
      expect(in1.clockType).toBe('IN');
      expect(in1.provisionalPunctuality).toBe('on_time');

      currentWallClock = '2026-10-25T16:30:00.000Z'; // 17:30 Lagos
      const out1 = await wf.processGateScan({ probeMinutiae: 'm1', qualityScore: 95 });
      expect(out1.clockType).toBe('OUT');
      expect(out1.provisionalPunctuality).toBe('on_time');
      expect(out1.message).toContain('Clock Out Recorded • Provisional Departure');

      // Staff 2: Clock in on-time, clock out at 17:31 Lagos (16:31 UTC -> 1m past 30m grace -> late_leave)
      probeTarget = 'staff-cog-2';
      currentWallClock = '2026-10-25T08:05:00.000Z';
      const in2 = await wf.processGateScan({ probeMinutiae: 'm2', qualityScore: 95 });
      expect(in2.clockType).toBe('IN');

      currentWallClock = '2026-10-25T16:31:00.000Z'; // 17:31 Lagos
      const out2 = await wf.processGateScan({ probeMinutiae: 'm2', qualityScore: 95 });
      expect(out2.clockType).toBe('OUT');
      expect(out2.provisionalPunctuality).toBe('late_leave');
      expect(out2.message).toContain('Late on Leave');
    } finally {
      try { encDb.close(); } catch {}
      try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
    }
  });
});
