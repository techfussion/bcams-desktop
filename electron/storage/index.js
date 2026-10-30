/**
 * BCAMS Desktop — Storage Module Index (C2.3)
 */

const { DbKeyManager } = require('./db-key-manager');
const { EncryptedDatabase } = require('./encrypted-database');
const { SqliteStorageAdapter } = require('./sqlite-storage-adapter');
const {
  hashOfflinePassword,
  verifyOfflinePassword,
  checkAccountLock,
  computeFailedAttemptState,
  MAX_FAILED_ATTEMPTS,
  LOCKOUT_DURATION_MS,
} = require('./credential-verifier');
const {
  MIGRATIONS,
  getCurrentVersion,
  createPreMigrationBackup,
  restoreFromBackup,
  runMigrations,
} = require('./migrations');

const outboxRepo = require('./repositories/outbox.repository');
const referenceRepo = require('./repositories/reference.repository');
const credentialsRepo = require('./repositories/credentials.repository');
const diagnosticsRepo = require('./repositories/diagnostics.repository');

module.exports = {
  DbKeyManager,
  EncryptedDatabase,
  SqliteStorageAdapter,
  hashOfflinePassword,
  verifyOfflinePassword,
  checkAccountLock,
  computeFailedAttemptState,
  MAX_FAILED_ATTEMPTS,
  LOCKOUT_DURATION_MS,
  MIGRATIONS,
  getCurrentVersion,
  createPreMigrationBackup,
  restoreFromBackup,
  runMigrations,
  repositories: {
    outbox: outboxRepo,
    reference: referenceRepo,
    credentials: credentialsRepo,
    diagnostics: diagnosticsRepo,
  },
};

