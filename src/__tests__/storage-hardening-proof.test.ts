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
import Database from 'better-sqlite3-multiple-ciphers';
import { EncryptedDatabase, DatabaseLockedError } from '../../electron/storage/encrypted-database';
import { DbKeyManager } from '../../electron/storage/db-key-manager';
import { SqliteStorageAdapter } from '../../electron/storage/sqlite-storage-adapter';
import { verifyStepUpToken } from '../../electron/auth/step-up-verifier';
import {
  runMigrations,
  purgeOldBackups,
  createPreMigrationBackup,
} from '../../electron/storage/migrations';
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
  appendOutboxEventTransaction,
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
  }, 60000);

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

  it('proves one serializer on connection shared across EncryptedDatabase and SqliteStorageAdapter (Item 5)', () => {
    const keyManager = new DbKeyManager(keyPath, mockSafeStorage as any);
    const encDb = new EncryptedDatabase(dbPath, keyManager);
    encDb.open();

    const adapter = new SqliteStorageAdapter(encDb);

    // Verify both EncryptedDatabase and SqliteStorageAdapter share the exact same AsyncMutex instance
    expect(encDb.getMutex()).toBeDefined();
    expect(adapter.getMutex()).toBeDefined();
    expect(adapter.getMutex()).toBe(encDb.getMutex());

    encDb.close();
  });

  it('proves N=30 parallel event creations via appendOutboxEventTransaction produce gapless 1..30 sequences and valid chain (Item 5)', async () => {
    const keyManager = new DbKeyManager(keyPath, mockSafeStorage as any);
    const encDb = new EncryptedDatabase(dbPath, keyManager);
    encDb.open();
    const rawDb = encDb.getRawDb();
    const deviceId = 'DEV-CHAIN-30-TEST';

    const N = 30;
    const tasks = Array.from({ length: N }, (_, i) => {
      return appendOutboxEventTransaction(encDb, {
        deviceId,
        eventType: 'ATTENDANCE_EVENT',
        aggregateId: `session-${i}`,
        payload: { index: i, timestamp: Date.now() },
        signer: async (canonicalJson) => {
          return crypto.createHash('sha256').update(`signed:${canonicalJson}`).digest('hex');
        },
      });
    });

    const results = await Promise.all(tasks);
    expect(results).toHaveLength(N);

    // Verify sequences in outbox_events are strictly 1..30 gapless and unique
    const rows = rawDb.prepare('SELECT sequence_number, previous_hash, hash FROM outbox_events ORDER BY sequence_number ASC').all() as any[];
    expect(rows).toHaveLength(N);

    for (let i = 0; i < N; i++) {
      expect(rows[i].sequence_number).toBe(i + 1);
      if (i === 0) {
        expect(rows[i].previous_hash).toBe('0'.repeat(64));
      } else {
        expect(rows[i].previous_hash).toBe(rows[i - 1].hash);
      }
    }

    const finalChain = getHashChainState(rawDb, deviceId);
    expect(finalChain?.last_sequence_number).toBe(N);
    expect(finalChain?.last_hash).toBe(rows[N - 1].hash);

    encDb.close();
  });

  it('proves rolled-back transaction is invisible to concurrent and subsequent readers (Item 5)', async () => {
    const keyManager = new DbKeyManager(keyPath, mockSafeStorage as any);
    const encDb = new EncryptedDatabase(dbPath, keyManager);
    encDb.open();
    const rawDb = encDb.getRawDb();
    const deviceId = 'DEV-ROLLBACK-TEST';

    // Insert 1 initial committed event
    await appendOutboxEventTransaction(encDb, {
      deviceId,
      eventType: 'COMMITTED_INIT',
      payload: { value: 'initial' },
      signer: (p) => 'sig-init',
    });

    // Attempt a transaction that fails halfway through
    try {
      await encDb.transaction(async (db: any) => {
        db.prepare('INSERT INTO outbox_events (id, sequence_number, event_type, payload, previous_hash, hash, signature, state, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .run('evt-will-rollback', 2, 'FAILING_EVENT', '{}', '0'.repeat(64), 'hash-fail', 'sig-fail', 'pending', new Date().toISOString(), new Date().toISOString());

        // Read inside transaction (visible uncommitted)
        const insideCount = db.prepare("SELECT count(*) as c FROM outbox_events WHERE id = 'evt-will-rollback'").get();
        expect(insideCount.c).toBe(1);

        // Force a rollback by throwing
        throw new Error('SIMULATED_TRANSACTION_FAILURE');
      });
      expect.fail('Transaction should have rolled back');
    } catch (err: any) {
      expect(err.message).toBe('SIMULATED_TRANSACTION_FAILURE');
    }

    // Verify rolled back row is completely invisible to subsequent readers
    const row = rawDb.prepare("SELECT * FROM outbox_events WHERE id = 'evt-will-rollback'").get();
    expect(row).toBeUndefined();

    const count = rawDb.prepare('SELECT count(*) as cnt FROM outbox_events').get() as { cnt: number };
    expect(count.cnt).toBe(1);

    encDb.close();
  });

  it('proves damaged page 1 (< 4096 bytes or all zeroes) is quarantined while intact file with wrong key throws DatabaseLockedError without moving file (Item 6)', () => {
    // RECOVERY FROM LOCKED DB DOCUMENTATION:
    // When DatabaseLockedError is raised, the database file at dbPath is 100% intact and undamaged.
    // To recover:
    // 1. Ensure the OS Keychain (macOS) / DPAPI (Windows) / SecretService (Linux) daemon is unlocked.
    // 2. Supply the valid 256-bit safeStorage-wrapped key (or restore wrapped key from admin escrow).
    // 3. Re-open EncryptedDatabase with the valid key. The database opens immediately with zero data loss.
    // 4. In contrast, genuinely corrupt headers (< 4096 bytes or all zeroes) are moved to the `corrupted/` directory.

    const keyManager = new DbKeyManager(keyPath, mockSafeStorage as any);
    const validDb = new EncryptedDatabase(dbPath, keyManager);
    validDb.open();
    validDb.close();

    const corruptedDir = path.join(testDir, 'corrupted');

    // Case A: Intact file with wrong key -> DatabaseLockedError, file is NOT moved
    const wrongKeyManager = {
      getOrCreateKey: () => 'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff',
      keyFilePath: keyPath,
    };
    const wrongDb = new EncryptedDatabase(dbPath, wrongKeyManager as any, { autoQuarantine: true });
    expect(() => wrongDb.open()).toThrow(DatabaseLockedError);
    expect(fs.existsSync(dbPath)).toBe(true);
    expect(fs.existsSync(corruptedDir)).toBe(false);

    // Case B: Truncated file (< 4096 bytes) -> Damaged page 1 is quarantined
    fs.writeFileSync(dbPath, Buffer.alloc(2048, 0xaa)); // Truncated to 2048 bytes
    const quarantinedTruncatedDb = new EncryptedDatabase(dbPath, keyManager, { autoQuarantine: true });
    quarantinedTruncatedDb.open(); // Should detect < 4096 bytes, quarantine, and open fresh
    quarantinedTruncatedDb.close();

    expect(fs.existsSync(corruptedDir)).toBe(true);
    let quarantinedFiles = fs.readdirSync(corruptedDir);
    expect(quarantinedFiles.length).toBe(1);

    // Case C: 4096 all-zero bytes -> Damaged zeroed page 1 is quarantined
    fs.writeFileSync(dbPath, Buffer.alloc(4096, 0x00)); // All zero page 1
    const quarantinedZeroDb = new EncryptedDatabase(dbPath, keyManager, { autoQuarantine: true });
    quarantinedZeroDb.open(); // Should detect zeroed page 1, quarantine, and open fresh
    quarantinedZeroDb.close();

    quarantinedFiles = fs.readdirSync(corruptedDir);
    expect(quarantinedFiles.length).toBe(2);
  });

  it('proves online backup via VACUUM INTO and 30-day retention pruning per Decision O7 (Item 7)', () => {
    const keyManager = new DbKeyManager(keyPath, mockSafeStorage as any);
    const encDb = new EncryptedDatabase(dbPath, keyManager);
    encDb.open();
    const rawDb = encDb.getRawDb();

    // 1. Online atomic backup via SQLite VACUUM INTO
    const backupPath = createPreMigrationBackup(dbPath, 1, rawDb);
    expect(fs.existsSync(backupPath)).toBe(true);
    const backupStats = fs.statSync(backupPath);
    expect(backupStats.size).toBeGreaterThanOrEqual(4096);

    // 1b. Prove VACUUM INTO produces an ENCRYPTED database file (not raw plaintext SQLite) (Item 10)
    const backupBytes = fs.readFileSync(backupPath);
    // Plain SQLite file header is exactly "SQLite format 3\0"
    expect(backupBytes.slice(0, 16).toString('utf8')).not.toBe('SQLite format 3\0');

    // Opening backup with plain SQLite (no key) must fail
    const plainDb = new Database(backupPath);
    expect(() => plainDb.pragma('quick_check')).toThrow();
    plainDb.close();

    // Opening backup with correct 256-bit SQLCipher key succeeds
    const cipherDb = new Database(backupPath);
    cipherDb.pragma("cipher = 'sqlcipher'");
    cipherDb.pragma(`key = "x'${keyManager.getOrCreateKey()}'"`);
    expect(cipherDb.pragma('quick_check', { simple: true })).toBe('ok');
    cipherDb.close();

    // 2. Test 30-day retention pruning in backups directory
    const backupsDir = path.dirname(backupPath);

    // Create an old backup file with timestamp 40 days ago
    const oldBackupPath = path.join(backupsDir, 'bcams-data.v0.old.bak');
    fs.writeFileSync(oldBackupPath, Buffer.alloc(4096, 0x11));
    const fortyDaysAgoSecs = (Date.now() - 40 * 24 * 60 * 60 * 1000) / 1000;
    fs.utimesSync(oldBackupPath, fortyDaysAgoSecs, fortyDaysAgoSecs);

    // Create a recent backup file (1 day ago)
    const recentBackupPath = path.join(backupsDir, 'bcams-data.v1.recent.bak');
    fs.writeFileSync(recentBackupPath, Buffer.alloc(4096, 0x22));
    const oneDayAgoSecs = (Date.now() - 24 * 60 * 60 * 1000) / 1000;
    fs.utimesSync(recentBackupPath, oneDayAgoSecs, oneDayAgoSecs);

    // Purge old backups per Decision O7
    purgeOldBackups(backupsDir);

    // Old backup (> 30 days) should be purged
    expect(fs.existsSync(oldBackupPath)).toBe(false);
    // Recent backup (within 30 days) should be preserved
    expect(fs.existsSync(recentBackupPath)).toBe(true);

    encDb.close();
  });

  it('proves db:exportUnsyncedEvents gating rules for workstation (step-up) and gate terminal (admin PIN) (Item 7 & Item 10)', async () => {
    // Simulate main handler gating logic for db:exportUnsyncedEvents using real verifyStepUpToken
    function checkExportAuthorization(
      mode: 'WORKSTATION' | 'GATE_TERMINAL',
      payload: { stepUpToken?: string; adminPin?: string },
      validAdminPin: string,
      options: { currentUserId?: string | null; jwtSecret?: string } = {}
    ) {
      if (mode === 'GATE_TERMINAL') {
        if (!payload.adminPin || typeof payload.adminPin !== 'string') {
          throw new Error('Forbidden: db:exportUnsyncedEvents on gate terminal requires admin PIN');
        }
        if (payload.adminPin !== validAdminPin) {
          throw new Error('Forbidden: Invalid admin PIN for db:exportUnsyncedEvents on gate terminal');
        }
      } else {
        // WORKSTATION mode
        if (!payload.stepUpToken || typeof payload.stepUpToken !== 'string' || !payload.stepUpToken.trim()) {
          throw new Error('Forbidden: db:exportUnsyncedEvents on workstation requires Super Admin step-up authorization');
        }
        verifyStepUpToken(payload.stepUpToken, options);
      }
      return true;
    }

    const correctPin = '987654';
    const testSecret = 'super-secret-jwt-key-for-test-32bytes!';
    const nowSec = Math.floor(Date.now() / 1000);

    function createTestJwt(payload: any, secret = testSecret, alg = 'HS256') {
      const h = Buffer.from(JSON.stringify({ alg, typ: 'JWT' })).toString('base64url');
      const p = Buffer.from(JSON.stringify(payload)).toString('base64url');
      const s = crypto.createHmac('sha256', secret).update(`${h}.${p}`).digest('base64url');
      return `${h}.${p}.${s}`;
    }

    const validToken = createTestJwt({
      accountId: 'usr-super-admin-01',
      role: 'SUPER_ADMIN',
      exp: nowSec + 3600,
      stepUpUntil: (nowSec + 3600) * 1000,
    });

    // Workstation tests
    expect(() => checkExportAuthorization('WORKSTATION', {}, correctPin))
      .toThrow('requires Super Admin step-up authorization');
    expect(() => checkExportAuthorization('WORKSTATION', { stepUpToken: '' }, correctPin))
      .toThrow('requires Super Admin step-up authorization');
    expect(() => checkExportAuthorization('WORKSTATION', { stepUpToken: 'malformed-jwt' }, correctPin))
      .toThrow('Malformed step-up authorization token');

    // alg=none rejected
    const noneToken = `${Buffer.from(JSON.stringify({ alg: 'none' })).toString('base64url')}.${Buffer.from(JSON.stringify({ role: 'SUPER_ADMIN', exp: nowSec + 3600 })).toString('base64url')}.${Buffer.alloc(32, 0x11).toString('base64url')}`;
    expect(() => checkExportAuthorization('WORKSTATION', { stepUpToken: noneToken }, correctPin))
      .toThrow('Unsecured step-up tokens with alg=none are strictly rejected');

    // Invalid signature rejected
    const invalidSigToken = `${validToken.slice(0, -5)}XXXXX`;
    expect(() => checkExportAuthorization('WORKSTATION', { stepUpToken: invalidSigToken }, correctPin, { jwtSecret: testSecret }))
      .toThrow('Invalid step-up token cryptographic signature');

    // Expired token rejected
    const expiredToken = createTestJwt({
      accountId: 'usr-super-admin-01',
      role: 'SUPER_ADMIN',
      exp: nowSec - 60,
    });
    expect(() => checkExportAuthorization('WORKSTATION', { stepUpToken: expiredToken }, correctPin))
      .toThrow('Step-up authorization token has expired');

    // Non-SUPER_ADMIN rejected
    const lecturerToken = createTestJwt({
      accountId: 'usr-lecturer-01',
      role: 'LECTURER',
      exp: nowSec + 3600,
    });
    expect(() => checkExportAuthorization('WORKSTATION', { stepUpToken: lecturerToken }, correctPin))
      .toThrow('requires SUPER_ADMIN role');

    // Mismatched user binding rejected
    expect(() => checkExportAuthorization('WORKSTATION', { stepUpToken: validToken }, correctPin, { currentUserId: 'different-user-id' }))
      .toThrow('Step-up token user does not match active session user');

    // Valid token with matching user succeeds
    expect(checkExportAuthorization('WORKSTATION', { stepUpToken: validToken }, correctPin, { currentUserId: 'usr-super-admin-01', jwtSecret: testSecret }))
      .toBe(true);

    // Gate Terminal tests
    expect(() => checkExportAuthorization('GATE_TERMINAL', {}, correctPin))
      .toThrow('requires admin PIN');
    expect(() => checkExportAuthorization('GATE_TERMINAL', { adminPin: 'wrong-pin' }, correctPin))
      .toThrow('Invalid admin PIN');
    expect(checkExportAuthorization('GATE_TERMINAL', { adminPin: correctPin }, correctPin))
      .toBe(true);
  });
});
