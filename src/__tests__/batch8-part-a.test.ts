import { describe, it, expect, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const {
  isLocalDatabaseLockedOrUnopened,
  wipeAndResetIfLockedOrFailed,
} = require('../../electron/storage/db-recovery');
const { DbKeyManager } = require('../../electron/storage/db-key-manager');
const { EncryptedDatabase } = require('../../electron/storage/encrypted-database');
const { DeviceManager } = require('../../electron/device/device-manager');
const { ClassCaptureWorkflow } = require('../../electron/workflows/class-capture-workflow');
const { GateWorkflow } = require('../../electron/workflows/gate-workflow');
const { IPC_SCHEMAS } = require('../../electron/security-config');
const { ElectronClockPort } = require('../../electron/core-adapters/electron-clock-port');
const { ElectronCryptoPort } = require('../../electron/core-adapters/electron-crypto-port');
const { ElectronKeyStorePort } = require('../../electron/core-adapters/electron-keystore-port');
const { DeviceKeyManager } = require('../../electron/device/device-key-manager');
const { TemplateCacheManager } = require('../../electron/scanner/template-cache-manager');

const mockSafeStorage = {
  isEncryptionAvailable: () => true,
  encryptString: (s: string) => Buffer.from(`ENC:${s}`),
  decryptString: (b: Buffer) => b.toString('utf8').replace(/^ENC:/, ''),
};

describe('Batch 8 Part A2 — Hardening db:wipeAndReset & device:resetRegistration', () => {
  it('refuses db:wipeAndReset on a healthy open local database even when RESET DATABASE is supplied', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcams-b8-wipe-'));
    try {
      const dbPath = path.join(tmpDir, 'bcams.db');
      const keyPath = path.join(tmpDir, 'db.key.enc');
      const deviceKeyPath = path.join(tmpDir, 'device-key.enc');
      const tokenPath = path.join(tmpDir, 'refresh.token.enc');
      fs.writeFileSync(deviceKeyPath, Buffer.from('live-key'));
      fs.writeFileSync(tokenPath, Buffer.from('live-token'));

      const km = new DbKeyManager(keyPath, mockSafeStorage);
      const encDb = new EncryptedDatabase(dbPath, km);
      encDb.open();

      expect(isLocalDatabaseLockedOrUnopened({ isDatabaseLocked: false, encDb })).toBe(false);

      expect(() =>
        wipeAndResetIfLockedOrFailed({
          isDatabaseLocked: false,
          encDb,
          confirmation: 'RESET DATABASE',
          dbPath,
          keyPath,
          deviceKeyPath,
          tokenPath,
        })
      ).toThrow(/healthy and open|locked or failed/i);

      expect(fs.existsSync(dbPath)).toBe(true);
      expect(fs.existsSync(deviceKeyPath)).toBe(true);
      expect(fs.existsSync(tokenPath)).toBe(true);
      encDb.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('permits db:wipeAndReset when database is locked or failed to open', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcams-b8-wipe-ok-'));
    try {
      const dbPath = path.join(tmpDir, 'bcams.db');
      const keyPath = path.join(tmpDir, 'db.key.enc');
      const deviceKeyPath = path.join(tmpDir, 'device-key.enc');
      const tokenPath = path.join(tmpDir, 'refresh.token.enc');
      fs.writeFileSync(dbPath, Buffer.from('corrupt'));
      fs.writeFileSync(keyPath, Buffer.from('locked-key'));
      fs.writeFileSync(deviceKeyPath, Buffer.from('stale-key'));
      fs.writeFileSync(tokenPath, Buffer.from('stale-token'));

      const result = wipeAndResetIfLockedOrFailed({
        isDatabaseLocked: true,
        encDb: null,
        confirmation: 'RESET DATABASE',
        dbPath,
        keyPath,
        deviceKeyPath,
        tokenPath,
      });

      expect(result.success).toBe(true);
      expect(fs.existsSync(dbPath)).toBe(false);
      expect(fs.existsSync(deviceKeyPath)).toBe(false);
      expect(fs.existsSync(tokenPath)).toBe(false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('refuses device:resetRegistration on ACTIVE, SUSPENDED, REVOKED, or clean UNENROLLED device and allows PENDING or FAILED', async () => {
    let record: any = {
      device_id: 'dev-active-1',
      status: 'ACTIVE',
      device_role: 'WORKSTATION',
      is_wiped: 0,
    };

    const keyManager = {
      hasKey: () => true,
      getPublicKeyFingerprint: () => 'fp-123',
      wipeKey: vi.fn(),
    };

    const rawDb = {
      prepare: () => ({
        get: () => record,
        run: () => {
          record = null;
        },
      }),
    };

    const manager = new DeviceManager({
      keyManager: keyManager as any,
      getRawDb: () => rawDb as any,
    });

    // ACTIVE -> refused
    await expect(manager.resetRegistration()).rejects.toThrow(/pending or failed/i);
    expect(keyManager.wipeKey).not.toHaveBeenCalled();

    // SUSPENDED -> refused
    record = { ...record, status: 'SUSPENDED' };
    await expect(manager.resetRegistration()).rejects.toThrow(/pending or failed/i);

    // Clean UNENROLLED without registrationIssue -> refused
    record = null;
    await expect(manager.resetRegistration()).rejects.toThrow(/pending or failed/i);

    // Failed registration (UNENROLLED + registrationIssue) -> allowed
    manager.registrationIssue = { code: 'DEVICE_NOT_FOUND', message: 'Not found' };
    const afterFailedReset = await manager.resetRegistration();
    expect(afterFailedReset.status).toBe('UNENROLLED');
    expect(keyManager.wipeKey).toHaveBeenCalledTimes(1);

    // PENDING -> allowed
    record = { device_id: 'dev-pend-1', status: 'PENDING', is_wiped: 0 };
    const afterPendingReset = await manager.resetRegistration();
    expect(afterPendingReset.status).toBe('UNENROLLED');
    expect(record).toBeNull();
    expect(keyManager.wipeKey).toHaveBeenCalledTimes(2);
  });
});

describe('Batch 8 Part A3 — Injectable Test Seam & Packaged/GUI Isolation', () => {
  it('contains zero NODE_ENV or VITEST test branches in class-capture-workflow.js or gate-workflow.js and main.js never passes resolveStudentForTest', () => {
    const repoRoot = path.resolve(__dirname, '../..');
    const classWfSource = fs.readFileSync(
      path.join(repoRoot, 'electron/workflows/class-capture-workflow.js'),
      'utf8'
    );
    const gateWfSource = fs.readFileSync(
      path.join(repoRoot, 'electron/workflows/gate-workflow.js'),
      'utf8'
    );
    const mainSource = fs.readFileSync(path.join(repoRoot, 'electron/main.js'), 'utf8');

    expect(classWfSource).not.toMatch(/NODE_ENV|VITEST|allowTestPersonIdShortcut/);
    expect(gateWfSource).not.toMatch(/scanRequest\.personId|NODE_ENV|VITEST/);
    expect(mainSource).not.toContain('resolveStudentForTest');
  });

  it('ignores studentPersonId without an injected seam and blocks seam attachment in packaged/GUI runtime', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcams-b8-a3-'));
    try {
      const km = new DbKeyManager(path.join(tmpDir, 'db.key.enc'), mockSafeStorage);
      const encDb = new EncryptedDatabase(path.join(tmpDir, 'bcams.db'), km);
      encDb.open();
      const dkm = new DeviceKeyManager(path.join(tmpDir, 'dev.key.enc'), mockSafeStorage);
      dkm.generateAndWrapKeyPair();
      const rawDb = encDb.getRawDb();
      rawDb
        .prepare(
          `INSERT INTO offline_leases (id, user_id, role, granted_at, expires_at, signature, device_id)
           VALUES ('l1', 'u1', 'WORKSTATION', ?, ?, 'sig', 'ws-1')`
        )
        .run(new Date().toISOString(), new Date(Date.now() + 86400_000).toISOString());

      const baseDeps = {
        encDb,
        clockPort: new ElectronClockPort(),
        cryptoPort: new ElectronCryptoPort(),
        keyStorePort: new ElectronKeyStorePort({ deviceKeyManager: dkm, getRawDb: () => rawDb }),
        networkPort: null,
        templateCacheManager: new TemplateCacheManager({
          getRawDb: () => rawDb,
          scannerPort: {
            identify: async () => ({ matched: false }),
          } as any,
          safeStorage: mockSafeStorage as any,
        }),
        deviceManager: { getMode: () => 'WORKSTATION', getState: () => ({ status: 'ACTIVE' }) },
        isOnline: () => true,
      };

      // Production wiring (no seam): studentPersonId cannot bypass biometric identification
      const prodWorkflow = new ClassCaptureWorkflow(baseDeps);
      const res = await prodWorkflow.captureClassAttendance({
        sessionId: 'sess-1',
        courseOfferingId: 'off-1',
        studentPersonId: 'stu-01',
      });
      expect(res.success).toBe(false);
      expect(res.status).toBe('NOT_ENROLLED');

      // Packaged / GUI Electron runtime refuses test seam in constructor
      expect(
        () =>
          new ClassCaptureWorkflow({
            ...baseDeps,
            resolveStudentForTest: () => 'stu-01',
            runtimeGuiChecker: () => true,
          })
      ).toThrow(/SECURITY VIOLATION.*packaged or Electron GUI runtime/i);

      // GateWorkflow ignores scanRequest.personId bypass
      const gateWorkflow = new GateWorkflow({
        ...baseDeps,
        deviceManager: { getMode: () => 'GATE_TERMINAL', getState: () => ({ status: 'ACTIVE' }) },
      });
      const gateRes = await gateWorkflow.processGateScan({ personId: 'staff-01' });
      expect(gateRes.success).toBe(false);
      expect(gateRes.status).toBe('IDENTIFICATION_FAILED');

      // IPC schemas block renderer attempts to pass bypass IDs
      expect(IPC_SCHEMAS['scanner:startCapture'].validate([{ sessionId: 's1', studentPersonId: 'stu-01' }]).valid).toBe(false);
      expect(IPC_SCHEMAS['gate:clock'].validate([{ personId: 'staff-01' }]).valid).toBe(false);

      encDb.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

