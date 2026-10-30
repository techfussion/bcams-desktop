/**
 * Event Digital Signing & Verification
 * 
 * Enforces canonical byte extraction excluding signature and probe containers
 * to match central server C1.6 verification rules.
 */
import type { CryptoPort } from '../ports/crypto.port';
import type { KeyStorePort } from '../ports/keystore.port';
import { canonicalJson } from '../canonical/canonical-json';
import type { EventEnvelope } from './types';

/**
 * Extracts canonical event payload by omitting wire signature and probe container.
 */
export function getCanonicalEventPayload(
  event: Partial<EventEnvelope>
): Record<string, any> {
  const { signature, probe, ...canonicalData } = event as any;
  return canonicalData;
}

/**
 * Signs an event envelope payload using the device's private key.
 * 
 * @param envelopeData Envelope data without signature
 * @param keyStorePort KeyStore providing device private key
 * @param cryptoPort CryptoPort providing ECDSA P-256 signing
 * @returns Base64 encoded DER signature string
 */
export async function signEventEnvelope(
  envelopeData: Omit<EventEnvelope, 'signature'>,
  keyStorePort: KeyStorePort,
  cryptoPort: CryptoPort
): Promise<string> {
  const privateKey = await keyStorePort.getDevicePrivateKey();
  const canonicalPayload = canonicalJson(getCanonicalEventPayload(envelopeData));
  return cryptoPort.signP256(canonicalPayload, privateKey);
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

