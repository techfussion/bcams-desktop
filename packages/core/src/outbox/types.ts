/**
 * Outbox State Machine Types
 * 
 * Tracks lifecycle of queued outgoing event envelopes.
 */
import type { EventEnvelope } from '../events/types.js';

export enum OutboxStatus {
  PENDING = 'PENDING',
  SENDING = 'SENDING',
  ACKNOWLEDGED = 'ACKNOWLEDGED',
  REJECTED = 'REJECTED',
  QUARANTINED = 'QUARANTINED',
}

export interface OutboxItem {
  id: string; // Same as envelope.eventId
  envelope: EventEnvelope;
  status: OutboxStatus;
  attempts: number;
  lastAttemptAt?: string | null;
  error?: string | null;
  createdAt: string;
  updatedAt: string;
}

