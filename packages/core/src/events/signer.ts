/**
 * Event Digital Signing & Verification
 * 
 * Enforces canonical byte extraction excluding signature and probe containers
 * to match central server C1.6 verification rules.
 */
import type { CryptoPort } from '../ports/crypto.port.js';
import type { KeyStorePort } from '../ports/keystore.port.js';
import { canonicalJson } from '../canonical/canonical-json.js';
import type { EventEnvelope } from './types.js';

/**
 * Extracts canonical event payload by omitting wire signature and probe container.
 */
export function getCanonicalEventPayload(
  event: Partial<EventEnvelope>
): Record<string, any> {
  const { signature: _signature, probe: _probe, ...canonicalData } = event as any;
  return canonicalData;
}

/**
 * Signs an event envelope payload using the device KeyStore (sign-only port).
 * 
 * @param envelopeData Envelope data without signature
 * @param keyStorePort KeyStore providing sign operation
 * @param _cryptoPort Optional CryptoPort retained for backwards compatibility
 * @returns Base64 encoded DER signature string
 */
export async function signEventEnvelope(
  envelopeData: Omit<EventEnvelope, 'signature'>,
  keyStorePort: KeyStorePort,
  _cryptoPort?: CryptoPort
): Promise<string> {
  const canonicalPayload = canonicalJson(getCanonicalEventPayload(envelopeData));
  return keyStorePort.sign(canonicalPayload);
}

/**
 * Verifies an event envelope signature against a public key.
 */
export async function verifyEventSignature(
  envelope: EventEnvelope,
  publicKeyPemOrJwk: string,
  cryptoPort: CryptoPort
): Promise<boolean> {
  if (!envelope.signature) return false;
  const canonicalPayload = canonicalJson(getCanonicalEventPayload(envelope));
  return cryptoPort.verifyP256(canonicalPayload, envelope.signature, publicKeyPemOrJwk);
}

