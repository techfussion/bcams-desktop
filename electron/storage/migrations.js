/**
 * BCAMS Desktop — Database Migrations & Versioning
 *
 * Implements versioned schema migrations with pre-migration backup and rollback.
 */

const fs = require('fs');
const path = require('path');

const MIGRATIONS = [
  {
    version: 1,
    description: 'Initial schema: 11 required tables, indexes, and constraints',
    up: (db) => {
      // 1. Outbox Events
      db.prepare(`
        CREATE TABLE IF NOT EXISTS outbox_events (
          id TEXT PRIMARY KEY,
          sequence_number INTEGER NOT NULL,
          event_type TEXT NOT NULL,
          aggregate_id TEXT,
          payload TEXT NOT NULL,
          previous_hash TEXT NOT NULL,
          hash TEXT NOT NULL,
          signature TEXT NOT NULL,
          state TEXT NOT NULL CHECK (state IN ('pending', 'sending', 'acknowledged', 'rejected', 'quarantined')),
          retry_count INTEGER NOT NULL DEFAULT 0,
          error_message TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )
      `).run();

      db.prepare(`
        CREATE INDEX IF NOT EXISTS idx_outbox_state_seq ON outbox_events(state, sequence_number)
      `).run();

      // 2. Hash Chain State
      db.prepare(`
        CREATE TABLE IF NOT EXISTS hash_chain_state (
          device_id TEXT PRIMARY KEY,
          last_sequence_number INTEGER NOT NULL,
          last_hash TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )
      `).run();

      // 3. Scoped Reference Data
      db.prepare(`
        CREATE TABLE IF NOT EXISTS scoped_reference_data (
          collection_name TEXT NOT NULL,
          item_id TEXT NOT NULL,
          data TEXT NOT NULL,
          version INTEGER NOT NULL DEFAULT 1,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (collection_name, item_id)
        )
      `).run();

      db.prepare(`
        CREATE INDEX IF NOT EXISTS idx_ref_collection ON scoped_reference_data(collection_name)
      `).run();

      // 4. Tombstones
      db.prepare(`
        CREATE TABLE IF NOT EXISTS tombstones (
          collection_name TEXT NOT NULL,
          item_id TEXT NOT NULL,
          deleted_at TEXT NOT NULL,
          PRIMARY KEY (collection_name, item_id)
        )
      `).run();

      // 5. Sync Cursor
      db.prepare(`
        CREATE TABLE IF NOT EXISTS sync_cursor (
          entity_name TEXT PRIMARY KEY,
          cursor_value TEXT NOT NULL,
          last_synced_at TEXT NOT NULL
        )
      `).run();

      // 6. Offline Leases
      db.prepare(`
        CREATE TABLE IF NOT EXISTS offline_leases (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          role TEXT NOT NULL,
          granted_at TEXT NOT NULL,
          expires_at TEXT NOT NULL,
          signature TEXT NOT NULL,
          device_id TEXT NOT NULL
        )
      `).run();

      // 7. Permission Snapshots
      db.prepare(`
        CREATE TABLE IF NOT EXISTS permission_snapshots (
          id TEXT PRIMARY KEY,
          version INTEGER NOT NULL,
          snapshot_data TEXT NOT NULL,
          signature TEXT NOT NULL,
          verified_at TEXT NOT NULL
        )
      `).run();

      // 8. Offline Credentials (Argon2id per O9)
      db.prepare(`
        CREATE TABLE IF NOT EXISTS offline_credentials (
          user_id TEXT PRIMARY KEY,
          username TEXT NOT NULL UNIQUE,
          password_hash TEXT NOT NULL,
          failed_attempts INTEGER NOT NULL DEFAULT 0,
          locked_until TEXT,
          last_authenticated_at TEXT,
          updated_at TEXT NOT NULL
        )
      `).run();

      // 9. Encrypted Templates (Biometric minutiae)
      db.prepare(`
        CREATE TABLE IF NOT EXISTS encrypted_templates (
          template_id TEXT PRIMARY KEY,
          person_id TEXT NOT NULL,
          finger_index INTEGER NOT NULL,
          encrypted_minutiae TEXT NOT NULL,
          algorithm TEXT NOT NULL,
          created_at TEXT NOT NULL
        )
      `).run();

      db.prepare(`
        CREATE INDEX IF NOT EXISTS idx_templates_person ON encrypted_templates(person_id)
      `).run();

      // 10. Device Identity
      db.prepare(`
        CREATE TABLE IF NOT EXISTS device_identity (
          device_id TEXT PRIMARY KEY,
          institution_id TEXT NOT NULL DEFAULT 'DEFAULT',
          public_key TEXT NOT NULL,
          certificate_chain TEXT,
          enrolled_at TEXT NOT NULL,
          status TEXT NOT NULL,
          device_role TEXT CHECK (device_role IN ('WORKSTATION', 'GATE_TERMINAL')),
          scanner_serial TEXT,
          assigned_location TEXT,
          human_device_id TEXT,
          min_version TEXT,
          is_wiped INTEGER NOT NULL DEFAULT 0,
          updated_at TEXT,
          token TEXT,
          token_expires_at TEXT
        )
      `).run();

      // 11. Queue Diagnostics
      db.prepare(`
        CREATE TABLE IF NOT EXISTS queue_diagnostics (
          id TEXT PRIMARY KEY,
          component TEXT NOT NULL,
          level TEXT NOT NULL CHECK (level IN ('INFO', 'WARN', 'ERROR')),
          message TEXT NOT NULL,
          metadata TEXT,
          created_at TEXT NOT NULL
        )
      `).run();

      db.prepare(`
        CREATE INDEX IF NOT EXISTS idx_diag_created ON queue_diagnostics(created_at)
      `).run();
    },
  },
  {
    version: 2,
    description: 'Add Gate Terminal exit code hash, salt, version, and lockout columns to device_identity',
    up: (db) => {
      const cols = db.prepare(`PRAGMA table_info('device_identity')`).all();
      const existing = new Set((cols || []).map((c) => c.name));
      const addIfMissing = (colName, defSql) => {
        if (!existing.has(colName)) {
          db.prepare(`ALTER TABLE device_identity ADD COLUMN ${colName} ${defSql}`).run();
        }
      };
      addIfMissing('exit_code_hash', 'TEXT');
      addIfMissing('exit_code_salt', 'TEXT');
      addIfMissing('exit_code_version', 'INTEGER NOT NULL DEFAULT 0');
      addIfMissing('exit_code_set_at', 'TEXT');
      addIfMissing('exit_code_failed_attempts', 'INTEGER NOT NULL DEFAULT 0');
      addIfMissing('exit_code_locked_until', 'TEXT');
    },
  },
  {
    version: 3,
    description: 'Add device_name column to device_identity for human-readable registration status errors',
    up: (db) => {
      const cols = db.prepare(`PRAGMA table_info('device_identity')`).all();
      const existing = new Set((cols || []).map((c) => c.name));
      if (!existing.has('device_name')) {
        db.prepare(`ALTER TABLE device_identity ADD COLUMN device_name TEXT`).run();
      }
    },
  },
  {
    version: 4,
    description: 'Add device_unknown metadata on device_identity and source_device_id partitioning on outbox_events',
    up: (db) => {
      const devCols = db.prepare(`PRAGMA table_info('device_identity')`).all();
      const devExisting = new Set((devCols || []).map((c) => c.name));
      if (!devExisting.has('unknown_reason')) {
        db.prepare(`ALTER TABLE device_identity ADD COLUMN unknown_reason TEXT`).run();
      }
      if (!devExisting.has('unknown_detected_at')) {
        db.prepare(`ALTER TABLE device_identity ADD COLUMN unknown_detected_at TEXT`).run();
      }

      const outCols = db.prepare(`PRAGMA table_info('outbox_events')`).all();
      const outExisting = new Set((outCols || []).map((c) => c.name));
      if (!outExisting.has('source_device_id')) {
        db.prepare(`ALTER TABLE outbox_events ADD COLUMN source_device_id TEXT`).run();
      }
      db.prepare(`
        UPDATE outbox_events
        SET source_device_id = (SELECT device_id FROM device_identity LIMIT 1)
        WHERE source_device_id IS NULL
      `).run();
    },
  },
];

