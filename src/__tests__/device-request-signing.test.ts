// @vitest-environment jsdom
/**
 * BCAMS Desktop — Dual-Factor Request Signing Test Suite (C2.5 / SR-001)
 *
 * Verifies that:
 * - RealApiClient automatically queries main process to sign HTTP request envelopes
 * - Headers x-device-id, x-device-timestamp, x-device-nonce, x-device-signature are attached
 * - Signature verifies cryptographically with ECDSA P-256 over canonical request string
 * - Graceful fallback when device is not yet enrolled
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { RealApiClient } from '@/api/client';
import { DeviceKeyManager } from '../../electron/device/device-key-manager';
import * as path from 'path';
import * as fs from 'fs';

describe('Dual-Factor HTTP Request Signing (C2.5 / SR-001)', () => {
  const testDir = path.resolve(__dirname, '../../../test-signing-sandbox');
  const keyFilePath = path.join(testDir, 'signing-device.key.enc');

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
    delete (window as any).bcamsDesktop;
    if (fs.existsSync(testDir)) {
      fs.rmSync(testDir, { recursive: true, force: true });
    }
  });

  it('attaches verified ECDSA P-256 device signature headers to outgoing requests', async () => {
    const publicKey = keyManager.getPublicKey();
    const deviceId = 'WS-SIGN-01';

    // Inject mock bcamsDesktop with real DeviceKeyManager signing
    (window as any).bcamsDesktop = {
      device: {
        signRequest: vi.fn().mockImplementation(async (method, pathUrl, body, timestamp, nonce) => {
          const sig = keyManager.signRequest(method, pathUrl, body, timestamp, nonce);
          return {
            signature: sig,
            deviceId,
            timestamp,
            nonce,
          };
        }),
      },
      auth: {
        getAccessToken: vi.fn().mockResolvedValue('user-bearer-token'),
      },
    };

    let interceptedHeaders: Headers | null = null;
    let interceptedMethod: string | null = null;

    globalThis.fetch = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      interceptedHeaders = new Headers(init?.headers);
      interceptedMethod = init?.method || 'GET';
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({ id: 'usr-1', email: 'admin@institution.edu', role: 'SUPER_ADMINISTRATOR' }),
      };
    });

    const client = new RealApiClient('http://test-server:8000');

    // 1. User route (/auth/me) strictly does NOT attach device signatures (Task 3 / C1.2)
    await client.getCurrentUser();
    expect(interceptedHeaders!.get('x-device-signature')).toBeNull();
    expect(interceptedHeaders!.get('x-device-id')).toBeNull();

    // 2. Device capability route (/gate/clock) attaches verified ECDSA P-256 device signature headers
    const clockEvent = { type: 'IN' as any };
    await client.recordClockEvent(clockEvent);

    expect(interceptedHeaders).not.toBeNull();
    expect(interceptedMethod).toBe('POST');
    const devId = interceptedHeaders!.get('x-device-id');
    const devTimestamp = interceptedHeaders!.get('x-bcams-timestamp') || interceptedHeaders!.get('x-device-timestamp');
    const devNonce = interceptedHeaders!.get('x-bcams-nonce') || interceptedHeaders!.get('x-device-nonce');
    const devSig = interceptedHeaders!.get('x-device-signature') || interceptedHeaders!.get('x-bcams-signature');

    expect(devId).toBe(deviceId);
    expect(devTimestamp).toBeTruthy();
    expect(devNonce).toBeTruthy();
    expect(devSig).toBeTruthy();

    // Verify cryptographic signature over the canonical message:
    // `${METHOD}\n${PATH}\n${BODY_HASH}\n${TIMESTAMP}\n${NONCE}`
    const bodyHash = keyManager.computeBodyHash(clockEvent);
    const expectedCanonicalString = `POST\n/gate/clock\n${bodyHash}\n${devTimestamp}\n${devNonce}`;

    const isValid = keyManager.verify(expectedCanonicalString, devSig!, publicKey);
    expect(isValid).toBe(true);
  });

  it('proceeds cleanly without device signature headers when signRequest is absent or unenrolled', async () => {
    (window as any).bcamsDesktop = {
      auth: {
        getAccessToken: vi.fn().mockResolvedValue('user-bearer-token'),
      },
    };

    let interceptedHeaders: Headers | null = null;
    let interceptedMethod: string | null = null;

    globalThis.fetch = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      interceptedHeaders = new Headers(init?.headers);
      interceptedMethod = init?.method || 'GET';
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({ id: 'usr-1', email: 'admin@institution.edu', role: 'SUPER_ADMINISTRATOR' }),
      };
    });

    const client = new RealApiClient('http://test-server:8000');
    await client.getCurrentUser();

    expect(interceptedHeaders).not.toBeNull();
    expect(interceptedMethod).toBe('GET');
    expect(interceptedHeaders!.get('x-device-signature')).toBeNull();
    expect(interceptedHeaders!.get('Authorization')).toBe('Bearer user-bearer-token');
  });
});

