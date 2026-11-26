/**
 * BCAMS Desktop — Local Encrypted Database Wipe & Device Reset Helper (Batch 7 Part C2)
 *
 * Safely closes any open SQLite handle and deletes encrypted SQLite files, WAL/SHM journals,
 * wrapped database key, device keypair, and local auth refresh token, even when the database
 * cannot be unlocked (isDatabaseLocked === true).
 */

const fs = require('fs');
const path = require('path');

/**
 * Removes local encrypted DB and key artifacts cleanly, then executes onResetComplete().
 *
 * @param {object} options
 * @param {string} options.dbPath
 * @param {string} options.keyPath
 * @param {string} options.deviceKeyPath
 * @param {string} options.tokenPath
 * @param {() => void} [options.closeDb]
 * @param {() => void} [options.wipeDeviceKey]
 * @param {() => void} [options.clearTokens]
 * @param {() => void} [options.onResetComplete]
 * @param {object} [options.logger]
 */
function wipeAndResetLocalDatabase({
  dbPath,
  keyPath,
  deviceKeyPath,
  tokenPath,
  closeDb,
  wipeDeviceKey,
  clearTokens,
  onResetComplete,
  logger = console,
}) {
  if (typeof closeDb === 'function') {
    try {
      closeDb();
    } catch (err) {
      logger.warn?.(`[DB Recovery] Notice closing locked DB handle: ${err.message}`);
    }
  }

  if (typeof clearTokens === 'function') {
    try {
      clearTokens();
    } catch {}
  }

  if (typeof wipeDeviceKey === 'function') {
    try {
      wipeDeviceKey();
    } catch {}
  }

  const targets = [
    dbPath,
    `${dbPath}-wal`,
    `${dbPath}-shm`,
    keyPath,
    deviceKeyPath,
    tokenPath,
  ].filter(Boolean);

  const wipedFiles = [];
  for (const target of targets) {
    if (fs.existsSync(target)) {
      fs.unlinkSync(target);
      wipedFiles.push(target);
    }
  }

  // Also clear quarantined corrupted snapshots inside storage/corrupted if present
  if (dbPath) {
    const corruptedDir = path.join(path.dirname(dbPath), 'corrupted');
    if (fs.existsSync(corruptedDir)) {
      fs.rmSync(corruptedDir, { recursive: true, force: true });
      wipedFiles.push(corruptedDir);
    }
  }

  if (typeof onResetComplete === 'function') {
    onResetComplete();
  }

  return {
    success: true,
    wipedFiles,
  };
}

/**
 * Returns true strictly when the main process knows the local database
 * is in a locked or failed-to-open state.
 *
 * @param {object} params
 * @param {boolean} [params.isDatabaseLocked]
 * @param {object|null} [params.encDb]
 * @returns {boolean}
 */
function isLocalDatabaseLockedOrUnopened({ isDatabaseLocked = false, encDb = null } = {}) {
  const hasHealthyOpenDb = Boolean(
    encDb && typeof encDb.getRawDb === 'function' && encDb.getRawDb()
  );
  return Boolean(isDatabaseLocked === true || !hasHealthyOpenDb);
}

/**
 * Guards and executes db:wipeAndReset so it only acts when the local
 * database is locked or failed to open.
 *
 * @param {object} options
 * @param {boolean} [options.isDatabaseLocked]
 * @param {object|null} [options.encDb]
 * @param {string} options.confirmation
 * @returns {object}
 */
function wipeAndResetIfLockedOrFailed({
  isDatabaseLocked = false,
  encDb = null,
  confirmation,
  ...wipeOptions
}) {
  if (!isLocalDatabaseLockedOrUnopened({ isDatabaseLocked, encDb })) {
    throw new Error(
      'Database wipe refused: local database is healthy and open. Wipe and reset is only permitted when the database is locked or failed to open.'
    );
  }
  if (confirmation !== 'RESET DATABASE') {
    throw new Error('Explicit confirmation RESET DATABASE is required.');
  }
  return wipeAndResetLocalDatabase(wipeOptions);
}

module.exports = {
  isLocalDatabaseLockedOrUnopened,
  wipeAndResetIfLockedOrFailed,
  wipeAndResetLocalDatabase,
};

