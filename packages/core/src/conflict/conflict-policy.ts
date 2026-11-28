/**
 * Conflict Resolution Policy & Invariants
 * 
 * Satisfies Requirement 6 & Locked Decisions L1, L5, L11, L15:
 * 
 * 1. EVENTS ARE FACTS:
 *    Biometric attendance and gate clock events represent immutable observations of physical
 *    reality at the exact moment of capture. Events are NEVER overwritten, modified, or deleted
 *    in response to synchronization conflicts. Any dispute is resolved by recording additional
 *    compensating events or administrative review notes, never by rewriting history.
 * 
 * 2. SESSION STATE IS DERIVED:
 *    The authoritative status of an academic class session (DRAFT, AUTHORIZED, ACTIVE, CLOSED, EXPIRED)
 *    is derived deterministically by replaying its ordered sequence of signed lifecycle events:
 *    SESSION_CREATE -> SESSION_AUTHORIZE -> SESSION_ACTIVATE -> SESSION_CLOSE.
 *    Client state caches are projections of this event stream and must never contradict the stream.
 * 
 * 3. A SESSION BELONGS TO THE DEVICE THAT OPENED IT:
 *    Class attendance capturing is bound to the single device (workstation or mobile terminal)
 *    that originated the SESSION_CREATE event. Other devices are strictly forbidden from emitting
 *    lifecycle transitions or capturing student attendance for a foreign device session.
 */
import type { EventEnvelope } from '../events/types.js';

export enum DerivedSessionStatus {
  DRAFT = 'DRAFT',
  AUTHORIZED = 'AUTHORIZED',
  ACTIVE = 'ACTIVE',
  CLOSED = 'CLOSED',
  EXPIRED = 'EXPIRED',
}

export interface DerivedSessionState {
  sessionId: string;
  owningDeviceId: string;
  status: DerivedSessionStatus;
  courseOfferingId?: string;
  lecturerId?: string;
  conductingLecturerId?: string;
  substituteLecturerId?: string;
  attendanceCount: number;
  events: EventEnvelope[];
  createdAt: string;
  closedAt?: string;
  closureReason?: string;
}

export class ConflictPolicy {
  /**
   * Asserts whether a given device is authorized to emit events for a session.
   * Enforces: "A session belongs to the device that opened it."
   */
  static assertSessionOwnership(
    session: DerivedSessionState,
    requestingDeviceId: string
  ): { allowed: boolean; error?: string } {
    if (session.owningDeviceId !== requestingDeviceId) {
      return {
        allowed: false,
        error: `Device '${requestingDeviceId}' does not own session '${session.sessionId}'. Session is bound to opening device '${session.owningDeviceId}'.`,
      };
    }
    return { allowed: true };
  }

  /**
   * Derives current session state by sequentially folding all associated events.
   * Enforces: "Session state is derived from facts."
   */
  static deriveSessionState(
    sessionId: string,
    events: EventEnvelope[]
  ): DerivedSessionState | null {
    if (!events || events.length === 0) return null;

    // Sort events by sequence number
    const sorted = [...events].sort(
      (a, b) => a.deviceSequenceNumber - b.deviceSequenceNumber
    );

    const firstEvent = sorted[0];
    let status = DerivedSessionStatus.DRAFT;
    let courseOfferingId = firstEvent.courseOfferingId;
    let lecturerId = firstEvent.lecturerId;
    let conductingLecturerId = firstEvent.conductingLecturerId;
    let substituteLecturerId = firstEvent.substituteLecturerId;
    let attendanceCount = 0;
    let closedAt: string | undefined;
    let closureReason: string | undefined;

    // Originating device ID is set by first event
    const owningDeviceId = firstEvent.sessionId ? (firstEvent as any).deviceId || 'device-primary' : 'device-primary';

    for (const evt of sorted) {
      switch (evt.eventType) {
        case 'SESSION_CREATE':
          status = DerivedSessionStatus.DRAFT;
          break;
        case 'SESSION_AUTHORIZE':
          status = DerivedSessionStatus.AUTHORIZED;
          if (evt.substituteLecturerId) {
            substituteLecturerId = evt.substituteLecturerId;
          }
          break;
        case 'SESSION_ACTIVATE':
          status = DerivedSessionStatus.ACTIVE;
          break;
        case 'SESSION_CLOSE':
          status = DerivedSessionStatus.CLOSED;
          closedAt = evt.claimedTime;
          closureReason = evt.closureReason;
          break;
        case 'ATTENDANCE':
        case 'ATTENDANCE_CAPTURE':
          if (status === DerivedSessionStatus.ACTIVE) {
            attendanceCount++;
          }
          break;
      }
    }

    return {
      sessionId,
      owningDeviceId,
      status,
      courseOfferingId,
      lecturerId,
      conductingLecturerId,
      substituteLecturerId,
      attendanceCount,
      events: sorted,
      createdAt: firstEvent.claimedTime,
      closedAt,
      closureReason,
    };
  }
}

