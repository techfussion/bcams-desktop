/**
 * Authenticated Clock Anchor
 * 
 * Cryptographically verified calibration point received from server time endpoints.
 */
import type { CryptoPort } from '../ports/crypto.port.js';
import type { KeyStorePort } from '../ports/keystore.port.js';
import { canonicalJson } from '../canonical/index.js';

export interface TimeAnchor {
  anchorId: string;
  serverTime: string; // ISO-8601 string
  serverTimeMs: number;
  deviceMonotonicMs: number;
  deviceBootId: string;
  serverSignature: string;
}

/**
 * Extracts payload for signature verification (excluding serverSignature).
 */
export function getCanonicalAnchorPayload(anchor: TimeAnchor): Record<string, any> {
  const { serverSignature: _serverSignature, ...payload } = anchor;
  return payload;
}

/**
 * Verifies a server-signed calibration time anchor using the pinned server public key.
 */
export async function verifyTimeAnchor(
  anchor: TimeAnchor,
  keyStorePort: KeyStorePort,
  cryptoPort: CryptoPort
): Promise<boolean> {
  if (!anchor || !anchor.serverSignature) return false;
  const pinnedKey = await keyStorePort.getServerPinnedPublicKey();
  const canonicalPayload = canonicalJson(getCanonicalAnchorPayload(anchor));
  return cryptoPort.verifyP256(canonicalPayload, anchor.serverSignature, pinnedKey);
}

