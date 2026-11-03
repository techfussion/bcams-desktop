/**
 * Crash Durability Test Suite (C2.3)
 *
 * Verifies that killing the database process mid-write with SIGKILL
 * results in zero database corruption, zero data loss of committed transactions,
 * and clean WAL replay recovery.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { spawn } from 'child_process';
import { DbKeyManager } from '../../electron/storage/db-key-manager';
import { EncryptedDatabase } from '../../electron/storage/encrypted-database';

describe('Crash Durability & WAL Mode Mid-Write SIGKILL Verification (C2.3)', () => {
  const testDir = path.resolve(__dirname, '../../../test-crash-sandbox');
  const dbPath = path.join(testDir, 'bcams-crash.db');
  const keyPath = path.join(testDir, 'keys', 'db.key.enc');

  const mockSafeStorage = {
    isEncryptionAvailable: () => true,
    encryptString: (str: string) => Buffer.from(`ENC:${str}`),
    decryptString: (buf: Buffer) => buf.toString().replace(/^ENC:/, ''),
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

  it('survives mid-write SIGKILL without corruption across multiple crash iterations', async () => {
    const keyManager = new DbKeyManager(keyPath, mockSafeStorage as any);
    const keyHex = keyManager.getOrCreateKey();

    // 1. Initial setup to establish schema
    const initialDb = new EncryptedDatabase(dbPath, keyManager);
    initialDb.open();
    initialDb.close();

    const workerScript = path.resolve(__dirname, '../../electron/storage/crash-test-worker.js');
    const electronBin = path.resolve(__dirname, '../../node_modules/.bin/electron');
    const runnerBin = fs.existsSync(electronBin) ? electronBin : process.execPath;

    // Run 50 rapid crash iterations per Requirement 12
    const TOTAL_ITERATIONS = 50;
    let totalAcknowledgedCommits = 0;

    for (let cycle = 1; cycle <= TOTAL_ITERATIONS; cycle++) {
      const acknowledgedIds: string[] = [];

      await new Promise<void>((resolve, reject) => {
        const child = spawn(runnerBin, [workerScript, dbPath, keyHex], {
          env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
          stdio: ['ignore', 'pipe', 'inherit'],
        });

        let isKilled = false;

        child.stdout.on('data', (chunk) => {
          const str = chunk.toString();
          const lines = str.split('\n');
          for (const line of lines) {
            if (line.startsWith('ACK:')) {
              acknowledgedIds.push(line.replace('ACK:', '').trim());
            }
          }

          if (str.includes('READY') && !isKilled) {
            // Let the child write rapid transactions, then abruptly SIGKILL
            setTimeout(() => {
              isKilled = true;
              child.kill('SIGKILL');
            }, 35);
          }
        });

        child.on('exit', (code, signal) => {
          expect(signal === 'SIGKILL' || isKilled).toBe(true);
          resolve();
        });

        child.on('error', (err) => {
          reject(err);
        });
      });

      // Open database after unexpected SIGKILL
      const recoveryDb = new EncryptedDatabase(dbPath, keyManager);
      recoveryDb.open();

      const rawDb = recoveryDb.getRawDb();

      // Pragma quick_check must be 'ok'
      const integrity = rawDb.pragma('quick_check', { simple: true });
      expect(integrity).toBe('ok');

      // Journal mode must be WAL
      const mode = rawDb.pragma('journal_mode', { simple: true });
      expect(String(mode).toLowerCase()).toBe('wal');

      // PRAGMA synchronous = FULL ensures zero acknowledged commits are lost in WAL crashes
      const syncPragma = rawDb.pragma('synchronous', { simple: true });
      // synchronous FULL is represented by integer 2
      expect(syncPragma === 2 || syncPragma === 'FULL').toBe(true);

      // Verify EVERY acknowledged commit survived in database
      const checkStmt = rawDb.prepare('SELECT id FROM queue_diagnostics WHERE id = ?');
      for (const ackId of acknowledgedIds) {
        const row = checkStmt.get(ackId);
        expect(row, `Acknowledged commit ${ackId} must survive crash`).toBeDefined();
      }

      totalAcknowledgedCommits += acknowledgedIds.length;
      recoveryDb.close();
    }

    expect(totalAcknowledgedCommits).toBeGreaterThanOrEqual(TOTAL_ITERATIONS);
  }, 600000);
});

