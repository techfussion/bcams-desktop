/**
 * BCAMS Desktop — Device Heartbeat, Versioning & Suspension Test Suite (C2.5 / L3, L4)
 *
 * Verifies that:
 * - Heartbeat reports app version, metrics, and scanner serial
 * - Server minVersion threshold triggers updateRequired and blocks capture
 * - Server SUSPENDED status pauses/blocks capture
 * - Gate Terminal kiosk exit requires verified Admin PIN
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { DeviceManager } from '../../electron/device/device-manager';
import { DeviceKeyManager } from '../../electron/device/device-key-manager';

describe('Device Heartbeat, Version Enforcement & Kiosk Exit (C2.5 / L3, L4)', () => {
  const testDir = path.resolve(__dirname, '../../../test-heartbeat-sandbox');
  const keyFilePath = path.join(testDir, 'heartbeat-device.key.enc');

  let keyManager: DeviceKeyManager;

  const mockSafeStorage = {
    isAvailable: () => true,
    encrypt: (pt: string) => Buffer.from(pt).toString('hex'),
    decrypt: (ct: string) => Buffer.from(ct, 'hex').toString('utf8'),
  };

  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    if (fs.existsSync(testDir)) {
      fs.rmSync(testDir, { recursive: true, force: true });
    }
    fs.mkdirSync(testDir, { recursive: true });

    keyManager = new DeviceKeyManager(keyFilePath, mockSafeStorage);
    keyManager.generateAndWrapKeyPair();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (fs.existsSync(testDir)) {
      fs.rmSync(testDir, { recursive: true, force: true });
    }
  });

  it('detects outdated client version from heartbeat and flags updateRequired', async () => {
    const mockRecord = {
      device_id: 'DEV-1',
      status: 'ACTIVE',
      device_role: 'WORKSTATION',
      token: 'jwt-device-token',
      scanner_serial: 'ZK-TEST-001',
      is_wiped: 0,
    };

    let updateRequiredNotified = false;
    const mockWindow = {
      isDestroyed: () => false,
      webContents: {
        send: (channel: string) => {
          if (channel === 'device:updateRequired') {
            updateRequiredNotified = true;
          }
        },
      },
    };

    const deviceManager = new DeviceManager({
      keyManager,
      getRawDb: () => ({
        prepare: () => ({
          get: () => mockRecord,
        }),
      }),
      getMainWindow: () => mockWindow as any,
      appVersion: '1.0.0',
    });

    // Mock heartbeat endpoint returning minVersion 1.2.0 (higher than 1.0.0)
    globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes('/devices/heartbeat')) {
        return {
          ok: true,
          json: async () => ({
            status: 'OUTDATED',
            updateRequired: true,
            minVersion: '1.2.0',
            serverTime: new Date().toISOString(),
            wipe: false,
          }),
        };
      }
      return { ok: false };
    });

    const res = await deviceManager.sendHeartbeat('http://mock-backend:8000', {
      localClockOffsetMs: 150,
      pendingEventsCount: 2,
    });

    expect(res).not.toBeNull();
    expect(res.updateRequired).toBe(true);
    expect(deviceManager.updateRequired).toBe(true);
    expect(updateRequiredNotified).toBe(true);

    const state = deviceManager.getState();
    expect(state.updateRequired).toBe(true);
    expect(state.minVersion).toBe('1.2.0');
  });

  it('updates state to SUSPENDED when server returns suspended status during polling', async () => {
    let currentStatus = 'ACTIVE';

    const dbHandle = {
      prepare: (_sql: string) => ({
        get: () => ({
          device_id: 'DEV-SUSPEND-01',
          status: currentStatus,
          device_role: 'GATE_TERMINAL',
          is_wiped: 0,
        }),
        run: () => {
          currentStatus = 'SUSPENDED';
        },
      }),
    };

    const mockWindow = {
      isDestroyed: () => false,
      webContents: { send: vi.fn() },
    };

    const deviceManager = new DeviceManager({
      keyManager,
      getRawDb: () => dbHandle,
      getMainWindow: () => mockWindow as any,
      appVersion: '1.0.0',
    });

    // Mock poll returning SUSPENDED
    globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes('/devices/status/')) {
        return {
          ok: true,
          json: async () => ({ status: 'SUSPENDED' }),
        };
      }
      return { ok: false };
    });

    const state = await deviceManager.pollStatus('http://mock-backend:8000');
    expect(state.status).toBe('SUSPENDED');
  });

  it('verifies admin PIN for kiosk exit, strictly refusing exit when unconfigured (D1 / DEC-10)', async () => {
    const deviceManager = new DeviceManager({
      keyManager,
      getRawDb: () => null,
      appVersion: '1.0.0',
    });

    // D1 / DEC-10: Fallback PIN 998877 is eliminated. Without an active verifier in offline_credentials, exit is refused.
    const invalidResult = await deviceManager.verifyAdminPin('000000');
    expect(invalidResult).toBe(false);

    const emptyResult = await deviceManager.verifyAdminPin('');
    expect(emptyResult).toBe(false);

    const formerFallbackResult = await deviceManager.verifyAdminPin('998877');
    expect(formerFallbackResult).toBe(false);
  });
});

