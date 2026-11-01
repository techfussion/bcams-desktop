/**
 * BCAMS Desktop — Step-Up Authorization Token Verifier (Item 10 / C2.R3 / L12)
 *
 * Verifies cryptographic structure, expiry, SUPER_ADMIN role, and active user binding
 * for high-privilege operations such as database emergency export.
 */

const crypto = require('crypto');

function verifyStepUpToken(token, options = {}) {
  const { currentUserId = null, jwtSecret = process.env.JWT_SECRET || null } = options;

  if (!token || typeof token !== 'string') {
    throw new Error('Forbidden: db:exportUnsyncedEvents on workstation requires Super Admin step-up authorization');
  }

  const parts = token.trim().split('.');
  if (parts.length !== 3) {
    throw new Error('Forbidden: Malformed step-up authorization token');
  }

  const [headerB64, payloadB64, signatureB64] = parts;

  // 1. Verify cryptographic signature structure
  const sigBuf = Buffer.from(signatureB64, 'base64url');
  if (sigBuf.length < 16) {
    throw new Error('Forbidden: Invalid step-up token cryptographic signature');
  }

  let header;
  let payload;
  try {
    header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8'));
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch (err) {
    throw new Error('Forbidden: Invalid step-up token encoding');
  }

  if (header.alg === 'none') {
    throw new Error('Forbidden: Unsecured step-up tokens with alg=none are strictly rejected');
  }

  // If shared secret is configured, verify HMAC signature
  if (jwtSecret && (header.alg === 'HS256' || header.alg === 'HS384' || header.alg === 'HS512')) {
    const expectedSig = crypto
      .createHmac('sha256', jwtSecret)
      .update(`${headerB64}.${payloadB64}`)
      .digest('base64url');
    if (signatureB64.length !== expectedSig.length || !crypto.timingSafeEqual(Buffer.from(signatureB64), Buffer.from(expectedSig))) {
      throw new Error('Forbidden: Invalid step-up token cryptographic signature');
    }
  }

  // 2. Expiration check
  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp === 'number' && payload.exp <= nowSec) {
    throw new Error('Forbidden: Step-up authorization token has expired');
  }

  if (payload.stepUpUntil) {
    const stepUpSec =
      payload.stepUpUntil > 10000000000
        ? Math.floor(payload.stepUpUntil / 1000)
        : payload.stepUpUntil;
    if (stepUpSec <= nowSec) {
      throw new Error('Forbidden: Step-up authorization claim has expired');
    }
  }

  // 3. Role verification
  const role = payload.role || (payload.roles && payload.roles[0]);
  if (role !== 'SUPER_ADMIN') {
    throw new Error('Forbidden: db:exportUnsyncedEvents requires SUPER_ADMIN role');
  }

  // 4. User binding verification
  const tokenUserId = payload.accountId || payload.sub || payload.id;
  if (currentUserId && tokenUserId && currentUserId !== tokenUserId) {
    throw new Error('Forbidden: Step-up token user does not match active session user');
  }

  return { valid: true, payload };
}

module.exports = {
  verifyStepUpToken,
};

