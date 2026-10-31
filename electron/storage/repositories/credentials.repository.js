/**
 * BCAMS Desktop — Credentials Repository (C2.3 / O9)
 *
 * Manages hashed offline credentials (Argon2id), failed-attempt tracking,
 * and account lockouts in the encrypted SQLite database.
 */

const {
  verifyOfflinePassword,
  checkAccountLock,
  computeFailedAttemptState,
} = require('../credential-verifier');

/**
 * Saves or updates offline credentials for a user.
 * @param {import('better-sqlite3-multiple-ciphers').Database} db
 * @param {string} userId
 * @param {string} username
 * @param {string} passwordHash Argon2id PHC string
 */
function saveCredential(db, userId, username, passwordHash) {
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO offline_credentials (user_id, username, password_hash, failed_attempts, locked_until, updated_at)
    VALUES (?, ?, ?, 0, NULL, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      username = excluded.username,
      password_hash = excluded.password_hash,
      failed_attempts = 0,
      locked_until = NULL,
      updated_at = excluded.updated_at
  `).run(userId, username.toLowerCase(), passwordHash, now);
}

/**
 * Retrieves credential record by username.
 * @param {import('better-sqlite3-multiple-ciphers').Database} db
 * @param {string} username
 * @returns {object | null}
 */
function getCredentialByUsername(db, username) {
  return db
    .prepare('SELECT * FROM offline_credentials WHERE username = ?')
    .get(username.toLowerCase()) || null;
}

/**
 * Verifies a user's offline password with rate-limiting and lockout enforcement.
 *
 * @param {import('better-sqlite3-multiple-ciphers').Database} db
 * @param {string} username
 * @param {string} password
 * @returns {Promise<{ success: boolean, isLocked: boolean, remainingMs: number, userId?: string }>}
 */
async function authenticateOffline(db, username, password) {
  const cred = getCredentialByUsername(db, username);
  if (!cred) {
    return { success: false, isLocked: false, remainingMs: 0 };
  }

  // 1. Check account lock
  const lock = checkAccountLock(cred);
  if (lock.isLocked) {
    return { success: false, isLocked: true, remainingMs: lock.remainingMs };
  }

  // 2. Verify password with Argon2id
  const isMatch = await verifyOfflinePassword(password, cred.password_hash);
  const now = new Date();

  if (isMatch) {
    // Reset failed attempts
    db.prepare(`
      UPDATE offline_credentials
      SET failed_attempts = 0, locked_until = NULL, last_authenticated_at = ?, updated_at = ?
      WHERE user_id = ?
    `).run(now.toISOString(), now.toISOString(), cred.user_id);

    return {
      success: true,
      isLocked: false,
      remainingMs: 0,
      userId: cred.user_id,
    };
  }

  // 3. Failed attempt: increment and check lockout monotonically
  const state = computeFailedAttemptState(cred.failed_attempts, now, cred.locked_until);
  db.prepare(`
    UPDATE offline_credentials
    SET failed_attempts = ?, locked_until = ?, updated_at = ?
    WHERE user_id = ?
  `).run(state.failedAttempts, state.lockedUntil, now.toISOString(), cred.user_id);

  const updatedLock = checkAccountLock({ failed_attempts: state.failedAttempts, locked_until: state.lockedUntil }, now);
  return {
    success: false,
    isLocked: updatedLock.isLocked,
    remainingMs: updatedLock.remainingMs,
  };
}

module.exports = {
  saveCredential,
  getCredentialByUsername,
  authenticateOffline,
};

