// @vitest-environment node
/**
 * BCAMS Desktop — Offline Gate Day Simulation & Local Workflows Integration Test Suite (C2.7 / Part B)
 *
 * Verifies Acceptance Criteria:
 * 1. Offline Gate Day: 0 lost and 0 duplicated events across complete staff roster.
 * 2. Third Same-Day Scan Rule (Locked Decision L11): Totally ignored, 0 events, 0 database rows, 0 flags.
 * 3. Provisional Punctuality (Locked Decision L5): 9:00 AM standard, 60m grace (10:00 AM cutoff).
 * 4. Workstation Online-Only Class Capture (Locked Decision L17): Refused offline.
 * 5. Geofence Enforcement (Locked Decision L10 & Open Decision O1): Unknown blocks, outside rejected.
 * 6. Lease Expiry Handling (Open Decision O2): Gate continues with flag; Workstation blocks.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { EncryptedDatabase } from '../../electron/storage/encrypted-database';
import { DbKeyManager } from '../../electron/storage/db-key-manager';
import { DeviceKeyManager } from '../../electron/device/device-key-manager';
import { TemplateCacheManager } from '../../electron/scanner/template-cache-manager';
import { ElectronClockPort } from '../../electron/core-adapters/electron-clock-port';
import { ElectronCryptoPort } from '../../electron/core-adapters/electron-crypto-port';
import { ElectronKeyStorePort } from '../../electron/core-adapters/electron-keystore-port';
import { ElectronNetworkPort } from '../../electron/core-adapters/electron-network-port';
import { GateWorkflow } from '../../electron/workflows/gate-workflow';
import { ClassCaptureWorkflow } from '../../electron/workflows/class-capture-workflow';

describe('Part B: Local-First Workflows & Offline Gate Day Simulation', () => {
  let tempDir: string;
  let dbPath: string;
  let keyPath: string;
  let deviceKeyPath: string;
  let encDb: EncryptedDatabase;
  let dbKeyManager: DbKeyManager;
  let deviceKeyManager: DeviceKeyManager;
  let clockPort: ElectronClockPort;
  let cryptoPort: ElectronCryptoPort;
  let keyStorePort: ElectronKeyStorePort;
  let templateCacheManager: TemplateCacheManager;

  const mockSafeStorage = {
    isAvailable: () => true,
    isEncryptionAvailable: () => true,
    encrypt: (bufOrHex: any) => `enc-${typeof bufOrHex === 'string' ? bufOrHex : Buffer.from(bufOrHex).toString('hex')}`,
    decrypt: (encHex: string) => encHex.replace(/^enc-/, ''),
    encryptString: (str: string) => Buffer.from(`enc-${str}`, 'utf8'),
    decryptString: (buf: Buffer) => buf.toString('utf8').replace(/^enc-/, ''),
  };

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcams-gate-simulation-'));
    dbPath = path.join(tempDir, 'test.db');
    keyPath = path.join(tempDir, 'db.key');
    deviceKeyPath = path.join(tempDir, 'device.key.enc');

    dbKeyManager = new DbKeyManager(keyPath, mockSafeStorage as any);
    encDb = new EncryptedDatabase(dbPath, dbKeyManager);
    encDb.open();

    deviceKeyManager = new DeviceKeyManager(deviceKeyPath, mockSafeStorage as any);
    deviceKeyManager.generateAndWrapKeyPair();

    // Seed active gate terminal device identity
    encDb.getRawDb().prepare(`
      INSERT INTO device_identity (device_id, institution_id, public_key, enrolled_at, status, device_role)
      VALUES ('gate-term-01', 'INST-01', ?, ?, 'ACTIVE', 'GATE_TERMINAL')
    `).run(deviceKeyManager.getPublicKey(), new Date().toISOString());

    clockPort = new ElectronClockPort();
    cryptoPort = new ElectronCryptoPort();
    keyStorePort = new ElectronKeyStorePort({
      deviceKeyManager,
      getRawDb: () => encDb.getRawDb(),
      defaultServerPinnedPublicKey: 'mock-pinned-server-key',
    });

    const mockScannerPort = {
      identify: vi.fn().mockImplementation((probe: string) => {
        if (probe.startsWith('probe-staff-')) {
          const id = probe.replace('probe-', '');
          return { matched: true, personId: id, score: 95 };
        }
        if (probe.startsWith('probe-stu-')) {
          const id = probe.replace('probe-', '');
          return { matched: true, personId: id, score: 92 };
        }
        return { matched: false, personId: null, score: 0 };
      }),
      clear: vi.fn(),
    };

    templateCacheManager = new TemplateCacheManager({
      getRawDb: () => encDb.getRawDb(),
      scannerPort: mockScannerPort as any,
      safeStorage: mockSafeStorage,
    });
  });

  afterEach(() => {
    try {
      encDb.close();
    } catch {
      // Ignore close error
    }
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup error
    }
  });

  describe('1. Full Offline Gate Day Simulation (Acceptance Criteria)', () => {
    it('simulates full offline gate day with 10 staff: 0 lost, 0 duplicated, 3rd scan totally ignored (L11)', async () => {
      const rawDb = encDb.getRawDb();
      const mockDeviceManager = {
        getMode: () => 'GATE_TERMINAL',
        getState: () => ({ deviceRole: 'GATE_TERMINAL', status: 'ACTIVE' }),
      };

      // Seed 10 staff members in scoped_reference_data
      for (let i = 1; i <= 10; i++) {
        const staffId = `staff-${String(i).padStart(2, '0')}`;
        const profile = JSON.stringify({
          id: staffId,
          staffId: `STF/2026/${1000 + i}`,
          fullName: `Staff Member ${i}`,
          departmentName: 'Computer Science',
        });
        rawDb.prepare(`
          INSERT INTO scoped_reference_data (collection_name, item_id, data, version, updated_at)
          VALUES ('staff', ?, ?, 1, ?)
        `).run(staffId, profile, new Date().toISOString());
      }

      // Offline Gate Terminal workflow (offline = true)
      const gateWorkflow = new GateWorkflow({
        encDb,
        clockPort,
        cryptoPort,
        keyStorePort,
        templateCacheManager,
        deviceManager: mockDeviceManager as any,
        isOnline: () => false,
      });

      // Staff 1 to 5: On-Time Morning Arrival (09:15 AM in Africa/Lagos -> 08:15 UTC)
      clockPort.nowWallClock = () => '2026-10-31T08:15:00.000Z';
      for (let i = 1; i <= 5; i++) {
        const staffId = `staff-${String(i).padStart(2, '0')}`;
        const res = await gateWorkflow.processGateScan({
          probeMinutiae: `probe-${staffId}`,
          qualityScore: 90,
        });

        expect(res.success).toBe(true);
        expect(res.ignored).toBe(false);
        expect(res.clockType).toBe('IN');
        expect(res.provisionalPunctuality).toBe('on_time');
        expect(res.message).toContain('Provisional (On-Time Arrival)');
      }

      // Staff 6 to 8: Late Morning Arrival (10:15 AM in Africa/Lagos -> 09:15 UTC, after 10:00 grace cutoff)
      clockPort.nowWallClock = () => '2026-10-31T09:15:00.000Z';
      for (let i = 6; i <= 8; i++) {
        const staffId = `staff-${String(i).padStart(2, '0')}`;
        const res = await gateWorkflow.processGateScan({
          probeMinutiae: `probe-${staffId}`,
          qualityScore: 92,
        });

        expect(res.success).toBe(true);
        expect(res.ignored).toBe(false);
        expect(res.clockType).toBe('IN');
        expect(res.provisionalPunctuality).toBe('late');
        expect(res.message).toContain('Provisional (Late Arrival)');
      }

      // Staff 9 and 10: Clock-In at 09:00 AM Lagos (08:00 UTC), then Clock-Out at 05:00 PM Lagos (16:00 UTC)
      clockPort.nowWallClock = () => '2026-10-31T08:00:00.000Z';
      for (let i = 9; i <= 10; i++) {
        const staffId = `staff-${String(i).padStart(2, '0')}`;
        const inRes = await gateWorkflow.processGateScan({
          probeMinutiae: `probe-${staffId}`,
          qualityScore: 95,
        });
        expect(inRes.success).toBe(true);
        expect(inRes.clockType).toBe('IN');
      }

      // Departure: Clock-out at 05:00 PM Lagos (16:00 UTC)
      clockPort.nowWallClock = () => '2026-10-31T16:00:00.000Z';
      for (let i = 9; i <= 10; i++) {
        const staffId = `staff-${String(i).padStart(2, '0')}`;
        const outRes = await gateWorkflow.processGateScan({
          probeMinutiae: `probe-${staffId}`,
          qualityScore: 95,
        });
        expect(outRes.success).toBe(true);
        expect(outRes.clockType).toBe('OUT');
        expect(outRes.message).toContain('Clock Out Recorded • Provisional Departure');
      }

      // Assert current state before 3rd scan:
      // Total events created so far: 5 (staff 1-5 in) + 3 (staff 6-8 in) + 2 (staff 9-10 in) + 2 (staff 9-10 out) = exactly 12 events!
      const countBeforeThirdScan = rawDb.prepare('SELECT COUNT(*) as cnt FROM outbox_events').get() as any;
      expect(countBeforeThirdScan.cnt).toBe(12);

      // Staff 9 attempts a THIRD scan on the same day (Shift Complete, 17:30 Lagos -> 16:30 UTC)
      clockPort.nowWallClock = () => '2026-10-31T16:30:00.000Z';
      const thirdScanRes = await gateWorkflow.processGateScan({
        probeMinutiae: 'probe-staff-09',
        qualityScore: 95,
      });

      // Locked Decision L11 Assertion:
      // "a third same-day scan is ignored totally: it is not recorded, not flagged and not stored."
      expect(thirdScanRes.success).toBe(true);
      expect(thirdScanRes.ignored).toBe(true);
      expect(thirdScanRes.status).toBe('IGNORED_THIRD_SCAN');
      expect(thirdScanRes.message).toContain('Third scan ignored');

      // Assert ZERO new rows created in outbox_events
      const countAfterThirdScan = rawDb.prepare('SELECT COUNT(*) as cnt FROM outbox_events').get() as any;
      expect(countAfterThirdScan.cnt).toBe(12); // Exactly 12, 0 added

      // Assert 0 duplicate events and unbroken hash chain
      const allEvents = rawDb.prepare('SELECT sequence_number, hash, previous_hash FROM outbox_events ORDER BY sequence_number ASC').all() as any[];
      expect(allEvents.length).toBe(12);

      // Verify gapless sequences: 1..12
      for (let s = 0; s < allEvents.length; s++) {
        expect(allEvents[s].sequence_number).toBe(s + 1);
        if (s > 0) {
          expect(allEvents[s].previous_hash).toBe(allEvents[s - 1].hash);
        }
      }
    });

    it('handles offline lease expiry per Decision O2: gate terminal continues with lease_expired flag', async () => {
      const rawDb = encDb.getRawDb();
      const mockDeviceManager = {
        getMode: () => 'GATE_TERMINAL',
        getState: () => ({ deviceRole: 'GATE_TERMINAL', status: 'ACTIVE' }),
      };

      // Seed an expired lease in offline_leases (expired 2 days ago)
      rawDb.prepare(`
        INSERT INTO offline_leases (id, user_id, role, granted_at, expires_at, signature, device_id)
        VALUES ('lease-01', 'system', 'GATE_TERMINAL', '2026-10-20T00:00:00.000Z', '2026-10-27T00:00:00.000Z', 'sig', 'gate-term-01')
      `).run();

      const gateWorkflow = new GateWorkflow({
        encDb,
        clockPort,
        cryptoPort,
        keyStorePort,
        templateCacheManager,
        deviceManager: mockDeviceManager as any,
        isOnline: () => false,
      });

      clockPort.nowWallClock = () => '2026-10-31T09:00:00.000Z';
      const res = await gateWorkflow.processGateScan({
        probeMinutiae: 'probe-staff-expired-test',
        qualityScore: 90,
      });

      // Gate terminal MUST continue functioning even when lease is expired (O2)
      expect(res.success).toBe(true);
      expect(res.leaseExpired).toBe(true);

      // Verify event stored in outbox has leaseExpired: true in payload
      const row = rawDb.prepare('SELECT payload FROM outbox_events ORDER BY sequence_number DESC LIMIT 1').get() as any;
      const payload = JSON.parse(row.payload);
      expect(payload.leaseExpired).toBe(true);
    });
  });

  describe('2. Workstation Class Capture Workflow (L10, L17, O1, O2)', () => {
    let classCaptureWorkflow: ClassCaptureWorkflow;
    let networkPort: ElectronNetworkPort;
    let isOnlineMock: boolean;

    beforeEach(() => {
      const rawDb = encDb.getRawDb();
      const mockDeviceManager = {
        getMode: () => 'WORKSTATION',
        getState: () => ({ deviceRole: 'WORKSTATION', status: 'ACTIVE' }),
      };

      isOnlineMock = true;

      networkPort = new ElectronNetworkPort({
        getApiBaseUrl: () => 'https://api.institution.edu',
        keyManager: deviceKeyManager,
        getDeviceId: () => 'ws-dev-01',
        fetchFn: vi.fn().mockImplementation(async (url: string) => {
          if (url.includes('/biometrics/identify')) {
            return {
              status: 200,
              headers: new Map(),
              text: async () => JSON.stringify({ matched: true, personId: 'stu-server-99', score: 94 }),
            };
          }
          return { status: 404, headers: new Map(), text: async () => '{}' };
        }) as any,
      });

      classCaptureWorkflow = new ClassCaptureWorkflow({
        encDb,
        clockPort,
        cryptoPort,
        keyStorePort,
        networkPort,
        templateCacheManager,
        deviceManager: mockDeviceManager as any,
        isOnline: () => isOnlineMock,
        // Injectable test-only seam (never wired in Electron GUI/packaged runtime)
        resolveStudentForTest: (req: any) => req.studentPersonId || null,
      });

      // Seed student in course offering
      rawDb.prepare(`
        INSERT INTO scoped_reference_data (collection_name, item_id, data, version, updated_at)
        VALUES ('students', 'stu-01', ?, 1, ?)
      `).run(
        JSON.stringify({
          id: 'stu-01',
          matricNumber: 'CSC/2026/001',
          fullName: 'Amina Ibrahim',
          enrolledCourseOfferingIds: ['course-csc301'],
        }),
        new Date().toISOString()
      );

      // Seed student not in course
      rawDb.prepare(`
        INSERT INTO scoped_reference_data (collection_name, item_id, data, version, updated_at)
        VALUES ('students', 'stu-other-dept', ?, 1, ?)
      `).run(
        JSON.stringify({
          id: 'stu-other-dept',
          matricNumber: 'BIO/2026/099',
          fullName: 'Chidi Okafor',
          enrolledCourseOfferingIds: ['course-bio101'],
        }),
        new Date().toISOString()
      );
    });

    it('refuses capture immediately when workstation is offline (Locked Decision L17)', async () => {
      isOnlineMock = false; // Simulate offline workstation

      const res = await classCaptureWorkflow.captureClassAttendance({
        sessionId: 'sess-01',
        courseOfferingId: 'course-csc301',
        studentPersonId: 'stu-01',
      });

      expect(res.success).toBe(false);
      expect(res.status).toBe('OFFLINE_REFUSED');
      expect(res.message).toContain('online-only on workstations per institutional policy');
    });

    it('blocks capture when location is unknown or unacquired (Decision O1)', async () => {
      const res = await classCaptureWorkflow.captureClassAttendance({
        sessionId: 'sess-01',
        courseOfferingId: 'course-csc301',
        studentPersonId: 'stu-01',
        coordinates: undefined, // Missing location
        venueCoordinates: {
          approvedLatitude: 6.5244,
          approvedLongitude: 3.3792,
          geofenceRadiusMeters: 100,
        },
      });

      expect(res.success).toBe(false);
      expect(res.status).toBe('GEOFENCE_UNKNOWN');
      expect(res.message).toContain('unable to acquire accurate GPS/network coordinates');
    });

    it('rejects capture outright with feedback when known outside geofence (Locked Decision L10)', async () => {
      const res = await classCaptureWorkflow.captureClassAttendance({
        sessionId: 'sess-01',
        courseOfferingId: 'course-csc301',
        studentPersonId: 'stu-01',
        // Outside venue (approx. 500 meters away)
        coordinates: {
          latitude: 6.5290,
          longitude: 3.3792,
          accuracy: 5,
          source: 'gps',
        },
        venueCoordinates: {
          approvedLatitude: 6.5244,
          approvedLongitude: 3.3792,
          geofenceRadiusMeters: 100,
        },
      });

      expect(res.success).toBe(false);
      expect(res.status).toBe('GEOFENCE_REJECTED');
      expect(res.message).toContain('Geofence violation');
      expect(res.distanceMeters).toBeGreaterThan(100);
    });

    it('rejects low quality capture (below score 50 per Rule R-016)', async () => {
      const res = await classCaptureWorkflow.captureClassAttendance({
        sessionId: 'sess-01',
        courseOfferingId: 'course-csc301',
        studentPersonId: 'stu-01',
        qualityScore: 35, // Below 50 threshold
        coordinates: { latitude: 6.5244, longitude: 3.3792 },
        venueCoordinates: { approvedLatitude: 6.5244, approvedLongitude: 3.3792, geofenceRadiusMeters: 100 },
      });

      expect(res.success).toBe(false);
      expect(res.status).toBe('LOW_QUALITY');
      expect(res.message).toContain('score 35 is below threshold 50');
    });

    it('rejects student not registered for this course offering', async () => {
      const res = await classCaptureWorkflow.captureClassAttendance({
        sessionId: 'sess-01',
        courseOfferingId: 'course-csc301',
        studentPersonId: 'stu-other-dept', // In BIO101, not CSC301
        coordinates: { latitude: 6.5244, longitude: 3.3792 },
        venueCoordinates: { approvedLatitude: 6.5244, approvedLongitude: 3.3792, geofenceRadiusMeters: 100 },
      });

      expect(res.success).toBe(false);
      expect(res.status).toBe('NOT_IN_COURSE');
      expect(res.message).toContain('not registered for this course offering');
    });

    it('successfully captures valid attendance, chains signed event, and rejects duplicate scan', async () => {
      // 1. Initial valid capture
      const res1 = await classCaptureWorkflow.captureClassAttendance({
        sessionId: 'sess-01',
        courseOfferingId: 'course-csc301',
        studentPersonId: 'stu-01',
        qualityScore: 95,
        coordinates: { latitude: 6.5244, longitude: 3.3792, accuracy: 5, source: 'gps' },
        venueCoordinates: { approvedLatitude: 6.5244, approvedLongitude: 3.3792, geofenceRadiusMeters: 100 },
        anchorId: 'anchor-calib-101',
        policyVersion: 2,
      });

      expect(res1.success).toBe(true);
      expect(res1.status).toBe('CAPTURED');
      expect(res1.studentId).toBe('stu-01');
      expect(res1.studentName).toBe('Amina Ibrahim');
      expect(res1.matricNumber).toBe('CSC/2026/001');

      // Verify row stored in outbox_events with signed chain
      const rawDb = encDb.getRawDb();
      const row = rawDb.prepare('SELECT * FROM outbox_events WHERE id = ?').get(res1.eventId) as any;
      expect(row).toBeDefined();
      expect(row.event_type).toBe('ATTENDANCE_CAPTURE');
      expect(row.aggregate_id).toBe('sess-01');

      const payload = JSON.parse(row.payload);
      expect(payload.anchorId).toBe('anchor-calib-101');
      expect(payload.policyVersion).toBe(2);
      expect(payload.coordinates).toBeDefined();

      // 2. Duplicate capture attempt in same session
      const res2 = await classCaptureWorkflow.captureClassAttendance({
        sessionId: 'sess-01',
        courseOfferingId: 'course-csc301',
        studentPersonId: 'stu-01',
        qualityScore: 95,
        coordinates: { latitude: 6.5244, longitude: 3.3792 },
        venueCoordinates: { approvedLatitude: 6.5244, approvedLongitude: 3.3792, geofenceRadiusMeters: 100 },
      });

      expect(res2.success).toBe(false);
      expect(res2.status).toBe('DUPLICATE_CAPTURE');
      expect(res2.message).toContain('Duplicate scan: Student attendance already recorded');
    });

    it('falls back to server-side identification when student is outside local scope and device is online (L2)', async () => {
      // Seed student record for stu-server-99
      const rawDb = encDb.getRawDb();
      rawDb.prepare(`
        INSERT INTO scoped_reference_data (collection_name, item_id, data, version, updated_at)
        VALUES ('students', 'stu-server-99', ?, 1, ?)
      `).run(
        JSON.stringify({
          id: 'stu-server-99',
          matricNumber: 'CSC/2026/099',
          fullName: 'Server Matched Student',
          enrolledCourseOfferingIds: ['course-csc301'],
        }),
        new Date().toISOString()
      );

      // Probe minutiae not in local memory -> triggers server fallback
      const res = await classCaptureWorkflow.captureClassAttendance({
        sessionId: 'sess-01',
        courseOfferingId: 'course-csc301',
        probeMinutiae: 'probe-unloaded-minutiae',
        qualityScore: 94,
        coordinates: { latitude: 6.5244, longitude: 3.3792 },
        venueCoordinates: { approvedLatitude: 6.5244, approvedLongitude: 3.3792, geofenceRadiusMeters: 100 },
      });

      expect(res.success).toBe(true);
      expect(res.status).toBe('CAPTURED');
      expect(res.studentId).toBe('stu-server-99');
      expect(res.studentName).toBe('Server Matched Student');
    });

    it('blocks captures when workstation lease is expired (Decision O2)', async () => {
      const rawDb = encDb.getRawDb();
      // Seed expired lease
      rawDb.prepare(`
        INSERT INTO offline_leases (id, user_id, role, granted_at, expires_at, signature, device_id)
        VALUES ('lease-ws', 'system', 'WORKSTATION', '2026-10-20T00:00:00.000Z', '2026-10-27T00:00:00.000Z', 'sig', 'ws-dev-01')
      `).run();

      const res = await classCaptureWorkflow.captureClassAttendance({
        sessionId: 'sess-01',
        courseOfferingId: 'course-csc301',
        studentPersonId: 'stu-01',
        coordinates: { latitude: 6.5244, longitude: 3.3792 },
        venueCoordinates: { approvedLatitude: 6.5244, approvedLongitude: 3.3792, geofenceRadiusMeters: 100 },
      });

      expect(res.success).toBe(false);
      expect(res.status).toBe('LEASE_EXPIRED');
      expect(res.message).toContain('Workstation cannot capture attendance until lease is renewed');
    });
  });

  describe('3. Institutional IANA Timezone Punctuality & Midnight Crossing (Item 4)', () => {
    it('evaluates punctuality and calendar workDate in Africa/Lagos (UTC+1) around 09:00 and midnight', async () => {
      const rawDb = encDb.getRawDb();
      const mockDeviceManager = {
        getMode: () => 'GATE_TERMINAL',
        getState: () => ({ deviceRole: 'GATE_TERMINAL', status: 'ACTIVE' }),
      };

      // Seed staff member in scoped_reference_data
      const staffId = 'staff-tz-01';
      rawDb.prepare(`
        INSERT INTO scoped_reference_data (collection_name, item_id, data, version, updated_at)
        VALUES ('staff', ?, ?, 1, ?)
      `).run(
        staffId,
        JSON.stringify({
          id: staffId,
          staffId: 'STF/2026/9999',
          fullName: 'Timezone Verification Staff',
          departmentName: 'Computer Science',
        }),
        new Date().toISOString()
      );

      const gateWorkflow = new GateWorkflow({
        encDb,
        clockPort,
        cryptoPort,
        keyStorePort,
        templateCacheManager,
        deviceManager: mockDeviceManager as any,
        isOnline: () => false,
        timezone: 'Africa/Lagos',
      });

      // 1. UTC 08:30:00 -> 09:30:00 in Africa/Lagos (Within 9:00 - 10:00 AM grace period: on_time)
      // Note: UTC string slicing would give 08:30 (before 9:00 AM)
      clockPort.nowWallClock = () => '2026-11-01T08:30:00.000Z';
      const scan1 = await gateWorkflow.processGateScan({
        probeMinutiae: `probe-${staffId}`,
        qualityScore: 92,
      });

      expect(scan1.success).toBe(true);
      expect(scan1.clockType).toBe('IN');
      expect(scan1.provisionalPunctuality).toBe('on_time');
      expect(scan1.message).toContain('On-Time Arrival');

      // 2. Clear scans for next test
      rawDb.prepare('DELETE FROM outbox_events').run();
      rawDb.prepare('DELETE FROM staff_daily_scans').run();

      // 3. UTC 09:05:00 -> 10:05:00 in Africa/Lagos (After 10:00 AM grace cutoff: late)
      // Note: UTC string slicing would give 09:05 (falsely on_time)
      clockPort.nowWallClock = () => '2026-11-01T09:05:00.000Z';
      const scan2 = await gateWorkflow.processGateScan({
        probeMinutiae: `probe-${staffId}`,
        qualityScore: 92,
      });

      expect(scan2.success).toBe(true);
      expect(scan2.clockType).toBe('IN');
      expect(scan2.provisionalPunctuality).toBe('late');
      expect(scan2.message).toContain('Late Arrival');

      // 4. Midnight crossing: UTC 23:30:00 on 2026-11-01 -> 00:30:00 on 2026-11-02 in Africa/Lagos
      // Note: UTC slicing would yield 2026-11-01, whereas institutional workDate is 2026-11-02
      const zoned = gateWorkflow.getZonedDateAndTime('2026-11-01T23:30:00.000Z', 'Africa/Lagos');
      expect(zoned.workDate).toBe('2026-11-02');
      expect(zoned.hours).toBe(0);
      expect(zoned.minutes).toBe(30);
    });
  });

  describe('4. Persistent Third-Scan Daily Ledger Surviving Sync, Restart, and Re-baseline (Item 5)', () => {
    it('persists staff daily scan count across outbox sync, acknowledgements, app restarts, and re-baselines', async () => {
      const rawDb = encDb.getRawDb();
      const mockDeviceManager = {
        getMode: () => 'GATE_TERMINAL',
        getState: () => ({ deviceRole: 'GATE_TERMINAL', status: 'ACTIVE' }),
      };

      const staffId = 'staff-persist-01';
      rawDb.prepare(`
        INSERT INTO scoped_reference_data (collection_name, item_id, data, version, updated_at)
        VALUES ('staff', ?, ?, 1, ?)
      `).run(
        staffId,
        JSON.stringify({
          id: staffId,
          staffId: 'STF/2026/8888',
          fullName: 'Persistence Staff',
          departmentName: 'Electrical Engineering',
        }),
        new Date().toISOString()
      );

      let gateWorkflow = new GateWorkflow({
        encDb,
        clockPort,
        cryptoPort,
        keyStorePort,
        templateCacheManager,
        deviceManager: mockDeviceManager as any,
        isOnline: () => false,
        timezone: 'Africa/Lagos',
      });

      // 1. First scan (Clock In) at 09:15 AM Lagos (08:15 UTC)
      clockPort.nowWallClock = () => '2026-11-01T08:15:00.000Z';
      const scan1 = await gateWorkflow.processGateScan({
        probeMinutiae: `probe-${staffId}`,
        qualityScore: 90,
      });
      expect(scan1.success).toBe(true);
      expect(scan1.clockType).toBe('IN');

      // 2. Simulate intermediate outbox sync: events pushed and acknowledged/purged from outbox_events!
      rawDb.prepare("UPDATE outbox_events SET state = 'acknowledged'").run();
      rawDb.prepare("DELETE FROM outbox_events WHERE state = 'acknowledged'").run();
      const outboxCount1 = rawDb.prepare('SELECT COUNT(*) as cnt FROM outbox_events').get() as any;
      expect(outboxCount1.cnt).toBe(0); // Outbox is now empty

      // 3. Second scan (Clock Out) at 17:00 Lagos (16:00 UTC)
      // Even though outbox was wiped by sync, staff_daily_scans retains clock-in!
      clockPort.nowWallClock = () => '2026-11-01T16:00:00.000Z';
      const scan2 = await gateWorkflow.processGateScan({
        probeMinutiae: `probe-${staffId}`,
        qualityScore: 92,
      });
      expect(scan2.success).toBe(true);
      expect(scan2.clockType).toBe('OUT');

      // 4. Simulate second outbox sync + re-baseline + app restart:
      // Purge outbox again, re-baseline scoped reference data
      rawDb.prepare('DELETE FROM outbox_events').run();
      rawDb.prepare("DELETE FROM scoped_reference_data WHERE collection_name = 'staff'").run();
      // Re-seed reference data as in a server re-baseline
      rawDb.prepare(`
        INSERT INTO scoped_reference_data (collection_name, item_id, data, version, updated_at)
        VALUES ('staff', ?, ?, 2, ?)
      `).run(
        staffId,
        JSON.stringify({
          id: staffId,
          staffId: 'STF/2026/8888',
          fullName: 'Persistence Staff (Re-baselined)',
          departmentName: 'Electrical Engineering',
        }),
        new Date().toISOString()
      );

      // Simulate App Restart: fresh GateWorkflow instance on top of persistent SQLite
      gateWorkflow = new GateWorkflow({
        encDb,
        clockPort,
        cryptoPort,
        keyStorePort,
        templateCacheManager,
        deviceManager: mockDeviceManager as any,
        isOnline: () => false,
        timezone: 'Africa/Lagos',
      });

      // 5. Staff attempts THIRD scan at 17:30 Lagos (16:30 UTC)
      clockPort.nowWallClock = () => '2026-11-01T16:30:00.000Z';
      const scan3 = await gateWorkflow.processGateScan({
        probeMinutiae: `probe-${staffId}`,
        qualityScore: 95,
      });

      // Locked Decision L11:
      // Third scan MUST be ignored totally, surviving outbox syncs, re-baselines, and restarts!
      expect(scan3.success).toBe(true);
      expect(scan3.ignored).toBe(true);
      expect(scan3.status).toBe('IGNORED_THIRD_SCAN');
      expect(scan3.message).toContain('Third scan ignored');

      // 0 events created in outbox
      const finalOutboxCount = rawDb.prepare('SELECT COUNT(*) as cnt FROM outbox_events').get() as any;
      expect(finalOutboxCount.cnt).toBe(0);
    });
  });
});
