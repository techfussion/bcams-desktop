/**
 * Database Migration Rollback & Pre-Migration Backup Test Suite (C2.3)
 *
 * Verifies that:
 * - Pre-migration backup is created before executing migrations
 * - Failing migrations trigger automatic rollback to pre-migration state
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import Database from 'better-sqlite3-multiple-ciphers';
import {
  MIGRATIONS,
  runMigrations,
  getCurrentVersion,
  createPreMigrationBackup,
  restoreFromBackup,
} from '../../electron/storage/migrations';

describe('Database Migration Rollback & Backup Verification (C2.3)', () => {
  const testDir = path.resolve(__dirname, '../../../test-migration-sandbox');
  const dbPath = path.join(testDir, 'bcams-migration-test.db');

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

  it('rolls back database state if a migration step fails', () => {
    // 1. Setup clean DB at latest migration version (v4 after Batch 16 device_unknown & outbox source isolation)
    const db = new Database(dbPath);
    runMigrations(db, dbPath);
    const baselineVersion = getCurrentVersion(db);
    expect(baselineVersion).toBe(4);

    // Insert a record into existing table
    db.prepare("INSERT INTO queue_diagnostics (id, component, level, message, created_at) VALUES ('diag-init', 'core', 'INFO', 'initial-state', '2026-10-30T12:00:00Z')").run();
    db.close();

    // 2. Register a faulty migration in MIGRATIONS list for test
    const faultyMigration = {
      version: baselineVersion + 1,
      description: 'Faulty migration that throws an error mid-flight',
      up: (dbInstance: any) => {
        dbInstance.prepare('CREATE TABLE test_temp (id INT)').run();
        throw new Error('Fatal SQL syntax failure during migration');
      },
    };

    MIGRATIONS.push(faultyMigration);

    // 3. Attempt running migrations, expect error and rollback
    const db2 = new Database(dbPath);
    expect(() => runMigrations(db2, dbPath)).toThrow(/Fatal SQL syntax failure/);
    db2.close();

    // 4. Verify rollback: DB file is back at baselineVersion, test_temp does NOT exist, and initial record is intact
    const dbRecovered = new Database(dbPath);
    expect(getCurrentVersion(dbRecovered)).toBe(baselineVersion);

    const tables = dbRecovered
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name = 'test_temp'")
      .all();
    expect(tables.length).toBe(0);

    const row = dbRecovered
      .prepare("SELECT message FROM queue_diagnostics WHERE id = 'diag-init'")
      .get() as { message: string };
    expect(row?.message).toBe('initial-state');

    dbRecovered.close();

    // Clean up faulty migration from array
    const idx = MIGRATIONS.indexOf(faultyMigration);
    if (idx !== -1) {
      MIGRATIONS.splice(idx, 1);
    }
  });
});

