/**
 * BCAMS Desktop — Electron Main Process Mode Enforcement Test Suite (C2.5 / Locked Decision L4)
 *
 * Verifies that the Electron main process is the strict trust boundary:
 * - A Workstation refuses ALL Gate IPC calls (gate:clock, kiosk:exit, gate:getTerminalState)
 * - A Gate Terminal refuses ALL Workstation & User Login IPC calls (auth:storeTokens, auth:getAccessToken, db:getReferenceData, etc.)
 * - Unenrolled or Pending devices refuse operational calls with DEVICE_NOT_ACTIVE
 * - Infrastructure and enrollment channels remain accessible regardless of mode
 * - Renderer / React Router is proven NOT to be a trust boundary
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { registerSecureIpcHandler, setDeviceManager } from '../../electron/ipc-allowlist';
import { DeviceManager } from '../../electron/device/device-manager';
import { DeviceKeyManager } from '../../electron/device/device-key-manager';
import * as path from 'path';
import * as fs from 'fs';

describe('Electron Main Process Mode Enforcement & Trust Boundary (C2.5 / L4)', () => {
  const testDir = path.resolve(__dirname, '../../../test-mode-enforcement-sandbox');
  const keyFilePath = path.join(testDir, 'test-device.key.enc');

  let mockHandlers: Map<string, (...args: any[]) => any>;
  let mockIpcMain: any;
  let mockSafeStorage: any;
  let keyManager: DeviceKeyManager;

  const trustedEvent = {
    senderFrame: { url: 'app://app/index.html' },
  };

  const maliciousEvent = {
    senderFrame: { url: 'https://attacker-controlled-site.com/exploit' },
  };

  beforeEach(() => {
    if (fs.existsSync(testDir)) {
      fs.rmSync(testDir, { recursive: true, force: true });
    }
    fs.mkdirSync(testDir, { recursive: true });

    mockSafeStorage = {
      isAvailable: () => true,
      encrypt: (pt: string) => Buffer.from(pt).toString('hex'),
      decrypt: (ct: string) => Buffer.from(ct, 'hex').toString('utf8'),
    };

    keyManager = new DeviceKeyManager(keyFilePath, mockSafeStorage);
    keyManager.generateAndWrapKeyPair();

    mockHandlers = new Map();
    mockIpcMain = {
      handle: (channel: string, handler: (...args: any[]) => any) => {
        mockHandlers.set(channel, handler);
      },
    };
  });

  afterEach(() => {
    setDeviceManager(null);
    if (fs.existsSync(testDir)) {
      fs.rmSync(testDir, { recursive: true, force: true });
    }
  });

  it('rejects operational IPC calls when device is UNENROLLED or PENDING (DEVICE_NOT_ACTIVE)', async () => {
    let mockRecord: any = null; // Unenrolled

    const deviceManager = new DeviceManager({
      keyManager,
      getRawDb: () => ({
        prepare: () => ({
          get: () => mockRecord,
        }),
      }),
    });

    setDeviceManager(deviceManager);

    // Register a sample public auth channel, gate channel, enrollment channel, and capability channel
    registerSecureIpcHandler(mockIpcMain, 'auth:getAccessToken', () => 'secret-token');
    registerSecureIpcHandler(mockIpcMain, 'scanner:startCapture', () => ({ captured: true }));
    registerSecureIpcHandler(mockIpcMain, 'gate:clock', () => ({ clocked: true }));
    registerSecureIpcHandler(mockIpcMain, 'device:getStatus', () => deviceManager.getState());

    // 1. Enrollment channel succeeds
    const statusHandler = mockHandlers.get('device:getStatus')!;
    const status = await statusHandler(trustedEvent);
    expect(status.status).toBe('UNENROLLED');

    // 2. Auth channel succeeds without enrolled device
    const authHandler = mockHandlers.get('auth:getAccessToken')!;
    const token = await authHandler(trustedEvent);
    expect(token).toBe('secret-token');

    // 3. Device capability channels fail with DEVICE_NOT_ACTIVE
    const captureHandler = mockHandlers.get('scanner:startCapture')!;
    await expect(captureHandler(trustedEvent, { format: 'ISO' })).rejects.toThrow(/DEVICE_NOT_ACTIVE/);

    const gateHandler = mockHandlers.get('gate:clock')!;
    await expect(gateHandler(trustedEvent, { payload: { type: 'IN' } })).rejects.toThrow(/DEVICE_NOT_ACTIVE/);

    // 4. Set to PENDING - auth still succeeds, capability channels fail with DEVICE_NOT_ACTIVE
    mockRecord = {
      device_id: 'DEV-PENDING-001',
      status: 'PENDING',
      is_wiped: 0,
    };

    expect(await authHandler(trustedEvent)).toBe('secret-token');
    await expect(captureHandler(trustedEvent, { format: 'ISO' })).rejects.toThrow(/DEVICE_NOT_ACTIVE.*PENDING/);
    await expect(gateHandler(trustedEvent, { payload: { type: 'IN' } })).rejects.toThrow(/DEVICE_NOT_ACTIVE.*PENDING/);
  });

  it('enforces WORKSTATION mode: permits workstation channels, blocks all gate channels fail-closed', async () => {
    const mockRecord = {
      device_id: 'WS-001',
      status: 'ACTIVE',
      device_role: 'WORKSTATION',
      assigned_location: 'ICT LAB 3',
      is_wiped: 0,
    };

    const deviceManager = new DeviceManager({
      keyManager,
      getRawDb: () => ({
        prepare: () => ({
          get: () => mockRecord,
        }),
      }),
    });

    setDeviceManager(deviceManager);

    // Register handlers
    registerSecureIpcHandler(mockIpcMain, 'auth:storeTokens', () => ({ stored: true }));
    registerSecureIpcHandler(mockIpcMain, 'auth:getAccessToken', () => 'ws-access-token');
    registerSecureIpcHandler(mockIpcMain, 'gate:clock', () => ({ clockRecorded: true }));
    registerSecureIpcHandler(mockIpcMain, 'kiosk:exit', () => ({ exit: true }));

    // 1. Workstation channels are permitted
    const storeTokensHandler = mockHandlers.get('auth:storeTokens')!;
    const storeRes = await storeTokensHandler(trustedEvent, 'access-jwt', 'refresh-jwt');
    expect(storeRes).toEqual({ stored: true });

    const getAccessTokenHandler = mockHandlers.get('auth:getAccessToken')!;
    const tokenRes = await getAccessTokenHandler(trustedEvent);
    expect(tokenRes).toBe('ws-access-token');

    // 2. Gate channels are refused with DEVICE_MODE_VIOLATION
    const gateClockHandler = mockHandlers.get('gate:clock')!;
    await expect(gateClockHandler(trustedEvent, { payload: { scan: 'DATA' } }))
      .rejects.toThrow(/DEVICE_MODE_VIOLATION: Channel 'gate:clock' is prohibited on Workstation devices/);

    const kioskExitHandler = mockHandlers.get('kiosk:exit')!;
    await expect(kioskExitHandler(trustedEvent, '123456'))
      .rejects.toThrow(/DEVICE_MODE_VIOLATION: Channel 'kiosk:exit' is prohibited on Workstation devices/);
  });

  it('enforces GATE_TERMINAL mode: permits gate channels, blocks all user auth and workstation channels fail-closed', async () => {
    const mockRecord = {
      device_id: 'GATE-NORTH-01',
      status: 'ACTIVE',
      device_role: 'GATE_TERMINAL',
      assigned_location: 'MAIN CAMPUS GATE A',
      is_wiped: 0,
    };

    const deviceManager = new DeviceManager({
      keyManager,
      getRawDb: () => ({
        prepare: () => ({
          get: () => mockRecord,
        }),
      }),
    });

    setDeviceManager(deviceManager);

    // Register handlers
    registerSecureIpcHandler(mockIpcMain, 'gate:clock', () => ({ clockRecorded: true }));
    registerSecureIpcHandler(mockIpcMain, 'gate:getTerminalState', () => ({ mode: 'KIOSK' }));
    registerSecureIpcHandler(mockIpcMain, 'kiosk:exit', () => ({ exitGranted: true }));
    registerSecureIpcHandler(mockIpcMain, 'auth:storeTokens', () => ({ stored: true }));
    registerSecureIpcHandler(mockIpcMain, 'auth:getAccessToken', () => 'leaked-token');
    registerSecureIpcHandler(mockIpcMain, 'auth:hasSession', () => true);

    // 1. Gate channels are permitted
    const gateClockHandler = mockHandlers.get('gate:clock')!;
    const clockRes = await gateClockHandler(trustedEvent, { payload: { studentId: 'stu-1' } });
    expect(clockRes).toEqual({ clockRecorded: true });

    const terminalStateHandler = mockHandlers.get('gate:getTerminalState')!;
    const termRes = await terminalStateHandler(trustedEvent);
    expect(termRes).toEqual({ mode: 'KIOSK' });

    // 2. User login & workstation channels are strictly refused with DEVICE_MODE_VIOLATION
    const storeTokensHandler = mockHandlers.get('auth:storeTokens')!;
    await expect(storeTokensHandler(trustedEvent, 'token-1', 'token-2'))
      .rejects.toThrow(/DEVICE_MODE_VIOLATION: Channel 'auth:storeTokens' is prohibited on Gate Terminal devices/);

    const getAccessTokenHandler = mockHandlers.get('auth:getAccessToken')!;
    await expect(getAccessTokenHandler(trustedEvent))
      .rejects.toThrow(/DEVICE_MODE_VIOLATION: Channel 'auth:getAccessToken' is prohibited on Gate Terminal devices/);

    const hasSessionHandler = mockHandlers.get('auth:hasSession')!;
    await expect(hasSessionHandler(trustedEvent))
      .rejects.toThrow(/DEVICE_MODE_VIOLATION: Channel 'auth:hasSession' is prohibited on Gate Terminal devices/);
  });

  it('rejects calls from untrusted sender origins before mode verification executes', async () => {
    const mockRecord = {
      device_id: 'GATE-01',
      status: 'ACTIVE',
      device_role: 'GATE_TERMINAL',
      is_wiped: 0,
    };

    const deviceManager = new DeviceManager({
      keyManager,
      getRawDb: () => ({
        prepare: () => ({
          get: () => mockRecord,
        }),
      }),
    });

    setDeviceManager(deviceManager);

    registerSecureIpcHandler(mockIpcMain, 'gate:clock', () => ({ success: true }));

    const handler = mockHandlers.get('gate:clock')!;
    await expect(handler(maliciousEvent, { payload: {} })).rejects.toThrow(/untrusted sender frame origin/);
  });
});
