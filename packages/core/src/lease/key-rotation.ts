/**
 * Zero-Downtime Server Pinned Key Rotation Protocol (C2.R1 / L13 / Section 2.2)
 *
 * Implements client-side verification and atomic adoption of dual-signed
 * central server key rotation notices.
 */
import type { CryptoPort } from '../ports/crypto.port.js';
import type { KeyStorePort } from '../ports/keystore.port.js';
import { canonicalJson } from '../canonical/index.js';

export interface KeyRotationNotice {
  previousPublicKey: string;
  newPublicKey: string;
  effectiveAt: string; // ISO-8601
  expiresAt: string;   // ISO-8601
  rotationNonce: string;
}

export interface DualSignedKeyRotationNotice {
  notice: KeyRotationNotice;
  oldKeySignature: string;
  newKeySignature: string;
}

export interface KeyRotationVerificationResult {
  valid: boolean;
  reason?: string;
}

/**
 * Cryptographically verifies a dual-signed key rotation notice against
 * the client's currently pinned server public key.
 */
export async function verifyKeyRotationNotice(
  packageDoc: DualSignedKeyRotationNotice,
  currentPinnedKey: string,
  crypto: CryptoPort
): Promise<KeyRotationVerificationResult> {
  if (!packageDoc || !packageDoc.notice || !packageDoc.oldKeySignature || !packageDoc.newKeySignature) {
    return { valid: false, reason: 'Malformed key rotation notice or missing dual signatures' };
  }

  const { notice, oldKeySignature, newKeySignature } = packageDoc;

  // 1. Previous key in notice must strictly match client's currently pinned key
  if (notice.previousPublicKey !== currentPinnedKey) {
    return {
      valid: false,
      reason: `Notice previousPublicKey does not match client current pinned key`,
    };
  }

  // 2. New public key must not be identical to previous key
  if (notice.newPublicKey === notice.previousPublicKey) {
    return {
      valid: false,
      reason: 'Notice newPublicKey must be distinct from previousPublicKey',
    };
  }

  const canonicalNotice = canonicalJson(notice);

  // 3. Verify signature under the current/old pinned server key
  const oldKeyValid = await crypto.verifyP256(canonicalNotice, oldKeySignature, currentPinnedKey);
  if (!oldKeyValid) {
    return {
      valid: false,
      reason: 'Invalid signature from previous server key on rotation notice',
    };
  }

  // 4. Verify signature under the new successor server key (proving server holds new private key)
  const newKeyValid = await crypto.verifyP256(canonicalNotice, newKeySignature, notice.newPublicKey);
  if (!newKeyValid) {
    return {
      valid: false,
      reason: 'Invalid signature from successor server key on rotation notice',
    };
  }

  return { valid: true };
}

/**
 * Verifies and applies an authenticated key rotation to the local KeyStorePort.
 */
export async function applyKeyRotation(
  packageDoc: DualSignedKeyRotationNotice,
  keyStore: KeyStorePort,
  crypto: CryptoPort
): Promise<{ success: boolean; newPinnedKey?: string; error?: string }> {
  const currentKey = await keyStore.getServerPinnedPublicKey();
  const verification = await verifyKeyRotationNotice(packageDoc, currentKey, crypto);

  if (!verification.valid) {
    return { success: false, error: verification.reason };
  }

  const newKey = packageDoc.notice.newPublicKey;
  if (typeof keyStore.updateServerPinnedPublicKey === 'function') {
    await keyStore.updateServerPinnedPublicKey(newKey);
  }

  return { success: true, newPinnedKey: newKey };
}
