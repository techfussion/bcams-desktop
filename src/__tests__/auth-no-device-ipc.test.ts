/**
 * BCAMS Desktop — Auth & IPC Channels Without Enrolled Device Test Suite
 *
 * Requirements:
 * 1. Introduce three explicit channel classes: public, user, device-capability.
 * 2. Every registered IPC channel must declare one class. A channel with no declaration fails.
 * 3. With no device record (UNENROLLED), every public and user channel succeeds
 *    (login, getAccessToken, refresh, activation, forgot password).
 * 4. With no device record, every device-capability channel returns the typed error (DEVICE_NOT_ACTIVE).
 * 5. User and public requests must be sent without device signing. Device-capability requests stay signed.
 * 6. Gate terminal mode strictly prohibits user/workstation channels.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { registerSecureIpcHandler, setDeviceManager } from '../../electron/ipc-allowlist';
import {
  ALLOWED_IPC_CHANNELS,
  CHANNEL_CLASSES,
  getChannelClass,
  assertAllChannelsClassified,
} from '../../electron/security-config';
import { DeviceManager } from '../../electron/device/device-manager';
import { DeviceKeyManager } from '../../electron/device/device-key-manager';
import { api } from '../api';
import * as path from 'path';
import * as fs from 'fs';

describe('Auth & IPC Channels Without Enrolled Device (C2.5 / L4 / Auth Hardening)', () => {
  const testDir = path.resolve(__dirname, '../../../test-auth-no-device-sandbox');
  const keyFilePath = path.join(testDir, 'test-device.key.enc');

  let mockHandlers: Map<string, (...args: any[]) => any>;
  let mockIpcMain: any;
  let mockSafeStorage: any;
  let keyManager: DeviceKeyManager;

  const trustedEvent = {
    senderFrame: { url: 'app://app/index.html' },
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
    vi.restoreAllMocks();
  });

  it('TASK 1: every registered channel has an explicit security class (public, user, or device-capability)', () => {
    expect(ALLOWED_IPC_CHANNELS.size).toBeGreaterThan(0);
    expect(() => assertAllChannelsClassified(ALLOWED_IPC_CHANNELS)).not.toThrow();

    for (const channel of ALLOWED_IPC_CHANNELS) {
      const cls = getChannelClass(channel);
      expect(
        [CHANNEL_CLASSES.PUBLIC, CHANNEL_CLASSES.USER, CHANNEL_CLASSES.DEVICE_CAPABILITY],
        `Channel '${channel}' must have a valid declared class`
      ).toContain(cls);
    }
  });

  it('TASK 1: fails when a channel lacks a class declaration', () => {
    const unclassifiedChannels = new Set(['unclassified:channel']);
    expect(() => assertAllChannelsClassified(unclassifiedChannels)).toThrow(
      /CHANNEL_CLASS_UNDEFINED/
    );
  });

  it('TASK 2 & 4: with no device record, public and user channels succeed, device-capability channels fail with DEVICE_NOT_ACTIVE', async () => {
    const unenrolledDeviceManager = new DeviceManager({
      keyManager,
      getRawDb: () => ({
        prepare: () => ({
          get: () => null, // No device record
        }),
      }),
    });

    setDeviceManager(unenrolledDeviceManager);

    // Register all channels with mock implementation
    for (const channel of ALLOWED_IPC_CHANNELS) {
      registerSecureIpcHandler(mockIpcMain, channel, () => ({ success: true, channel }));
    }

    // 1. Verify Public and User channels SUCCEED without an active device
    const publicAndUserChannels = Array.from(ALLOWED_IPC_CHANNELS).filter((ch) => {
      const cls = getChannelClass(ch);
      return cls === CHANNEL_CLASSES.PUBLIC || cls === CHANNEL_CLASSES.USER;
    });

    expect(publicAndUserChannels.length).toBeGreaterThan(0);
    // Explicitly check auth channels are in public or user
    expect(publicAndUserChannels).toContain('auth:getAccessToken');
    expect(publicAndUserChannels).toContain('auth:setAccessToken');
    expect(publicAndUserChannels).toContain('auth:storeTokens');
    expect(publicAndUserChannels).toContain('auth:refreshToken');
    expect(publicAndUserChannels).toContain('auth:clearTokens');
    expect(publicAndUserChannels).toContain('auth:hasSession');
    expect(publicAndUserChannels).toContain('auth:getDeepLinkPayload');

    const validArgs: Record<string, any[]> = {
      'scanner:connect': ['usb'],
      'scanner:setTransport': ['usb'],
      'scanner:startCapture': [{ format: 'ISO' }],
      'scanner:enroll': [{}],
      'scanner:loadTemplates': [['tmpl-1']],
      'scanner:identify': ['valid-probe-minutiae'],
      'scanner:configure': [{ timeout: 5000 }],
      'auth:storeTokens': ['access-tok', 'refresh-tok'],
      'auth:setAccessToken': ['access-tok-elevated'],
      'auth:sessionUnlock': ['DummyPass123!'],
      'db:getReferenceData': ['departments'],
      'db:verifyOfflineCredentials': ['user', 'pass'],
      'db:getDiagnostics': [50],
      'db:exportUnsyncedEvents': [{ passkey: 'ExportPasskey123!', adminPin: '1234' }],
      'db:wipeAndReset': [{ confirmation: 'RESET DATABASE' }],
      'device:enroll': ['ENROLL-CODE-123'],
      'device:reportUnknown': [{ code: 'DEVICE_NOT_FOUND', message: 'Removed from server' }],
      'device:signRequest': ['POST', '/test', {}, '2026-01-01T00:00:00Z', 'nonce'],
      'device:signEvent': [{ eventId: 'evt-1', eventType: 'SESSION_AUTHORIZE', lecturerId: 'lec-1', challengeId: 'chal-1', claimedTime: '2026-01-01T00:00:00Z', probeHash: 'a'.repeat(64) }],
      'gate:clock': [{ payload: { type: 'IN' } }],
      'kiosk:exit': ['1234'],
      'clipboard:writeText': ['sample clipboard text'],
      'print:document': [{ title: 'Test Print' }],
    };

    for (const channel of publicAndUserChannels) {
      const handler = mockHandlers.get(channel)!;
      const args = validArgs[channel] || [];
      let res;
      try {
        res = await handler(trustedEvent, ...args);
      } catch (err: any) {
        throw new Error(`Public/User channel '${channel}' unexpectedly threw: ${err.message}`);
      }
      expect(res).toBeDefined();
    }

    // 2. Verify Device-Capability channels FAIL with DEVICE_NOT_ACTIVE
    const deviceCapabilityChannels = Array.from(ALLOWED_IPC_CHANNELS).filter((ch) => {
      return getChannelClass(ch) === CHANNEL_CLASSES.DEVICE_CAPABILITY;
    });

    expect(deviceCapabilityChannels.length).toBeGreaterThan(0);
    expect(deviceCapabilityChannels).toContain('gate:clock');
    expect(deviceCapabilityChannels).toContain('gate:getTerminalState');
    expect(deviceCapabilityChannels).toContain('kiosk:exit');
    expect(deviceCapabilityChannels).toContain('scanner:startCapture');
    expect(deviceCapabilityChannels).toContain('device:signRequest');
    expect(deviceCapabilityChannels).toContain('db:getOutboxStatus');

    for (const channel of deviceCapabilityChannels) {
      const handler = mockHandlers.get(channel)!;
      const args = validArgs[channel] || [];
      await expect(
        handler(trustedEvent, ...args),
        `Device-capability channel '${channel}' must reject when device is UNENROLLED`
      ).rejects.toThrow(/DEVICE_NOT_ACTIVE/);
    }
  });

  it('TASK 3: user and public requests are sent without device signing, device-capability requests stay signed', async () => {
    let capturedHeaders: Record<string, string> = {};
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url: any, init: any) => {
      capturedHeaders = init?.headers || {};
      return new Response(JSON.stringify({ success: true, user: { id: 'test' } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    // Mock window.bcamsDesktop
    (globalThis as any).window = {
      bcamsDesktop: {
        auth: {
          getAccessToken: vi.fn().mockResolvedValue('user-jwt-access-token'),
        },
        device: {
          signRequest: vi.fn().mockResolvedValue({
            deviceId: 'dev-123',
            signature: 'signed-data',
          }),
        },
      },
      crypto: {
        getRandomValues: (arr: Uint8Array) => arr.fill(1),
      },
    };

    // 1. User/Public request (e.g. login, me, departments) -> NO device headers
    await api.getCurrentUser();
    expect(capturedHeaders['Authorization']).toBe('Bearer user-jwt-access-token');
    expect(capturedHeaders['x-device-signature']).toBeUndefined();
    expect(capturedHeaders['x-device-id']).toBeUndefined();
    expect(capturedHeaders['x-bcams-signature']).toBeUndefined();

    // 2. Device capability request (e.g. clock event or sync)
    // When calling a device endpoint like recordClockEvent or submitAttendanceCapture
    await api.recordClockEvent({ type: 'IN' as any });
    expect(capturedHeaders['x-device-signature']).toBe('signed-data');
    expect(capturedHeaders['x-device-id']).toBe('dev-123');
  });

  it('TASK 5: Gate Terminal mode still strictly prohibits user/workstation channels', async () => {
    const gateTerminalDeviceManager = new DeviceManager({
      keyManager,
      getRawDb: () => ({
        prepare: () => ({
          get: () => ({
            device_id: 'GATE-001',
            status: 'ACTIVE',
            device_role: 'GATE_TERMINAL',
            is_wiped: 0,
          }),
        }),
      }),
    });

    setDeviceManager(gateTerminalDeviceManager);

    for (const channel of ALLOWED_IPC_CHANNELS) {
      registerSecureIpcHandler(mockIpcMain, channel, () => ({ success: true, channel }));
    }

    const authHandler = mockHandlers.get('auth:getAccessToken')!;
    await expect(authHandler(trustedEvent)).rejects.toThrow(
      /DEVICE_MODE_VIOLATION: Channel 'auth:getAccessToken' is prohibited on Gate Terminal devices/
    );

    const refDataHandler = mockHandlers.get('db:getReferenceData')!;
    await expect(refDataHandler(trustedEvent, 'departments')).rejects.toThrow(
      /DEVICE_MODE_VIOLATION: Channel 'db:getReferenceData' is prohibited on Gate Terminal devices/
    );
  });

  it('TASK 4 & ACCEPTANCE: login against real backend with an unenrolled device works end to end', async () => {
    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL =
      process.env.TEST_DATABASE_URL ||
      'postgresql://bcams_runtime:bcams_runtime_pass@localhost:5432/bcams_test?schema=public';
    process.env.OWNER_DATABASE_URL =
      process.env.TEST_OWNER_DATABASE_URL ||
      'postgresql://bcams_user:bcams_password@localhost:5432/bcams_test?schema=public';
    process.env.KEY_PROVIDER_MASTER_KEY =
      process.env.KEY_PROVIDER_MASTER_KEY ||
      'e9755c9e1ea25194ef64f9bcd1b122a2ff05b94c144d7e55ab0df0b04f4bbf3d';
    process.env.KEY_STORE_PATH =
      process.env.KEY_STORE_PATH ||
      path.resolve(__dirname, '../../../bcams-be/secrets/keystore.json');

    const { NestFactory } = require('../../../bcams-be/node_modules/@nestjs/core');
    const { AppModule } = require('../../../bcams-be/dist/src/app.module');
    const { MfaService } = require('../../../bcams-be/dist/src/modules/auth/mfa.service');
    const { PrismaService } = require('../../../bcams-be/dist/src/prisma/prisma.service');
    const { PasswordPolicyService } = require('../../../bcams-be/dist/src/modules/auth/password-policy.service');

    const app = await NestFactory.create(AppModule, { logger: false });
    const mfaService = app.get(MfaService);
    const prisma = app.get(PrismaService);
    const passwordPolicy = app.get(PasswordPolicyService);

    // Create isolated test superadmin account
    const testUsername = `test_sa_ipc_${Date.now()}`;
    const testPassword = 'SuperAdmin2026!';
    const passwordHash = await passwordPolicy.hashPassword(testPassword);
    const { secret, encryptedSecret } = mfaService.generateTotpSecret(`${testUsername}@institution.edu`);

    const testPerson = await prisma.person.create({
      data: { firstName: 'TestSA', lastName: 'IPC', email: `${testUsername}@institution.edu` },
    });
    const testAccount = await prisma.userAccount.create({
      data: {
        personId: testPerson.id,
        username: testUsername,
        email: testPerson.email,
        passwordHash,
        role: 'SUPER_ADMINISTRATOR',
        mfaSecret: encryptedSecret,
        mfaEnabled: true,
        isActive: true,
        status: 'ACTIVE',
      },
    });

    await app.listen(0);
    const port = app.getHttpServer().address().port;
    const backendUrl = `http://127.0.0.1:${port}`;

    // Setup unenrolled DeviceManager
    const unenrolledDeviceManager = new DeviceManager({
      keyManager,
      getRawDb: () => ({
        prepare: () => ({ get: () => null }),
      }),
    });
    setDeviceManager(unenrolledDeviceManager);

    let storedAccessToken: string | null = null;
    let _storedRefreshToken: string | null = null;

    // Register actual IPC handlers in main process
    registerSecureIpcHandler(mockIpcMain, 'auth:storeTokens', (_: any, data: any) => {
      storedAccessToken = data.accessToken;
      _storedRefreshToken = data.refreshToken;
      return { success: true };
    });
    registerSecureIpcHandler(mockIpcMain, 'auth:getAccessToken', () => storedAccessToken);
    registerSecureIpcHandler(mockIpcMain, 'scanner:startCapture', () => ({ captured: true }));

    // Mock window.bcamsDesktop using the real IPC handlers
    const storeTokensHandler = mockHandlers.get('auth:storeTokens')!;
    const getAccessTokenHandler = mockHandlers.get('auth:getAccessToken')!;
    const startCaptureHandler = mockHandlers.get('scanner:startCapture')!;

    (globalThis as any).window = {
      bcamsDesktop: {
        auth: {
          storeTokens: (at: string, rt: string) => storeTokensHandler(trustedEvent, at, rt),
          getAccessToken: () => getAccessTokenHandler(trustedEvent),
        },
        device: {
          signRequest: vi.fn().mockImplementation((..._args: any[]) => {
            throw new Error("DEVICE_NOT_ACTIVE: Device status is 'UNENROLLED'");
          }),
        },
      },
      crypto: {
        getRandomValues: (arr: Uint8Array) => arr.fill(1),
      },
    };

    // Instantiate ApiClient with backend URL
    const testApiClient = new (api.constructor as any)(backendUrl);

    try {
      // 1. Generate valid TOTP code and perform login
      const totpCode = mfaService.generateTotpCode(secret);
      const loginRes = await testApiClient.login({
        usernameOrEmail: testUsername,
        password: testPassword,
        totpCode,
      });

      expect(loginRes.accessToken).toBeDefined();
      expect(loginRes.user.role).toBe('SUPER_ADMINISTRATOR');

      // Store tokens via IPC
      await (globalThis as any).window.bcamsDesktop.auth.storeTokens(
        loginRes.accessToken,
        loginRes.refreshToken
      );

      // 2. auth:getAccessToken succeeds on unenrolled device
      const retrievedToken = await (globalThis as any).window.bcamsDesktop.auth.getAccessToken();
      expect(retrievedToken).toBe(loginRes.accessToken);

      // 3. Authenticated user profile call succeeds
      const userProfile = await testApiClient.getCurrentUser();
      expect(userProfile).toBeDefined();
      expect(userProfile.role).toBe('super_admin');

      // 4. Device capability IPC channel fails closed with DEVICE_NOT_ACTIVE
      await expect(startCaptureHandler(trustedEvent, { format: 'ISO' })).rejects.toThrow(
        /DEVICE_NOT_ACTIVE/
      );
    } finally {
      try {
        await prisma.userSession.deleteMany({ where: { accountId: testAccount.id } });
        await prisma.userAccount.deleteMany({ where: { id: testAccount.id } });
        await prisma.person.deleteMany({ where: { id: testPerson.id } });
      } catch { }
      await app.close();
    }
  }, 30000);
});
