// @vitest-environment node
/**
 * BCAMS Desktop — Core Adapters & Storage Mapping Test Suite (C2.7 / Part A)
 *
 * Verifies production adapter implementations for @bcams/core:
 * - ClockPort: wall, monotonic, boot ID resolution and caching
 * - CryptoPort: real P-256 via Node crypto, Base64 ASN.1 DER (0x30) encoding
 * - KeyStorePort: sign-only over DeviceKeyManager, zero key getters, server pinned key persistence
 * - NetworkPort: C2.5 device signing, single-flight token refresh mutex, 403/426 surfacing
 * - Storage mapping: outbox & hash chain onto SQLite tables with atomic transactions
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import * as crypto from 'crypto';
import { ElectronClockPort } from '../../electron/core-adapters/electron-clock-port';
import { ElectronCryptoPort } from '../../electron/core-adapters/electron-crypto-port';
import { ElectronKeyStorePort } from '../../electron/core-adapters/electron-keystore-port';
import { ElectronNetworkPort } from '../../electron/core-adapters/electron-network-port';
import { EncryptedDatabase } from '../../electron/storage/encrypted-database';
import { DbKeyManager } from '../../electron/storage/db-key-manager';
import { SqliteStorageAdapter } from '../../electron/storage/sqlite-storage-adapter';
import { DeviceKeyManager } from '../../electron/device/device-key-manager';
import { TokenManager } from '../../electron/auth/token-manager';

describe('Part A: Core Adapters Specification & Contract Verification', () => {
  let tempDir: string;
  let dbPath: string;
  let keyPath: string;
  let encDb: EncryptedDatabase;
  let dbKeyManager: DbKeyManager;

  const mockSafeStorage = {
    isAvailable: () => true,
    isEncryptionAvailable: () => true,
    encrypt: (bufOrHex: any) => {
      const hex = typeof bufOrHex === 'string' ? bufOrHex : Buffer.from(bufOrHex).toString('hex');
      return `enc-${hex}`;
    },
    decrypt: (encHex: string) => {
      if (typeof encHex === 'string' && encHex.startsWith('enc-')) {
        return encHex.replace(/^enc-/, '');
      }
      return encHex;
    },
    encryptString: (str: string) => Buffer.from(`enc-${str}`, 'utf8'),
    decryptString: (buf: Buffer) => buf.toString('utf8').replace(/^enc-/, ''),
  };

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcams-adapters-test-'));
    dbPath = path.join(tempDir, 'test.db');
    keyPath = path.join(tempDir, 'db.key');

    dbKeyManager = new DbKeyManager(keyPath, mockSafeStorage as any);
    encDb = new EncryptedDatabase(dbPath, dbKeyManager);
    encDb.open();
  });

  afterEach(() => {
    try {
      encDb.close();
    } catch {
      // Ignore close error on uninitialized db
    }
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup error if already removed
    }
  });

  describe('1. ClockPort (ElectronClockPort)', () => {
    const clock = new ElectronClockPort();

    it('nowWallClock returns valid ISO-8601 string and nowWallMs returns epoch ms', () => {
      const iso = clock.nowWallClock();
      const ms = clock.nowWallMs();

      expect(new Date(iso).toISOString()).toBe(iso);
      expect(Math.abs(ms - Date.now())).toBeLessThan(1000);
    });

    it('nowMonotonicMs returns high-resolution monotonic time', () => {
      const t1 = clock.nowMonotonicMs();
      expect(t1).toBeGreaterThanOrEqual(0);

      // Busy-wait briefly to assert strictly non-decreasing monotonic time
      const start = Date.now();
      while (Date.now() - start < 5) {
        // Spin wait 5ms
      }

      const t2 = clock.nowMonotonicMs();
      expect(t2).toBeGreaterThanOrEqual(t1);
    });

    it('getBootId returns non-empty stable boot session identifier', () => {
      const bootId1 = clock.getBootId();
      const bootId2 = clock.getBootId();

      expect(typeof bootId1).toBe('string');
      expect(bootId1.length).toBeGreaterThan(0);
      expect(bootId1).toBe(bootId2); // Cached across repeated invocations
    });

    it('Windows boot ID persists random token, regenerates when uptime goes backwards, and remains unchanged when wall clock changes (Item 6)', () => {
      const stateFile = path.join(tempDir, 'boot-session.json');
      let simulatedUptime = 500; // 500 seconds

      const winClock1 = new ElectronClockPort({
        platform: 'win32',
        stateFilePath: stateFile,
        getUptime: () => simulatedUptime,
      } as any);

      const initialBootId = winClock1.getBootId();
      expect(typeof initialBootId).toBe('string');
      expect(initialBootId.length).toBeGreaterThan(0);

      // Advance uptime (system running normally)
      simulatedUptime = 600;

      // Simulate wall clock time changing drastically (e.g. 5 hours forward or 2 days back)
      const dateSpy = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5 * 3600 * 1000);

      const winClock2 = new ElectronClockPort({
        platform: 'win32',
        stateFilePath: stateFile,
        getUptime: () => simulatedUptime,
      } as any);

      const bootIdAfterClockChange = winClock2.getBootId();
      expect(bootIdAfterClockChange).toBe(initialBootId); // Must remain identical!

      dateSpy.mockRestore();

      // Now simulate a system reboot (uptime goes backwards from 600 to 10 seconds)
      simulatedUptime = 10;

      const winClock3 = new ElectronClockPort({
        platform: 'win32',
        stateFilePath: stateFile,
        getUptime: () => simulatedUptime,
      } as any);

      const bootIdAfterReboot = winClock3.getBootId();
      expect(bootIdAfterReboot).not.toBe(initialBootId); // Must regenerate fresh random token!
      expect(typeof bootIdAfterReboot).toBe('string');
    });
  });

  describe('2. CryptoPort (ElectronCryptoPort)', () => {
    const cryptoPort = new ElectronCryptoPort();

    it('sha256Hex produces standard 64-char lowercase hex digest', async () => {
      const hash = await cryptoPort.sha256Hex('test-payload');
      expect(hash).toBe('6f06dd0e26608013eff30bb1e951cda7de3fdd9e78e907470e0dd5c0ed25e273');
    });

    it('signP256 generates valid Base64 ASN.1 DER (0x30) signature and verifyP256 verifies it', async () => {
      const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', {
        namedCurve: 'prime256v1',
        publicKeyEncoding: { type: 'spki', format: 'pem' },
        privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      });

      const payload = '{"eventId":"ev-1","sequenceNumber":1}';
      const signature = await cryptoPort.signP256(payload, privateKey);

      expect(typeof signature).toBe('string');
      const sigBuf = Buffer.from(signature, 'base64');
      expect(sigBuf[0]).toBe(0x30); // Standard ASN.1 DER header byte

      const isValid = await cryptoPort.verifyP256(payload, signature, publicKey);
      expect(isValid).toBe(true);

      const isInvalid = await cryptoPort.verifyP256(payload + '-tampered', signature, publicKey);
      expect(isInvalid).toBe(false);
    });
  });

  describe('3. KeyStorePort (ElectronKeyStorePort)', () => {
    let keyManager: DeviceKeyManager;
    let keyStore: ElectronKeyStorePort;

    beforeEach(() => {
      const deviceKeyPath = path.join(tempDir, 'device.key.enc');
      keyManager = new DeviceKeyManager(deviceKeyPath, mockSafeStorage as any);
      keyManager.generateAndWrapKeyPair();

      // Seed device identity row in SQLite
      encDb.getRawDb().prepare(`
        INSERT INTO device_identity (device_id, institution_id, public_key, enrolled_at, status, device_role)
        VALUES ('dev-uuid-1234', 'INST-01', ?, ?, 'ACTIVE', 'WORKSTATION')
      `).run(keyManager.getPublicKey(), new Date().toISOString());

      keyStore = new ElectronKeyStorePort({
        deviceKeyManager: keyManager,
        getRawDb: () => encDb.getRawDb(),
        defaultServerPinnedPublicKey: 'default-server-key',
      });
    });

    it('getDeviceId and getDevicePublicKey return expected identities', async () => {
      expect(await keyStore.getDeviceId()).toBe('dev-uuid-1234');
      expect(await keyStore.getDevicePublicKey()).toBe(keyManager.getPublicKey());
    });

    it('sign performs digital signing and KeyStore strictly omits private key getters', async () => {
      const payload = '{"test":true}';
      const sig = await keyStore.sign(payload);

      expect(typeof sig).toBe('string');
      const sigBuf = Buffer.from(sig, 'base64');
      expect(sigBuf[0]).toBe(0x30);

      // Assert zero private key getters exist on KeyStorePort
      expect((keyStore as any).getDevicePrivateKey).toBeUndefined();
      expect((keyStore as any).getPrivateKey).toBeUndefined();
      expect((keyStore as any).privateKey).toBeUndefined();
    });

    it('getServerPinnedPublicKey and updateServerPinnedPublicKey persist to scoped_reference_data', async () => {
      // Default fallback
      expect(await keyStore.getServerPinnedPublicKey()).toBe('default-server-key');

      // Update pinned key
      await keyStore.updateServerPinnedPublicKey('new-rotated-server-key-pem');
      expect(await keyStore.getServerPinnedPublicKey()).toBe('new-rotated-server-key-pem');
    });
  });

  describe('4. NetworkPort (ElectronNetworkPort)', () => {
    let keyManager: DeviceKeyManager;
    let tokenManager: TokenManager;
    let networkPort: ElectronNetworkPort;
    let uiNotifications: Array<{ channel: string; payload: any }>;

    beforeEach(() => {
      const deviceKeyPath = path.join(tempDir, 'device.key.enc');
      keyManager = new DeviceKeyManager(deviceKeyPath, mockSafeStorage as any);
      keyManager.generateAndWrapKeyPair();

      const tokenPath = path.join(tempDir, 'tokens.enc');
      tokenManager = new TokenManager(tokenPath, mockSafeStorage as any);
      tokenManager.storeTokens('initial-access-token', 'valid-refresh-token');

      uiNotifications = [];

      networkPort = new ElectronNetworkPort({
        getApiBaseUrl: () => 'https://api.institution.edu',
        keyManager,
        tokenManager,
        getDeviceId: () => 'dev-uuid-1234',
        notifyUi: (channel, payload) => uiNotifications.push({ channel, payload }),
        fetchFn: vi.fn() as any,
      });
    });

    it('attaches C2.5 request signing and bearer auth headers on outbound calls', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        status: 200,
        headers: new Map([['content-type', 'application/json']]),
        text: async () => JSON.stringify({ success: true }),
      });

      (networkPort as any).fetch = mockFetch;

      const res = await networkPort.send({
        method: 'POST',
        url: '/sync/events',
        body: { eventsCount: 1 },
      });

      expect(res.status).toBe(200);
      expect(mockFetch).toHaveBeenCalledTimes(1);

      const [url, options] = mockFetch.mock.calls[0];
      expect(url).toBe('https://api.institution.edu/sync/events');
      expect(options.method).toBe('POST');
      expect(options.headers['X-Client-Platform']).toBe('bcams-desktop');
      expect(options.headers['x-device-id']).toBe('dev-uuid-1234');
      expect(options.headers['Authorization']).toBe('Bearer initial-access-token');
      expect(options.headers['x-bcams-signature']).toBeDefined();
      expect(options.headers['x-bcams-timestamp']).toBeDefined();
      expect(options.headers['x-bcams-nonce']).toBeDefined();
      expect(options.headers['x-device-signature']).toBeDefined();
      expect(options.headers['x-device-timestamp']).toBeDefined();
      expect(options.headers['x-device-nonce']).toBeDefined();
    });

    it('coalesces concurrent 401s into a single-flight token refresh call and retries', async () => {
      let callCount = 0;
      let refreshCalledCount = 0;

      // Mock tokenManager.rotateTokens
      tokenManager.rotateTokens = vi.fn().mockImplementation(async () => {
        refreshCalledCount++;
        tokenManager.storeTokens('refreshed-access-token', 'new-refresh-token');
        return { accessToken: 'refreshed-access-token' };
      });

      const mockFetch = vi.fn().mockImplementation(async (_url, options) => {
        callCount++;
        // If request has old token, return 401
        if (options.headers['Authorization'] === 'Bearer initial-access-token') {
          return {
            status: 401,
            headers: new Map(),
            text: async () => JSON.stringify({ message: 'Token expired' }),
          };
        }
        // If request has refreshed token, return 200
        return {
          status: 200,
          headers: new Map(),
          text: async () => JSON.stringify({ success: true, callId: callCount }),
        };
      });

      (networkPort as any).fetch = mockFetch;

      // Fire 3 concurrent requests simultaneously while access token is expired
      const [res1, res2, res3] = await Promise.all([
        networkPort.send({ method: 'GET', url: '/data/1' }),
        networkPort.send({ method: 'GET', url: '/data/2' }),
        networkPort.send({ method: 'GET', url: '/data/3' }),
      ]);

      expect(res1.status).toBe(200);
      expect(res2.status).toBe(200);
      expect(res3.status).toBe(200);

      // Exactly ONE token rotation ceremony occurred across the 3 concurrent 401s
      expect(refreshCalledCount).toBe(1);
    });

    it('surfaces 403 Forbidden / Suspended to UI via notification channel', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        status: 403,
        headers: new Map(),
        text: async () => JSON.stringify({ message: 'Device has been suspended' }),
      });
      (networkPort as any).fetch = mockFetch;

      const res = await networkPort.send({ method: 'GET', url: '/devices/status' });
      expect(res.status).toBe(403);
      expect(uiNotifications).toContainEqual({
        channel: 'device:statusChanged',
        payload: { status: 'SUSPENDED', reason: 'Device has been suspended' },
      });
    });

    it('does NOT surface ordinary 403 to UI as device suspension (Item 7)', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        status: 403,
        headers: new Map(),
        text: async () => JSON.stringify({ message: 'Forbidden resource', code: 'ROLE_UNAUTHORIZED' }),
      });
      (networkPort as any).fetch = mockFetch;

      const res = await networkPort.send({ method: 'GET', url: '/admin/restricted' });
      expect(res.status).toBe(403);
      const suspendedNotice = uiNotifications.find((n) => n.channel === 'device:statusChanged');
      expect(suspendedNotice).toBeUndefined();
    });

    it('surfaces 426 Upgrade Required to UI via notification channel', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        status: 426,
        headers: new Map(),
        text: async () => JSON.stringify({ minVersion: '2.0.0', message: 'Client upgrade required' }),
      });
      (networkPort as any).fetch = mockFetch;

      const res = await networkPort.send({ method: 'POST', url: '/sync/events', body: {} });
      expect(res.status).toBe(426);
      expect(uiNotifications).toContainEqual({
        channel: 'device:updateRequired',
        payload: {
          minVersion: '2.0.0',
          message: 'Client upgrade required',
        },
      });
    });
  });

  describe('5. Storage Mapping (SqliteStorageAdapter)', () => {
    let adapter: SqliteStorageAdapter;

    beforeEach(() => {
      adapter = new SqliteStorageAdapter(encDb);
    });

    it('maps outbox table directly to outbox_events table with indexes and status tracking', async () => {
      const outboxItem = {
        id: 'evt-001',
        envelope: {
          eventId: 'evt-001',
          eventType: 'ATTENDANCE_CAPTURE',
          deviceSequenceNumber: 1,
          previousEventHash: '0'.repeat(64),
          claimedTime: '2026-10-31T12:00:00.000Z',
          monotonicMs: 50000,
          bootId: 'boot-123',
          signature: 'MEYCIQ...sig',
          payload: { studentId: 'stu-1' },
          sessionId: 'sess-100',
        },
        status: 'PENDING',
        attempts: 0,
        createdAt: '2026-10-31T12:00:00.000Z',
        updatedAt: '2026-10-31T12:00:00.000Z',
      };

      // 1. Put into outbox
      await adapter.put('outbox', outboxItem.id, outboxItem);

      // Verify row exists directly in SQLite outbox_events table
      const rawRow = encDb.getRawDb().prepare('SELECT * FROM outbox_events WHERE id = ?').get('evt-001') as any;
      expect(rawRow).toBeDefined();
      expect(rawRow.sequence_number).toBe(1);
      expect(rawRow.event_type).toBe('ATTENDANCE_CAPTURE');
      expect(rawRow.aggregate_id).toBe('sess-100');
      expect(rawRow.state).toBe('pending');

      // 2. Get from outbox via adapter
      const retrieved = await adapter.get('outbox', 'evt-001');
      expect(retrieved).toBeDefined();
      expect(retrieved.id).toBe('evt-001');
      expect(retrieved.status).toBe('PENDING');
      expect(retrieved.envelope.deviceSequenceNumber).toBe(1);
      expect(retrieved.envelope.sessionId).toBe('sess-100');

      // 3. List outbox items with filter
      const pendingList = await adapter.list('outbox', (item) => item.status === 'PENDING');
      expect(pendingList.length).toBe(1);

      // 4. Delete item
      await adapter.delete('outbox', 'evt-001');
      const afterDelete = await adapter.get('outbox', 'evt-001');
      expect(afterDelete).toBeNull();
    });

    it('maps hash_chain_state directly to hash_chain_state table', async () => {
      const chainState = {
        deviceId: 'dev-001',
        lastSequenceNumber: 42,
        lastHash: 'a'.repeat(64),
      };

      await adapter.put('hash_chain_state', chainState.deviceId, chainState);

      // Check SQLite table
      const raw = encDb.getRawDb().prepare('SELECT * FROM hash_chain_state WHERE device_id = ?').get('dev-001') as any;
      expect(raw).toBeDefined();
      expect(raw.last_sequence_number).toBe(42);
      expect(raw.last_hash).toBe('a'.repeat(64));

      // Read back through adapter
      const readBack = await adapter.get('hash_chain_state', 'dev-001');
      expect(readBack.lastSequenceNumber).toBe(42);
      expect(readBack.lastHash).toBe('a'.repeat(64));
    });

    it('executes atomic transactions with rollback on error', async () => {
      await expect(
        adapter.transaction(async (tx) => {
          await tx.put('scoped_reference', 'k1', { val: 1 });
          throw new Error('Simulated failure inside transaction');
        })
      ).rejects.toThrow('Simulated failure inside transaction');

      // Rolled back data is absent
      const item = await adapter.get('scoped_reference', 'k1');
      expect(item).toBeNull();
    });
  });
});
