// @vitest-environment jsdom
import React from 'react';
import { createRequire } from 'module';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, waitFor, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DeviceEnrollmentPage, NO_SCANNER_SENTINEL } from '@/pages/device/enrollment';
import { useDeviceStore } from '@/stores/device-store';

const require = createRequire(import.meta.url);
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  DeviceManager,
  NO_SCANNER_SENTINEL: DM_NO_SCANNER,
  normalizeRealScannerSerial,
} = require('../../electron/device/device-manager');
const { DeviceKeyManager } = require('../../electron/device/device-key-manager');
const { GateWorkflow } = require('../../electron/workflows/gate-workflow');
const { ClassCaptureWorkflow } = require('../../electron/workflows/class-capture-workflow');

const mockSafeStorage = {
  isAvailable: () => true,
  isEncryptionAvailable: () => true,
  encryptString: (s: string) => Buffer.from(`enc:${s}`, 'utf8'),
  decryptString: (b: Buffer) => b.toString('utf8').replace(/^enc:/, ''),
};

function createDeviceRawDb() {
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
              device_name: args[8] ?? null,
            });
          } else if (/UPDATE device_identity SET[\s\S]*status = 'ACTIVE'/i.test(sql) && rows[0]) {
            rows[0].status = 'ACTIVE';
            rows[0].device_role = args[0];
            rows[0].assigned_location = args[1];
            rows[0].device_name = args[2] || rows[0].device_name;
            rows[0].token = args[3];
            rows[0].token_expires_at = args[4];
            rows[0].updated_at = args[5];
          } else if (/UPDATE device_identity SET scanner_serial/i.test(sql) && rows[0]) {
            rows[0].scanner_serial = args[0];
            rows[0].updated_at = args[1];
          }
          return { changes: 1 };
        },
      };
    },
  };
}

