/**
 * Storage Hardening & Integrity Proof (Requirements 10, 11, 13)
 *
 * Verifies:
 * 1. Wrong key or failed unwrap surfaces DatabaseLockedError; never quarantines or regenerates key (Item 10).
 * 2. Only genuine file corruption triggers auto-quarantine.
 * 3. SqliteStorageAdapter transaction mutex serializes concurrent writes, giving gapless unique sequences (Item 11).
 * 4. WAL and userData plaintext scan proves zero plaintext data and zero unencrypted keys on disk (Item 13).
 * 5. Argon2id OWASP tier parameters (64 MiB, 3 iterations) and monotonic lockout (Item 13).
 * 6. Migration runner refuses newer-than-app schema (Item 13).
 * 7. Emergency export uses PBKDF2 600,000 iterations AES-256-GCM and import restores events (Item 13).
 * 8. Hash chain re-baseline protocol restores chain state after DB loss (Item 13).
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import { EncryptedDatabase, DatabaseLockedError } from '../../electron/storage/encrypted-database';
import { DbKeyManager } from '../../electron/storage/db-key-manager';
import { SqliteStorageAdapter } from '../../electron/storage/sqlite-storage-adapter';
import { runMigrations } from '../../electron/storage/migrations';
import {
  DEFAULT_ARGON2_PARAMS,
  hashOfflinePassword,
  verifyOfflinePassword,
  computeFailedAttemptState,
  checkAccountLock,
} from '../../electron/storage/credential-verifier';
import {
  saveEvent,
  getHashChainState,
  updateHashChainState,
  rebaselineHashChain,
} from '../../electron/storage/repositories/outbox.repository';

describe('Storage Hardening, Locking, Concurrency & Security Proof (C2.R1)', () => {
  const testDir = path.resolve(__dirname, '../../../test-storage-hardening-sandbox');
  const dbPath = path.join(testDir, 'bcams-hardened.db');
  const keyPath = path.join(testDir, 'keys', 'db.key.enc');

  const mockSafeStorage = {
    isEncryptionAvailable: () => true,
    encryptString: (str: string) => Buffer.from(`SAFE_ENC:${str}`, 'utf8'),
    decryptString: (buf: Buffer) => {
      const raw = buf.toString('utf8');
      if (!raw.startsWith('SAFE_ENC:')) {
        throw new Error('OS Keychain decrypt failed: invalid ciphertext');
      }
      return raw.replace(/^SAFE_ENC:/, '');
    },
  };

  beforeEach(() => {
    if (fs.existsSync(testDir)) {
      fs.rmSync(testDir, { recursive: true, force: true });
    }
    fs.mkdirSync(testDir, { recursive: true });
  });

  afterEach(() => {
    if (fs.existsSync(testDir)) {
      fs.rmSync(testDir, { recursive: true, force: true });
    }
  });

  it('surfaces DatabaseLockedError on failed safeStorage unwrap and never regenerates key or quarantines DB (Item 10)', () => {
    // 1. Initial valid setup
    const validKeyManager = new DbKeyManager(keyPath, mockSafeStorage as any);
    const validDb = new EncryptedDatabase(dbPath, validKeyManager);
    validDb.open();
    validDb.close();

    const initialKeyFileBytes = fs.readFileSync(keyPath);
    const initialDbFileBytes = fs.readFileSync(dbPath);

    // 2. Simulate OS Keychain locked: decryptString fails
    const lockedSafeStorage = {
      isEncryptionAvailable: () => true,
      encryptString: () => { throw new Error('Keychain locked'); },
      decryptString: () => { throw new Error('OS Keychain access denied: database locked'); },
    };

    const failingKeyManager = new DbKeyManager(keyPath, lockedSafeStorage as any);
    const lockedDb = new EncryptedDatabase(dbPath, failingKeyManager);

    // Opening must throw DatabaseLockedError
    try {
      lockedDb.open();
      expect.fail('Should have thrown DatabaseLockedError');
    } catch (err: any) {
      expect(err.name).toBe('DatabaseLockedError');
      expect(err.code).toBe('DATABASE_LOCKED');
      expect(err.message).toContain('OS Keychain access denied');
    }

    // Assert key file was NOT overwritten or regenerated
    const afterKeyFileBytes = fs.readFileSync(keyPath);
    expect(Buffer.compare(initialKeyFileBytes, afterKeyFileBytes)).toBe(0);

    // Assert DB file was NOT quarantined
    expect(fs.existsSync(dbPath)).toBe(true);
    const corruptedDir = path.join(testDir, 'corrupted');
    expect(fs.existsSync(corruptedDir)).toBe(false);
  });

  it('surfaces DatabaseLockedError on wrong key and never quarantines database (Item 10)', () => {
    // 1. Create valid encrypted database with Key A
    const keyManagerA = new DbKeyManager(keyPath, mockSafeStorage as any);
    const dbA = new EncryptedDatabase(dbPath, keyManagerA);
    dbA.open();
    dbA.close();

    // 2. Attempt to open DB with Key B (wrong key)
    const wrongKey = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    const wrongKeyManager = {
      getOrCreateKey: () => wrongKey,
      keyFilePath: keyPath,
    };

    const wrongDb = new EncryptedDatabase(dbPath, wrongKeyManager as any);
    try {
      wrongDb.open();
      expect.fail('Should have thrown DatabaseLockedError');
    } catch (err: any) {
      expect(err.name).toBe('DatabaseLockedError');
      expect(err.code).toBe('DATABASE_LOCKED');
    }

    // Assert database was NOT quarantined
    expect(fs.existsSync(dbPath)).toBe(true);
    const corruptedDir = path.join(testDir, 'corrupted');
    expect(fs.existsSync(corruptedDir)).toBe(false);
  });

  it('quarantines database only when header or file is genuinely corrupted (Item 10)', () => {
    // 1. Initial valid DB
    const keyManager = new DbKeyManager(keyPath, mockSafeStorage as any);
    const validDb = new EncryptedDatabase(dbPath, keyManager);
    validDb.open();
    validDb.close();

    // 2. Corrupt file by writing corrupted garbage header
    fs.writeFileSync(dbPath, 'CORRUPTED_GARBAGE_PAYLOAD_DESTROYED_HEADER_BYTES');

    // 3. Opening with autoQuarantine should quarantine the corrupted file and create a fresh DB
    const recoveringDb = new EncryptedDatabase(dbPath, keyManager, { autoQuarantine: true });
    recoveringDb.open();

    const corruptedDir = path.join(testDir, 'corrupted');
    expect(fs.existsSync(corruptedDir)).toBe(true);
    const quarantinedFiles = fs.readdirSync(corruptedDir);
    expect(quarantinedFiles.length).toBe(1);

    // Recovering DB is fresh and healthy
    expect(recoveringDb.getRawDb().pragma('quick_check', { simple: true })).toBe('ok');
    recoveringDb.close();
  });

  it('serializes concurrent transactions via mutex giving gapless unique sequences (Item 11)', async () => {
    const keyManager = new DbKeyManager(keyPath, mockSafeStorage as any);
    const encDb = new EncryptedDatabase(dbPath, keyManager);
    encDb.open();

    const adapter = new SqliteStorageAdapter(encDb);
    const rawDb = encDb.getRawDb();
    const deviceId = 'DEV-CONCURRENCY-TEST-01';

    // Dispatch 50 concurrent transactions in parallel
    const PARALLEL_COUNT = 50;
    const tasks = Array.from({ length: PARALLEL_COUNT }, (_, index) => {
      return adapter.transaction(async () => {
        // Read current chain state
        const currentChain = getHashChainState(rawDb, deviceId);
        const nextSeq = (currentChain?.last_sequence_number || 0) + 1;
        const prevHash = currentChain?.last_hash || '0'.repeat(64);

        const currentHash = crypto.createHash('sha256').update(`event-${nextSeq}-${prevHash}`).digest('hex');

        // Insert outbox event
        saveEvent(rawDb, {
          id: `evt-concurrent-${index}-${nextSeq}`,
          sequence_number: nextSeq,
          event_type: 'ATTENDANCE_CAPTURE',
          aggregate_id: 'session-1',
          payload: { taskIndex: index, seq: nextSeq },
          previous_hash: prevHash,
          hash: currentHash,
          signature: `sig-${nextSeq}`,
          state: 'pending',
        });

        // Update chain state
        updateHashChainState(rawDb, deviceId, nextSeq, currentHash);

        return nextSeq;
      });
    });

    const results = await Promise.all(tasks);

    // All 50 completed
    expect(results).toHaveLength(PARALLEL_COUNT);

    // Verify sequences in outbox_events are strictly 1..50 gapless and unique
    const rows = rawDb.prepare('SELECT sequence_number, previous_hash, hash FROM outbox_events ORDER BY sequence_number ASC').all() as any[];
    expect(rows).toHaveLength(PARALLEL_COUNT);

    for (let i = 0; i < PARALLEL_COUNT; i++) {
      expect(rows[i].sequence_number).toBe(i + 1);
      if (i > 0) {
        expect(rows[i].previous_hash).toBe(rows[i - 1].hash);
      }
    }

    const finalChain = getHashChainState(rawDb, deviceId);
    expect(finalChain?.last_sequence_number).toBe(PARALLEL_COUNT);

    encDb.close();
  });

  it('proves WAL and userData contain zero plaintext sensitive data and zero unencrypted keys (Item 13)', () => {
    const keyManager = new DbKeyManager(keyPath, mockSafeStorage as any);
    const keyHex = keyManager.getOrCreateKey();

    const encDb = new EncryptedDatabase(dbPath, keyManager);
    encDb.open();
    const rawDb = encDb.getRawDb();

    // Insert high-sensitivity tokens, passwords, and biometrics
    const SENSITIVE_TOKEN = 'SUPER_SECRET_AUTHENTICATION_BEARER_TOKEN_999888';
    const SENSITIVE_PAYLOAD = 'PERSON_BIOMETRIC_ISO_MINUTIAE_TEMPLATE_DATA_XYZ';

    rawDb.prepare(`
      INSERT INTO scoped_reference_data (collection_name, item_id, data, version, updated_at)
      VALUES (?, ?, ?, ?, ?)
    `).run('credentials', 'usr-secret', JSON.stringify({ token: SENSITIVE_TOKEN, biometrics: SENSITIVE_PAYLOAD }), 1, new Date().toISOString());

    // Flush WAL checkpoint to write pages to both WAL and DB
    rawDb.pragma('wal_checkpoint(PASSIVE)');
    encDb.close();

    // Scan all files in testDir (simulating userData)
    function scanDir(dir: string): string[] {
      let results: string[] = [];
      const list = fs.readdirSync(dir);
      for (const file of list) {
        const full = path.join(dir, file);
        const stat = fs.statSync(full);
        if (stat.isDirectory()) {
          results = results.concat(scanDir(full));
        } else {
          results.push(full);
        }
      }
      return results;
    }

    const allFiles = scanDir(testDir);
    expect(allFiles.length).toBeGreaterThan(0);

    for (const filePath of allFiles) {
      const content = fs.readFileSync(filePath);

      // 1. Zero plaintext sensitive tokens or biometric data
      expect(content.includes(Buffer.from(SENSITIVE_TOKEN))).toBe(false);
      expect(content.includes(Buffer.from(SENSITIVE_PAYLOAD))).toBe(false);

      // 2. Zero raw 256-bit unencrypted hex key in any file
      if (filePath !== keyPath) {
        expect(content.includes(Buffer.from(keyHex))).toBe(false);
      } else {
        // Key file must ONLY contain safeStorage binary ciphertext, never raw 64-char keyHex
        expect(content.includes(Buffer.from(keyHex))).toBe(false);
      }
    }
  });

  it('proves Argon2id runs with OWASP tier parameters (64 MiB, 3 iterations) and monotonic lockout (Item 13)', async () => {
    // Assert OWASP default parameters
    expect(DEFAULT_ARGON2_PARAMS.iterations).toBe(3);
    expect(DEFAULT_ARGON2_PARAMS.memorySize).toBe(65536);
    expect(DEFAULT_ARGON2_PARAMS.parallelism).toBe(1);

    const password = 'CorrectHorseBatteryStaple#2026';
    const phcString = await hashOfflinePassword(password);

    // PHC string reflects m=65536,t=3,p=1
    expect(phcString).toContain('m=65536');
    expect(phcString).toContain('t=3');
    expect(phcString).toContain('p=1');

    // Verification succeeds
    const isValid = await verifyOfflinePassword(password, phcString);
    expect(isValid).toBe(true);

    const isBad = await verifyOfflinePassword('WrongPassword', phcString);
    expect(isBad).toBe(false);

    // Test lockout accumulation
    let attempts = 0;
    let lockState = { failedAttempts: 0, lockedUntil: null as string | null };
    for (let i = 1; i <= 5; i++) {
      lockState = computeFailedAttemptState(attempts);
      attempts = lockState.failedAttempts;
    }

    expect(lockState.failedAttempts).toBe(5);
    expect(lockState.lockedUntil).not.toBeNull();

    const lockCheck = checkAccountLock({ failed_attempts: 5, locked_until: lockState.lockedUntil });
    expect(lockCheck.isLocked).toBe(true);
    expect(lockCheck.remainingMs).toBeGreaterThan(0);
  });

  it('refuses to run migrations on newer-than-app schema version (Item 13)', () => {
    const keyManager = new DbKeyManager(keyPath, mockSafeStorage as any);
    const encDb = new EncryptedDatabase(dbPath, keyManager);
    encDb.open();
    const rawDb = encDb.getRawDb();

    // Pretend a future version 999 applied migrations
    rawDb.prepare("INSERT INTO schema_migrations (version, description, applied_at) VALUES (999, 'Future migration', ?)")
      .run(new Date().toISOString());

    expect(() => runMigrations(rawDb, dbPath)).toThrow(/newer than application supported version/);
    encDb.close();
  });

  it('exports unsynced events with PBKDF2 600,000 iterations AES-256-GCM and imports them cleanly (Item 13)', () => {
    const keyManager = new DbKeyManager(keyPath, mockSafeStorage as any);
    const encDb = new EncryptedDatabase(dbPath, keyManager);
    encDb.open();
    const rawDb = encDb.getRawDb();

    // Insert 5 unsynced outbox events
    for (let i = 1; i <= 5; i++) {
      saveEvent(rawDb, {
        id: `export-evt-${i}`,
        sequence_number: i,
        event_type: 'CLOCK_IN',
        aggregate_id: 'gate-1',
        payload: { staffId: `stf-${i}` },
        previous_hash: '0'.repeat(64),
        hash: `hash-${i}`,
        signature: `sig-${i}`,
        state: 'pending',
      });
    }

    const exportFilePath = path.join(testDir, 'emergency-export.bcams-enc');
    const passkey = 'EmergencyAdminPasskey!#2026';

    const exportRes = encDb.exportUnsyncedEventsEncrypted(exportFilePath, passkey);
    expect(exportRes.exportedCount).toBe(5);
    expect(fs.existsSync(exportFilePath)).toBe(true);

    // Inspect container JSON to verify PBKDF2 parameters
    const container = JSON.parse(fs.readFileSync(exportFilePath, 'utf8'));
    expect(container.format).toBe('BCAMS-ENCRYPTED-EXPORT-V1');
    expect(container.algorithm).toBe('aes-256-gcm');
    expect(container.kdf).toBe('pbkdf2-sha256');
    expect(container.iterations).toBe(600000); // 600,000 iterations
    expect(container.salt).toMatch(/^[0-9a-f]{32}$/);
    expect(container.iv).toMatch(/^[0-9a-f]{24}$/);
    expect(container.tag).toMatch(/^[0-9a-f]{32}$/);

    // Delete events from outbox to test import recovery
    rawDb.prepare('DELETE FROM outbox_events').run();
    expect(rawDb.prepare('SELECT count(*) as cnt FROM outbox_events').get()).toEqual({ cnt: 0 });

    // Import events
    const importRes = encDb.importUnsyncedEventsEncrypted(exportFilePath, passkey);
    expect(importRes.importedCount).toBe(5);

    // Verify events restored
    const restoredCount = rawDb.prepare('SELECT count(*) as cnt FROM outbox_events').get() as { cnt: number };
    expect(restoredCount.cnt).toBe(5);

    encDb.close();
  });

  it('re-baselines hash chain after DB loss (Item 13)', () => {
    const keyManager = new DbKeyManager(keyPath, mockSafeStorage as any);
    const encDb = new EncryptedDatabase(dbPath, keyManager);
    encDb.open();
    const rawDb = encDb.getRawDb();

    const deviceId = 'DEV-REBASELINE-01';

    // Simulate central server reporting last acknowledged sequence 250 and hash
    const serverLastSeq = 250;
    const serverLastHash = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

    rebaselineHashChain(rawDb, deviceId, serverLastSeq, serverLastHash);

    const chain = getHashChainState(rawDb, deviceId);
    expect(chain).not.toBeNull();
    expect(chain?.last_sequence_number).toBe(250);
    expect(chain?.last_hash).toBe(serverLastHash);

    encDb.close();
  });
});
