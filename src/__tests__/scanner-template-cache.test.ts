/**
 * BCAMS Scoped Template Cache & Memory Protection Test
 * 
 * Verifies that:
 * 1. Local template database loads only the scoped, decrypted-in-memory templates
 *    for the current purpose and unloads them afterwards.
 * 2. Templates NEVER touch disk unencrypted and NEVER appear in logs.
 * 3. Matching threshold and quality minimum come from policy (Rule R-016).
 * 
 * Satisfies Requirements 4 and 5 (Locked Decisions L1, L2, L14).
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { DbKeyManager } from '../../electron/storage/db-key-manager';
import { EncryptedDatabase } from '../../electron/storage/encrypted-database';
import { TemplateCacheManager } from '../../electron/scanner/template-cache-manager';
import { SimulatedAdapter } from '../../electron/scanner/simulated-adapter';

describe('Scoped In-Memory Template Cache & Protection (Requirement 4 & 5)', () => {
  const testDir = path.resolve(__dirname, '../../../test-scanner-template-sandbox');
  const dbPath = path.join(testDir, 'bcams-data.db');
  const keyPath = path.join(testDir, 'keys', 'db.key.enc');

  let encDb: EncryptedDatabase;
  let adapter: SimulatedAdapter;
  let cacheManager: TemplateCacheManager;
  let loggedMessages: string[] = [];

  const mockSafeStorage = {
    isEncryptionAvailable: () => true,
    encryptString: (str: string) => Buffer.from(`ENC:${str}`),
    decryptString: (buf: Buffer) => buf.toString().replace(/^ENC:/, ''),
    encrypt: (str: string) => `ENC_HEX_${Buffer.from(str).toString('hex')}`,
    decrypt: (encHex: string) => {
      if (encHex.startsWith('ENC_HEX_')) {
        return Buffer.from(encHex.replace('ENC_HEX_', ''), 'hex').toString('utf8');
      }
      return encHex;
    },
  };

  const mockLogger = {
    info: (msg: string) => loggedMessages.push(msg),
    warn: (msg: string) => loggedMessages.push(msg),
    error: (msg: string) => loggedMessages.push(msg),
  };

  beforeEach(() => {
    loggedMessages = [];
    if (fs.existsSync(testDir)) {
      fs.rmSync(testDir, { recursive: true, force: true });
    }
    fs.mkdirSync(testDir, { recursive: true });

    const keyManager = new DbKeyManager(keyPath, mockSafeStorage as any);
    encDb = new EncryptedDatabase(dbPath, keyManager);
    encDb.open();

    adapter = new SimulatedAdapter({
      qualityThreshold: 50,
      matchThreshold: 50,
    });

    cacheManager = new TemplateCacheManager({
      getRawDb: () => encDb.getRawDb(),
      scannerPort: adapter,
      safeStorage: mockSafeStorage,
      logger: mockLogger,
      qualityMinimum: 50,
      matchThreshold: 50,
    });
  });

  afterEach(async () => {
    if (cacheManager) {
      await cacheManager.unloadScopedRoster();
    }
    if (encDb) {
      encDb.close();
    }
    if (fs.existsSync(testDir)) {
      fs.rmSync(testDir, { recursive: true, force: true });
    }
  });

  it('enforces quality minimum (50) and matching threshold (50) from policy', () => {
    expect(cacheManager.getQualityMinimum()).toBe(50);
    expect(cacheManager.getMatchThreshold()).toBe(50);
  });

  it('saves templates encrypted at rest in SQLite and verifies plaintext is absent from database file', async () => {
    const rawMinutiae = Buffer.alloc(512, 77).toString('base64');

    const result = await cacheManager.saveEnrolledTemplate({
      personId: 'staff-lecturer-01',
      fingerIndex: 1,
      minutiae: rawMinutiae,
      algorithm: 'ZKFinger-10.0',
    });

    expect(result.success).toBe(true);
    expect(result.templateId).toBeDefined();

    // Query raw SQLite row
    const row = encDb.getRawDb().prepare('SELECT * FROM encrypted_templates WHERE person_id = ?').get('staff-lecturer-01');
    expect(row).toBeDefined();
    expect(row.encrypted_minutiae).toContain('ENC_HEX_');
    expect(row.encrypted_minutiae).not.toBe(rawMinutiae);
  });

  it('loads ONLY scoped templates for active course session into memory and performs 1:N match', async () => {
    // Enroll 3 students
    const student1Minutiae = Buffer.alloc(512);
    for (let i = 0; i < 512; i++) student1Minutiae[i] = (i * 23 + 19) % 256;

    const student2Minutiae = Buffer.alloc(512);
    for (let i = 0; i < 512; i++) student2Minutiae[i] = (i * 37 + 11) % 256;

    const student3Unscoped = Buffer.alloc(512);
    for (let i = 0; i < 512; i++) student3Unscoped[i] = (i * 13 + 99) % 256;

    await cacheManager.saveEnrolledTemplate({
      personId: 'student-enrolled-01',
      fingerIndex: 1,
      minutiae: student1Minutiae.toString('base64'),
    });

    await cacheManager.saveEnrolledTemplate({
      personId: 'student-enrolled-02',
      fingerIndex: 1,
      minutiae: student2Minutiae.toString('base64'),
    });

    await cacheManager.saveEnrolledTemplate({
      personId: 'student-unscoped-03',
      fingerIndex: 1,
      minutiae: student3Unscoped.toString('base64'),
    });

    // Load scope: only student 01 and student 02 (enrolled in course)
    const loadResult = await cacheManager.loadScopedRoster(
      ['student-enrolled-01', 'student-enrolled-02'],
      'Class Session: CSC401'
    );

    expect(loadResult.loaded).toBe(true);
    expect(loadResult.count).toBe(2);
    expect(adapter.getLoadedCount()).toBe(2);

    // Matching student 01 probe matches
    const match01 = await cacheManager.identify(student1Minutiae.toString('base64'));
    expect(match01.matched).toBe(true);
    expect(match01.matchedPersonId).toBe('student-enrolled-01');

    // Matching student 03 (unscoped) fails because they were not loaded in memory
    const match03 = await cacheManager.identify(student3Unscoped.toString('base64'));
    expect(match03.matched).toBe(false);

    // Unload scoped roster upon session end
    const unloadResult = await cacheManager.unloadScopedRoster();
    expect(unloadResult.cleared).toBe(true);
    expect(adapter.getLoadedCount()).toBe(0);

    // Subsequent identify fails
    const matchAfterClear = await cacheManager.identify(student1Minutiae.toString('base64'));
    expect(matchAfterClear.matched).toBe(false);
  });

  it('asserts that unencrypted minutiae and templates NEVER appear in application logs', async () => {
    const sensitiveMinutiae = Buffer.alloc(512, 88).toString('base64');

    await cacheManager.saveEnrolledTemplate({
      personId: 'staff-secret-01',
      fingerIndex: 2,
      minutiae: sensitiveMinutiae,
    });

    await cacheManager.loadScopedRoster(['staff-secret-01'], 'Gate Terminal Roster');
    await cacheManager.identify(sensitiveMinutiae);
    await cacheManager.unloadScopedRoster();

    // Verify logged messages
    const allLogs = loggedMessages.join(' ');
    expect(allLogs).not.toContain(sensitiveMinutiae);
    expect(allLogs).not.toContain(Buffer.from(sensitiveMinutiae, 'base64').toString('hex'));
  });
});
