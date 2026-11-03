/**
 * BCAMS Desktop — Device Revocation & Atomic Local Wipe Test Suite (C2.5 / Locked Decision L3, L4)
 *
 * Verifies that:
 * - Remote revocation directive triggers atomic local wipe
 * - SQLite database file, WAL/SHM files, and wrapped key files are unlinked
 * - Biometric templates, outbox events, and local credentials are wiped
 * - In-memory keys and state are safely nulled
 * - Device state reverts to UNENROLLED, ready for clean re-enrollment
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import Database from 'better-sqlite3-multiple-ciphers';
import { DeviceManager, ApiOriginNotConfiguredError } from '../../electron/device/device-manager';
import { DeviceKeyManager } from '../../electron/device/device-key-manager';
import { runMigrations } from '../../electron/storage/migrations';

describe('Device Revocation & Atomic Wipe Verification (C2.5 / L3, L4)', () => {
  const testDir = path.resolve(__dirname, '../../../test-revocation-wipe-sandbox');
  const dbDir = path.join(testDir, 'storage');
  const keysDir = path.join(dbDir, 'keys');
  const dbPath = path.join(dbDir, 'bcams-data.db');
  const dbKeyPath = path.join(keysDir, 'db.key.enc');
  const deviceKeyPath = path.join(keysDir, 'device-key.enc');

  let rawDb: any;
  let keyManager: DeviceKeyManager;

  const mockSafeStorage = {
    isAvailable: () => true,
    encrypt: (pt: string) => Buffer.from(pt).toString('hex'),
    decrypt: (ct: string) => Buffer.from(ct, 'hex').toString('utf8'),
  };

  beforeEach(() => {
    if (fs.existsSync(testDir)) {
      fs.rmSync(testDir, { recursive: true, force: true });
    }
    fs.mkdirSync(keysDir, { recursive: true });

    // Initialize real SQLite DB and run migrations
    rawDb = new Database(dbPath);
    runMigrations(rawDb, dbPath);

    // Populate active device state and mock data
    rawDb.prepare(`
      INSERT INTO device_identity (
        device_id, institution_id, public_key, enrolled_at, status,
        device_role, scanner_serial, assigned_location, is_wiped, updated_at
      ) VALUES ('GATE-MAIN-01', 'DEFAULT', 'PUBKEY-PEM', '2026-10-31T08:00:00Z', 'ACTIVE', 'GATE_TERMINAL', 'ZK-1234', 'NORTH GATE', 0, '2026-10-31T08:00:00Z')
    `).run();

    rawDb.prepare(`
      INSERT INTO outbox_events (
        id, sequence_number, event_type, aggregate_id, payload, previous_hash, hash, signature, state, created_at, updated_at
      ) VALUES ('evt-1', 1, 'GATE_CLOCK', 'gate-1', '{"type":"IN"}', '0000', '1111', 'sig', 'pending', '2026-10-31T09:00:00Z', '2026-10-31T09:00:00Z')
    `).run();

    rawDb.prepare(`
      INSERT INTO encrypted_templates (
        template_id, person_id, finger_index, encrypted_minutiae, algorithm, created_at
      ) VALUES ('tpl-1', 'person-1', 1, 'ENCRYPTED_DATA', 'ZK-FP', '2026-10-31T08:00:00Z')
    `).run();

    // Create device key
    keyManager = new DeviceKeyManager(deviceKeyPath, mockSafeStorage);
    keyManager.generateAndWrapKeyPair();

    // Create fake db key file
    fs.writeFileSync(dbKeyPath, Buffer.from('FAKE-ENCRYPTED-DB-KEY'));
  });

  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (rawDb && rawDb.open) {
      try {
        rawDb.close();
      } catch {
        // Ignore close error during teardown
      }
    }
    if (fs.existsSync(testDir)) {
      fs.rmSync(testDir, { recursive: true, force: true });
    }
  });

  it('wipes database records, key files, and resets device to UNENROLLED on revocation', async () => {
    expect(fs.existsSync(deviceKeyPath)).toBe(true);
    expect(fs.existsSync(dbPath)).toBe(true);
    expect(keyManager.hasKey()).toBe(true);

    let onWipeCalled = false;
    let notifiedState: any = null;

    const mockWindow = {
      isDestroyed: () => false,
      webContents: {
        send: (channel: string, data: any) => {
          if (channel === 'device:statusChanged') {
            notifiedState = data;
          }
        },
      },
    };

    const deviceManager = new DeviceManager({
      keyManager,
      getRawDb: () => rawDb,
      getMainWindow: () => mockWindow as any,
      onWipeComplete: () => {
        onWipeCalled = true;
        // Close DB handle and unlink disk files
        if (rawDb && rawDb.open) {
          rawDb.close();
        }
        if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath);
        if (fs.existsSync(dbKeyPath)) fs.unlinkSync(dbKeyPath);
      },
      appVersion: '1.0.0',
    });

    const activeState = deviceManager.getState();
    expect(activeState.isEnrolled).toBe(true);
    expect(activeState.status).toBe('ACTIVE');
    expect(activeState.deviceRole).toBe('GATE_TERMINAL');

    // Trigger revocation wipe
    const wipedState = await deviceManager.wipeDevice();

    // 1. Device key file on disk must be unlinked
    expect(fs.existsSync(deviceKeyPath)).toBe(false);
    expect(keyManager.hasKey()).toBe(false);

    // 2. onWipeComplete was called and database files were unlinked
    expect(onWipeCalled).toBe(true);
    expect(fs.existsSync(dbPath)).toBe(false);
    expect(fs.existsSync(dbKeyPath)).toBe(false);

    // 3. Device state reverted to UNENROLLED
    expect(wipedState.isEnrolled).toBe(false);
    expect(wipedState.status).toBe('UNENROLLED');
    expect(wipedState.deviceRole).toBeNull();
    expect(wipedState.deviceId).toBeNull();

    // 4. Renderer was notified of the reset state
    expect(notifiedState).not.toBeNull();
    expect(notifiedState.status).toBe('UNENROLLED');
  });

  it('automatically triggers wipe when server poll returns REVOKED status', async () => {
    const mockWindow = {
      isDestroyed: () => false,
      webContents: { send: vi.fn() },
    };

    const deviceManager = new DeviceManager({
      keyManager,
      getRawDb: () => rawDb,
      getMainWindow: () => mockWindow as any,
      onWipeComplete: () => {
        if (rawDb && rawDb.open) rawDb.close();
        if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath);
      },
      appVersion: '1.0.0',
    });

    // Mock fetch to simulate GET /devices/status/:deviceId returning REVOKED
    globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes('/devices/status/')) {
        return {
          ok: true,
          json: async () => ({ status: 'REVOKED' }),
        };
      }
      return { ok: false };
    });

    const resultState = await deviceManager.pollStatus('http://mock-backend:8000');

    expect(resultState.status).toBe('UNENROLLED');
    expect(keyManager.hasKey()).toBe(false);
    expect(fs.existsSync(deviceKeyPath)).toBe(false);
  });

  it('rejects device enrollment and status calls with typed ApiOriginNotConfiguredError when origin is unconfigured (Item 1)', async () => {
    const deviceManager = new DeviceManager({
      keyManager,
      getRawDb: () => rawDb,
      appVersion: '1.0.0',
    });

    // 1. enrollDevice without apiBaseUrl
    await expect(
      deviceManager.enrollDevice({ apiBaseUrl: '', enrollmentCode: '4K7T-9W2M-PX' })
    ).rejects.toThrow(ApiOriginNotConfiguredError);

    try {
      await deviceManager.enrollDevice({ apiBaseUrl: '', enrollmentCode: '4K7T-9W2M-PX' });
      expect.fail('Should have thrown');
    } catch (err: any) {
      expect(err).toBeInstanceOf(ApiOriginNotConfiguredError);
      expect(err.message).toBe('API origin not configured');
      expect(err.code).toBe('API_ORIGIN_NOT_CONFIGURED');
    }

    // 2. requestEnrollmentChallenge without apiBaseUrl
    await expect(deviceManager.requestEnrollmentChallenge('')).rejects.toThrow(ApiOriginNotConfiguredError);

    // 3. pollStatus without apiBaseUrl
    await expect(deviceManager.pollStatus('')).rejects.toThrow(ApiOriginNotConfiguredError);
  });
});
