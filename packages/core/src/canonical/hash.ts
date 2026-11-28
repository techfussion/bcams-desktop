/**
 * Canonical Hashing Utilities
 */
import type { CryptoPort } from '../ports/crypto.port.js';
import { canonicalJson } from './canonical-json.js';

export const GENESIS_HASH = '0'.repeat(64);

/**
 * Serializes data to RFC 8785 canonical JSON and computes its SHA-256 hexadecimal hash.
 */
export async function computeCanonicalHash(
  data: unknown,
  cryptoPort: CryptoPort
): Promise<string> {
  const canonical = canonicalJson(data);
  return cryptoPort.sha256Hex(canonical);
}