describe('Batch 14: Desktop Scanner Serial Is Peripheral Telemetry, Never a Gate', () => {
  let tmpDir: string;
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcams-b14-dt-'));
    useDeviceStore.setState({
      isEnrolled: false,
      hasFetchedStatus: true,
      status: 'UNENROLLED',
      deviceRole: null,
      deviceId: null,
      humanDeviceId: null,
      scannerSerial: null,
      assignedLocation: null,
      updateRequired: false,
      minVersion: null,
      appVersion: '1.0.0',
      registrationIssue: null,
      isLoading: false,
      error: null,
    });
  });

  afterEach(() => {
    cleanup();
    globalThis.fetch = origFetch;
    delete (window as any).bcamsDesktop;
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
    vi.restoreAllMocks();
  });

  it('enrolls and activates WORKSTATION and GATE_TERMINAL without a physical scanner while preserving NO_SCANNER detection copy', async () => {
    const enrollIpc = vi.fn().mockResolvedValue({
      isEnrolled: true,
      status: 'PENDING',
      deviceRole: null,
      deviceId: 'dev-gate-no-scanner',
      humanDeviceId: 'GATE-9901',
      scannerSerial: null,
    });
    const getScannerStatus = vi.fn().mockResolvedValue({ connected: false, serialNumber: undefined });

    (window as any).bcamsDesktop = {
      device: {
        getStatus: vi.fn().mockResolvedValue({ isEnrolled: false, status: 'UNENROLLED', scannerSerial: null }),
        enroll: enrollIpc,
        pollStatus: vi.fn(),
        resetRegistration: vi.fn(),
        onStatusChanged: vi.fn(),
      },
      scanner: {
        getStatus: getScannerStatus,
        onStatusChanged: vi.fn(),
      },
    };

    render(
      <MemoryRouter initialEntries={['/device/enrollment']}>
        <DeviceEnrollmentPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(getScannerStatus).toHaveBeenCalledTimes(1);
    });
    const codeInput = screen.getByPlaceholderText('XXXX-XXXX-XX');
    fireEvent.change(codeInput, { target: { value: '4K7T-9W2M-PX' } });
    fireEvent.click(screen.getByRole('button', { name: /Enroll Device/i }));

    await waitFor(() => {
      expect(enrollIpc).toHaveBeenCalledWith('4K7T-9W2M-PX', NO_SCANNER_SENTINEL);
    });

    // Verify DeviceManager allows enrolling and activating both GATE_TERMINAL and WORKSTATION without a scanner
    for (const role of ['GATE_TERMINAL', 'WORKSTATION'] as const) {
      const rawDb = createDeviceRawDb();
      const keyMgr = new DeviceKeyManager(path.join(tmpDir, `${role}.key`), mockSafeStorage);
      const devMgr = new DeviceManager({
        keyManager: keyMgr,
        getRawDb: () => rawDb,
        logger: { log: () => {}, warn: () => {}, error: () => {} },
      });

      globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.endsWith('/devices/enroll/challenge')) {
          return { ok: true, json: async () => ({ challenge: 'chg-b14', expiresAt: new Date(Date.now() + 60000).toISOString() }) };
        }
        if (url.endsWith('/devices/enroll')) {
          return {
            ok: true,
            json: async () => ({
              deviceId: `dev-${role}`,
              humanDeviceId: `${role}-01`,
              status: 'PENDING',
              deviceName: `${role} (Hall)`,
            }),
          };
        }
        if (url.includes('/devices/status/')) {
          return { ok: true, json: async () => ({ status: 'ACTIVE', deviceRole: role }) };
        }
        if (url.endsWith('/devices/token')) {
          return {
            ok: true,
            json: async () => ({
              deviceToken: `jwt-${role}`,
              deviceRole: role,
              assignedLocation: 'Hall',
              expiresAt: new Date(Date.now() + 3600_000).toISOString(),
            }),
          };
        }
        return { ok: false, status: 404, text: async () => 'Not found' };
      }) as any;

      const enrolled = await devMgr.enrollDevice({
        apiBaseUrl: 'http://127.0.0.1:3000',
        enrollmentCode: '4K7T-9W2M-PX',
      });
      expect(DM_NO_SCANNER).toBe('NO_SCANNER');
      expect(enrolled.scannerSerial).toBeNull();

      const active = await devMgr.pollStatus('http://127.0.0.1:3000');
      expect(active.status).toBe('ACTIVE');
      expect(active.deviceRole).toBe(role);
      expect(active.scannerSerial).toBeNull();
    }
  });

  it('includes live connected real scannerSerial in heartbeat & syncs local serial on swap without error, omitting cleanly when disconnected', async () => {
    const rawDb = createDeviceRawDb();
    rawDb.rows.push({
      device_id: 'dev-hb-1',
      institution_id: 'DEFAULT',
      public_key: 'pub',
      enrolled_at: new Date().toISOString(),
      status: 'ACTIVE',
      device_role: 'WORKSTATION',
      scanner_serial: 'SN-INITIAL-01',
      human_device_id: 'WS-HB01',
      is_wiped: 0,
      token: 'jwt-hb',
      exit_code_version: 0,
    });

    const sentPayloads: any[] = [];
    globalThis.fetch = vi.fn().mockImplementation(async (_url: string, init: any) => {
      sentPayloads.push(JSON.parse(init.body));
      return {
        ok: true,
        json: async () => ({ status: 'HEALTHY', updateRequired: false, serverTime: new Date().toISOString() }),
      };
    }) as any;

    const keyMgr = new DeviceKeyManager(path.join(tmpDir, 'hb.key'), mockSafeStorage);
    keyMgr.generateAndWrapKeyPair();
    const devMgr = new DeviceManager({
      keyManager: keyMgr,
      getRawDb: () => rawDb,
      logger: { log: () => {}, warn: () => {}, error: () => {} },
    });

    // Disconnected / no live scanner -> omit scannerSerial cleanly rather than re-sending stale stored serial
    await devMgr.sendHeartbeat('http://127.0.0.1:3000', {});
    expect(sentPayloads[0].scannerSerial).toBeUndefined();

    // Swapped real scanner connected -> includes new serial & updates local SQLite cleanly
    const res = await devMgr.sendHeartbeat('http://127.0.0.1:3000', { scannerSerial: 'SN-SWAPPED-99' });
    expect(res.status).toBe('HEALTHY');
    expect(sentPayloads[1].scannerSerial).toBe('SN-SWAPPED-99');
    expect(devMgr.getState().scannerSerial).toBe('SN-SWAPPED-99');
  });

  it('normalizes real scannerSerial in GateWorkflow and ClassCaptureWorkflow, including connected serials and omitting placeholders/NO_SCANNER', async () => {
    expect(normalizeRealScannerSerial('NO_SCANNER')).toBeNull();
    expect(normalizeRealScannerSerial('ZK-4500-DESKTOP-01')).toBeNull();
    expect(normalizeRealScannerSerial(' REAL-ZK-99 ')).toBe('REAL-ZK-99');

    const appendedGate: any[] = [];
    const mockRawDb = {
      prepare: (sql: string) => {
        if (/SELECT MAX\(sequence_number\)/i.test(sql)) return { get: () => ({ max_seq: 0 }) };
        if (/SELECT event_hash FROM outbox_events/i.test(sql)) return { get: () => null };
        if (/INSERT INTO outbox_events/i.test(sql)) {
          return {
            run: (...args: any[]) => {
              const jsonArg = args.find((a) => typeof a === 'string' && a.trim().startsWith('{'));
              if (jsonArg) appendedGate.push({ payload: JSON.parse(jsonArg) });
              return { changes: 1 };
            },
          };
        }
        return { get: () => null, all: () => [], run: () => ({ changes: 1 }) };
      },
    };
    const mockEncDb = {
      getRawDb: () => mockRawDb,
      transaction: (fn: any) => fn(),
    };

    const gateWf = new GateWorkflow({
      encDb: mockEncDb,
      clockPort: { nowWallClock: () => new Date().toISOString(), nowWallMs: () => Date.now(), nowMonotonicMs: () => 50, getBootId: () => 'boot-1' },
      cryptoPort: { sha256Hex: () => 'h'.repeat(64) },
      keyStorePort: { getDeviceId: async () => 'gate-dev-1', sign: () => 'sig-gate' },
      templateCacheManager: {
        getQualityMinimum: () => 50,
        identify: () => ({ matched: true, personId: 'stf-1', score: 92 }),
      },
      deviceManager: {
        getMode: () => 'GATE_TERMINAL',
        getState: () => ({ status: 'ACTIVE', deviceRole: 'GATE_TERMINAL', scannerSerial: 'SN-OLD', hasExitCode: true }),
      },
      logger: { log: () => {}, warn: () => {}, error: () => {} },
    });

    await gateWf.processGateScan({ probeMinutiae: 'p1', qualityScore: 90, scannerSerial: 'SN-SWAPPED-G2' });
    await gateWf.processGateScan({ probeMinutiae: 'p2', qualityScore: 90, scannerSerial: 'NO_SCANNER' });
    expect(appendedGate[0].payload.scannerSerial).toBe('SN-SWAPPED-G2');
    expect(appendedGate[1].payload.scannerSerial).toBeUndefined();

    const appendedClass: any[] = [];
    const mockClassDb = {
      prepare: (sql: string) => {
        if (/SELECT data FROM scoped_reference_data/i.test(sql)) {
          return {
            get: () => ({
              data: JSON.stringify({
                fullName: 'Ada Student',
                matricNumber: 'CSC/2026/001',
                enrolledCourseOfferingIds: ['off-1'],
              }),
            }),
          };
        }
        if (/SELECT MAX\(sequence_number\)/i.test(sql)) return { get: () => ({ max_seq: 0 }) };
        if (/SELECT event_hash FROM outbox_events/i.test(sql)) return { get: () => null };
        if (/INSERT INTO outbox_events/i.test(sql)) {
          return {
            run: (...args: any[]) => {
              const jsonArg = args.find((a) => typeof a === 'string' && a.trim().startsWith('{'));
              if (jsonArg) appendedClass.push({ payload: JSON.parse(jsonArg) });
              return { changes: 1 };
            },
          };
        }
        return { get: () => null, all: () => [], run: () => ({ changes: 1 }) };
      },
    };
    const classWf = new ClassCaptureWorkflow({
      encDb: { getRawDb: () => mockClassDb, transaction: (fn: any) => fn() },
      clockPort: { nowWallClock: () => new Date().toISOString(), nowWallMs: () => Date.now(), nowMonotonicMs: () => 50, getBootId: () => 'boot-1' },
      cryptoPort: { sha256Hex: () => 'h'.repeat(64) },
      keyStorePort: { getDeviceId: async () => 'ws-dev-1', sign: () => 'sig-ws' },
      templateCacheManager: {
        getQualityMinimum: () => 50,
        identify: vi
          .fn()
          .mockReturnValueOnce({ matched: true, personId: 'stu-1', score: 91 })
          .mockReturnValueOnce({ matched: true, personId: 'stu-2', score: 91 }),
      },
      deviceManager: {
        getMode: () => 'WORKSTATION',
        getState: () => ({ status: 'ACTIVE', deviceRole: 'WORKSTATION', scannerSerial: 'SN-OLD' }),
      },
      isOnline: () => true,
      logger: { log: () => {}, warn: () => {}, error: () => {} },
    });

    await classWf.captureClassAttendance({
      sessionId: 'sess-1',
      courseOfferingId: 'off-1',
      probeMinutiae: 'p3',
      qualityScore: 90,
      coordinates: { latitude: 6.5244, longitude: 3.3792, accuracy: 5, source: 'GPS' },
      venueCoordinates: { approvedLatitude: 6.5244, approvedLongitude: 3.3792, geofenceRadiusMeters: 200 },
      scannerSerial: 'ZK-4500-DESKTOP-01',
    });
    await classWf.captureClassAttendance({
      sessionId: 'sess-2',
      courseOfferingId: 'off-1',
      probeMinutiae: 'p4',
      qualityScore: 90,
      coordinates: { latitude: 6.5244, longitude: 3.3792, accuracy: 5, source: 'GPS' },
      venueCoordinates: { approvedLatitude: 6.5244, approvedLongitude: 3.3792, geofenceRadiusMeters: 200 },
      scannerSerial: 'SN-CLASS-SWAP-2',
    });
    expect(appendedClass[0].payload.scannerSerial).toBeUndefined();
    expect(appendedClass[1].payload.scannerSerial).toBe('SN-CLASS-SWAP-2');
  });
});
