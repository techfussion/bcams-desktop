/**
 * Event Hash Chain & Sequence Verification
 * 
 * Guarantees tamper-evident, append-only ordering of client events.
 */
import type { CryptoPort } from '../ports/crypto.port.js';
import type { KeyStorePort } from '../ports/keystore.port.js';
import type { ClockPort } from '../ports/clock.port.js';
import { GENESIS_HASH, computeCanonicalHash } from '../canonical/index.js';
import { getCanonicalEventPayload, signEventEnvelope } from './signer.js';
import type { EventEnvelope } from './types.js';

/**
 * Computes the authoritative canonical hash of an event for previous-hash chaining.
 */
export async function computeEventHash(
  envelope: EventEnvelope,
  cryptoPort: CryptoPort
): Promise<string> {
  const canonicalData = getCanonicalEventPayload(envelope);
  return computeCanonicalHash(canonicalData, cryptoPort);
}

export interface ChainVerificationResult {
  valid: boolean;
  reason?: string;
}

/**
 * Verifies monotonic sequence increment and previous-hash continuity between two adjacent events.
 */
export async function verifyChainStep(
  previousEnvelope: EventEnvelope | null,
  nextEnvelope: EventEnvelope,
  cryptoPort: CryptoPort
): Promise<ChainVerificationResult> {
  if (previousEnvelope === null) {
    if (nextEnvelope.deviceSequenceNumber !== 1) {
      return {
        valid: false,
        reason: `Initial event sequence number must be 1, got ${nextEnvelope.deviceSequenceNumber}`,
      };
    }
    if (nextEnvelope.previousEventHash !== GENESIS_HASH) {
      return {
        valid: false,
        reason: `Initial event previousEventHash must be GENESIS_HASH, got ${nextEnvelope.previousEventHash}`,
      };
    }
    return { valid: true };
  }

  const expectedSequence = previousEnvelope.deviceSequenceNumber + 1;
  if (nextEnvelope.deviceSequenceNumber !== expectedSequence) {
    return {
      valid: false,
      reason: `Sequence break: expected ${expectedSequence}, got ${nextEnvelope.deviceSequenceNumber}`,
    };
  }

  const expectedPreviousHash = await computeEventHash(previousEnvelope, cryptoPort);
  if (nextEnvelope.previousEventHash !== expectedPreviousHash) {
    return {
      valid: false,
      reason: `Hash chain break: expected ${expectedPreviousHash}, got ${nextEnvelope.previousEventHash}`,
    };
  }

  return { valid: true };
}

export interface CreateEventParams extends Omit<EventEnvelope, 'deviceSequenceNumber' | 'previousEventHash' | 'claimedTime' | 'monotonicMs' | 'bootId' | 'signature'> {
  claimedTime?: string;
  monotonicMs?: number;
  bootId?: string;
  anchorId?: string | null;
}

/**
 * Helper to construct, sequence, link, and cryptographically sign a new event envelope.
 */
export async function createAndSignEvent(
  params: CreateEventParams,
  previousEnvelope: EventEnvelope | null,
  clockPort: ClockPort,
  keyStorePort: KeyStorePort,
  cryptoPort: CryptoPort
): Promise<EventEnvelope> {
  const deviceSequenceNumber = previousEnvelope ? previousEnvelope.deviceSequenceNumber + 1 : 1;
  const previousEventHash = previousEnvelope
    ? await computeEventHash(previousEnvelope, cryptoPort)
    : GENESIS_HASH;

  const claimedTime = params.claimedTime ?? clockPort.nowWallClock();
  const monotonicMs = params.monotonicMs ?? clockPort.nowMonotonicMs();
  const bootId = params.bootId ?? clockPort.getBootId();

  const unsignedEnvelope: Omit<EventEnvelope, 'signature'> = {
    ...params,
    deviceSequenceNumber,
    previousEventHash,
    claimedTime,
    monotonicMs,
    bootId,
  };

  const signature = await signEventEnvelope(unsignedEnvelope, keyStorePort, cryptoPort);

  return {
    ...unsignedEnvelope,
    signature,
  };
}

