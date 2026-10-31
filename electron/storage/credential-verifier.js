/**
 * BCAMS Desktop — Offline Credential Verifier (C2.3 / O9)
 *
 * Implements Argon2id password hashing and verification using WebAssembly (hash-wasm).
 * Enforces OWASP-aligned parameters and account lockout after capped failed attempts (O9).
 */

const crypto = require('crypto');
const { argon2id } = require('hash-wasm');

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 15 * 60 * 1000; // 15 minutes

// OWASP Password Storage Cheat Sheet Tier (C2.R1 / Requirement 13)
// 64 MiB (65536 KiB), 3 iterations, 1 parallelism, overridable via configuration/environment
const DEFAULT_ARGON2_PARAMS = {
  iterations: Number(process.env.BCAMS_ARGON2_ITERATIONS) || 3,
  memorySize: Number(process.env.BCAMS_ARGON2_MEMORY_KB) || 65536, // 64 MiB
  parallelism: Number(process.env.BCAMS_ARGON2_PARALLELISM) || 1,
  hashLength: 32,
};

/**
 * Hashes a plaintext password using Argon2id and returns a standard PHC format string.
 * @param {string} password Plaintext password
 * @returns {Promise<string>} Standard Argon2id PHC string ($argon2id$v=19$m=...$salt$hash)
 */
async function hashOfflinePassword(password) {
  if (typeof password !== 'string' || password.length === 0) {
    throw new Error('Password must be a non-empty string');
  }

  const salt = crypto.randomBytes(16);
  const encoded = await argon2id({
    password,
    salt,
    iterations: DEFAULT_ARGON2_PARAMS.iterations,
    memorySize: DEFAULT_ARGON2_PARAMS.memorySize,
    parallelism: DEFAULT_ARGON2_PARAMS.parallelism,
    hashLength: DEFAULT_ARGON2_PARAMS.hashLength,
    outputType: 'encoded',
  });

  return encoded;
}

/**
 * Verifies a plaintext password against a stored Argon2id PHC string in constant time.
 * @param {string} password Plaintext password to verify
 * @param {string} encodedHash Stored Argon2id PHC string
 * @returns {Promise<boolean>} True if password matches, false otherwise
 */
async function verifyOfflinePassword(password, encodedHash) {
  if (typeof password !== 'string' || typeof encodedHash !== 'string') {
    return false;
  }

  const parts = encodedHash.split('$');
  // Format: ['', 'argon2id', 'v=19', 'm=16384,t=2,p=1', '<saltBase64>', '<hashBase64>']
  if (parts.length < 6 || parts[1] !== 'argon2id') {
    return false;
  }

  try {
    const params = {};
    for (const item of parts[3].split(',')) {
      const [k, v] = item.split('=');
      params[k] = parseInt(v, 10);
    }

    const salt = Buffer.from(parts[4], 'base64');
    const expectedHash = Buffer.from(parts[5], 'base64');

    const computedHex = await argon2id({
      password,
      salt,
      parallelism: params.p || DEFAULT_ARGON2_PARAMS.parallelism,
      iterations: params.t || DEFAULT_ARGON2_PARAMS.iterations,
      memorySize: params.m || DEFAULT_ARGON2_PARAMS.memorySize,
      hashLength: expectedHash.length,
      outputType: 'hex',
    });

    const computedBuf = Buffer.from(computedHex, 'hex');
    if (computedBuf.length !== expectedHash.length) {
      return false;
    }

    return crypto.timingSafeEqual(computedBuf, expectedHash);
  } catch {
    return false;
  }
}

/**
 * Checks whether an account is currently locked due to exceeded failed attempts.
 * @param {{ failed_attempts: number, locked_until: string | null }} cred
 * @param {Date} [now]
 * @returns {{ isLocked: boolean, remainingMs: number }}
 */
function checkAccountLock(cred, now = new Date()) {
  if (!cred) {
    return { isLocked: false, remainingMs: 0 };
  }

  if (cred.locked_until) {
    const lockExpiry = new Date(cred.locked_until).getTime();
    const currentTime = now.getTime();
    if (currentTime < lockExpiry) {
      return { isLocked: true, remainingMs: lockExpiry - currentTime };
    }
  }

  return { isLocked: false, remainingMs: 0 };
}

/**
 * Evaluates the next state for failed attempts, applying lockout if threshold reached.
 * @param {number} currentFailedAttempts
 * @param {Date} [now]
 * @returns {{ failedAttempts: number, lockedUntil: string | null }}
 */
function computeFailedAttemptState(currentFailedAttempts, now = new Date()) {
  const newCount = (currentFailedAttempts || 0) + 1;
  let lockedUntil = null;

  if (newCount >= MAX_FAILED_ATTEMPTS) {
    lockedUntil = new Date(now.getTime() + LOCKOUT_DURATION_MS).toISOString();
  }

  return {
    failedAttempts: newCount,
    lockedUntil,
  };
}

module.exports = {
  MAX_FAILED_ATTEMPTS,
  LOCKOUT_DURATION_MS,
  DEFAULT_ARGON2_PARAMS,
  hashOfflinePassword,
  verifyOfflinePassword,
  checkAccountLock,
  computeFailedAttemptState,
};