/**
 * Initializes the schema_migrations tracking table if absent.
 * @param {import('better-sqlite3-multiple-ciphers').Database} db
 */
function initMigrationTable(db) {
  db.prepare(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      description TEXT NOT NULL,
      applied_at TEXT NOT NULL
    )
  `).run();
}

/**
 * Retrieves the highest applied migration version.
 * @param {import('better-sqlite3-multiple-ciphers').Database} db
 * @returns {number}
 */
function getCurrentVersion(db) {
  initMigrationTable(db);
  const row = db.prepare('SELECT MAX(version) AS max_v FROM schema_migrations').get();
  return (row && row.max_v) ? Number(row.max_v) : 0;
}

/**
 * Purges old backups per retention schedule (30-day retention).
 * @param {string} backupsDir
 */
function purgeOldBackups(backupsDir) {
  try {
    if (!fs.existsSync(backupsDir)) return;
    const now = Date.now();
    const RETENTION_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
    const files = fs.readdirSync(backupsDir)
      .filter((f) => f.endsWith('.bak'))
      .map((f) => {
        const full = path.join(backupsDir, f);
        return { file: full, mtime: fs.statSync(full).mtimeMs };
      })
      .sort((a, b) => b.mtime - a.mtime);

    // Retain backups within 30-day window; purge older ones (retaining at least latest 1)
    for (let i = 1; i < files.length; i++) {
      if (now - files[i].mtime > RETENTION_MS || i >= 10) {
        try { fs.unlinkSync(files[i].file); } catch { }
      }
    }
  } catch { }
}

/**
 * Creates an automatic pre-migration backup of the database file via SQLite online backup API.
 * @param {string} dbPath
 * @param {number} currentVersion
 * @param {import('better-sqlite3-multiple-ciphers').Database} [db]
 * @returns {string} Backup file path
 */
function createPreMigrationBackup(dbPath, currentVersion, db) {
  const dbDir = path.dirname(dbPath);
  const backupsDir = path.join(dbDir, 'backups');
  if (!fs.existsSync(backupsDir)) {
    fs.mkdirSync(backupsDir, { recursive: true });
  }

  // Purge old backups per retention schedule
  purgeOldBackups(backupsDir);

  const backupFileName = `bcams-data.v${currentVersion}.bak`;
  const backupPath = path.join(backupsDir, backupFileName);

  // Use SQLite online backup API if database is open and file exists
  if (db && typeof db.prepare === 'function' && fs.existsSync(dbPath)) {
    try {
      if (fs.existsSync(backupPath)) fs.unlinkSync(backupPath);
      // Online atomic backup command supporting encrypted SQLCipher pages
      db.prepare(`VACUUM INTO '${backupPath.replace(/'/g, "''")}'`).run();
      return backupPath;
    } catch {
      // Fallback to checkpoint & copy
    }
  }

  if (db && typeof db.pragma === 'function') {
    try {
      db.pragma('wal_checkpoint(TRUNCATE)');
    } catch { }
  }

  // If the DB file exists on disk, perform a copy
  if (fs.existsSync(dbPath)) {
    fs.copyFileSync(dbPath, backupPath);
  } else {
    // If opening a brand-new DB, create an empty marker backup
    fs.writeFileSync(backupPath, Buffer.alloc(0));
  }

  return backupPath;
}

