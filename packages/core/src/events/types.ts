/**
 * BCAMS Core Event Envelope & Domain Event Definitions
 * 
 * Aligned bit-for-bit with backend C1.6 / sync-events.dto.ts.
 */

export enum SyncEventType {
  ATTENDANCE = 'ATTENDANCE',
  ATTENDANCE_CAPTURE = 'ATTENDANCE_CAPTURE',
  CLOCK = 'CLOCK',
  CLOCK_IN = 'CLOCK_IN',
  CLOCK_OUT = 'CLOCK_OUT',
  SESSION_CREATE = 'SESSION_CREATE',
  SESSION_AUTHORIZE = 'SESSION_AUTHORIZE',
  SESSION_ACTIVATE = 'SESSION_ACTIVATE',
  SESSION_CLOSE = 'SESSION_CLOSE',
}

export type ClockType = 'IN' | 'OUT';

export interface EncryptedProbe {
  ciphertext: string;
  ephemeralPublicKey?: string;
  iv?: string;
  authTag?: string;
}

export interface EventCoordinates {
  latitude?: number | null;
  longitude?: number | null;
  accuracy?: number | null;
  source?: string | null;
}

export interface VenueCoordinates {
  approvedLatitude: number;
  approvedLongitude: number;
  geofenceRadiusMeters: number;
}

export interface EventEnvelope {
  /** Unique event identifier (UUID v7 recommended) */
  eventId: string;

  /** Authoritative event type */
  eventType: SyncEventType | string;

  /** Monotonic per-device sequence counter (1, 2, 3...) */
  deviceSequenceNumber: number;

  /** SHA-256 of previous canonical event, or GENESIS_HASH for sequence 1 */
  previousEventHash: string;

  /** Device wall-clock time formatted as ISO-8601 */
  claimedTime: string;

  /** Monotonic time offset in milliseconds at event creation */
  monotonicMs: number;

  /** Host OS boot session ID */
  bootId: string;

  /** ID of calibration time anchor active at event creation */
  anchorId?: string | null;

  /** ECDSA P-256 digital signature over canonical event bytes (excluding signature and probe) */
  signature: string;

  // Domain specifics - Class Sessions
  sessionId?: string;
  studentId?: string;
  capturedLatitude?: number;
  capturedLongitude?: number;
  accuracy?: number;
  source?: string;
  coordinates?: EventCoordinates;

  // Session lifecycle specifics
  capturerStudentId?: string;
  sessionCapturerId?: string;
  courseOfferingId?: string;
  venueCoordinates?: VenueCoordinates;
  lecturerId?: string;
  conductingLecturerId?: string;
  substituteLecturerId?: string;
  closureReason?: string;

  // Gate Turnstile specifics
  staffId?: string;
  workDate?: string; // YYYY-MM-DD
  clockType?: ClockType;

  // Hardware and biometrics
  scannerSerial?: string;
  matchScore?: number | null;
  engineVersion?: string | null;
  policyVersion?: number;
  probeHash?: string | null;
  probe?: EncryptedProbe | null;
  probeMinutiae?: string;
}