/**
 * Restores the database file from the pre-migration backup.
 * @param {string} dbPath
 * @param {string} backupPath
 */
function restoreFromBackup(dbPath, backupPath) {
  if (fs.existsSync(backupPath)) {
    const backupBytes = fs.readFileSync(backupPath);
    if (backupBytes.length === 0) {
      if (fs.existsSync(dbPath)) {
        fs.unlinkSync(dbPath);
      }
    } else {
      fs.copyFileSync(backupPath, dbPath);
    }
  }
}

/**
 * Runs pending migrations within an explicit transaction and automatic pre-migration backup.
 * If any migration fails, the database is rolled back to the backup state.
 *
 * @param {import('better-sqlite3-multiple-ciphers').Database} db
 * @param {string} dbPath
 */
function runMigrations(db, dbPath) {
  const currentVersion = getCurrentVersion(db);
  const maxSupportedVersion = MIGRATIONS.reduce((max, m) => Math.max(max, m.version), 0);

  // Refuse newer-than-app schema per Requirement 13
  if (currentVersion > maxSupportedVersion) {
    throw new Error(
      `Database schema version (${currentVersion}) is newer than application supported version (${maxSupportedVersion}). Refusing to run on newer schema. Please upgrade application.`
    );
  }

  const pending = MIGRATIONS.filter((m) => m.version > currentVersion).sort((a, b) => a.version - b.version);

  if (pending.length === 0) {
    return;
  }

  // Automatic pre-migration backup
  const backupPath = createPreMigrationBackup(dbPath, currentVersion, db);

  try {
    for (const migration of pending) {
      const applyTx = db.transaction(() => {
        migration.up(db);
        db.prepare(`
          INSERT INTO schema_migrations (version, description, applied_at)
          VALUES (?, ?, ?)
        `).run(migration.version, migration.description, new Date().toISOString());
      });

      applyTx();
    }
  } catch (err) {
    // Rollback from backup file
    restoreFromBackup(dbPath, backupPath);
    throw new Error(`Database migration failed at version > ${currentVersion}. Restored backup from ${backupPath}. Root error: ${err.message}`);
  }
}

module.exports = {
  MIGRATIONS,
  getCurrentVersion,
  createPreMigrationBackup,
  restoreFromBackup,
  runMigrations,
  purgeOldBackups,
};

