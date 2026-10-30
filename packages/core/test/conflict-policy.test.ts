import { describe, it, expect } from 'vitest';
import {
  ConflictPolicy,
  DerivedSessionStatus,
  type DerivedSessionState,
} from '../src/conflict/conflict-policy';
import { GENESIS_HASH } from '../src/canonical';
import type { EventEnvelope } from '../src/events/types';

describe('Conflict Policy & Session Derivation (Requirement 6)', () => {
  const createMockEnvelope = (type: string, seq: number, extra: Partial<EventEnvelope> = {}): EventEnvelope => ({
    eventId: `evt-${seq}`,
    eventType: type,
    deviceSequenceNumber: seq,
    previousEventHash: GENESIS_HASH,
    claimedTime: new Date(1793350800000 + seq * 1000).toISOString(),
    monotonicMs: seq * 1000,
    bootId: 'boot-1',
    signature: 'sig',
    sessionId: 'session-xyz',
    ...extra,
  });

  it('derives session lifecycle states deterministically from fact stream', () => {
    const events: EventEnvelope[] = [
      createMockEnvelope('SESSION_CREATE', 1, { courseOfferingId: 'course-1', lecturerId: 'lec-1' }),
      createMockEnvelope('SESSION_AUTHORIZE', 2, { conductingLecturerId: 'lec-1' }),
      createMockEnvelope('SESSION_ACTIVATE', 3),
      createMockEnvelope('ATTENDANCE_CAPTURE', 4, { studentId: 'stu-1' }),
      createMockEnvelope('ATTENDANCE_CAPTURE', 5, { studentId: 'stu-2' }),
      createMockEnvelope('SESSION_CLOSE', 6, { closureReason: 'Class completed' }),
    ];

    const state = ConflictPolicy.deriveSessionState('session-xyz', events);
    expect(state).not.toBeNull();
    expect(state?.status).toBe(DerivedSessionStatus.CLOSED);
    expect(state?.attendanceCount).toBe(2);
    expect(state?.closureReason).toBe('Class completed');
    expect(state?.closedAt).toBe(events[5].claimedTime);
  });

  it('enforces that a session belongs strictly to the device that opened it', () => {
    const session: DerivedSessionState = {
      sessionId: 'session-123',
      owningDeviceId: 'device-workstation-01',
      status: DerivedSessionStatus.ACTIVE,
      attendanceCount: 10,
      events: [],
      createdAt: '2026-10-30T09:00:00.000Z',
    };

    // Opening device is allowed
    const validCheck = ConflictPolicy.assertSessionOwnership(session, 'device-workstation-01');
    expect(validCheck.allowed).toBe(true);

    // Foreign device is rejected
    const foreignCheck = ConflictPolicy.assertSessionOwnership(session, 'device-workstation-99');
    expect(foreignCheck.allowed).toBe(false);
    expect(foreignCheck.error).toContain('does not own session');
  });

  it('handles partial lifecycle streams (e.g. AUTHORIZED awaiting start)', () => {
    const events: EventEnvelope[] = [
      createMockEnvelope('SESSION_CREATE', 1),
      createMockEnvelope('SESSION_AUTHORIZE', 2, { substituteLecturerId: 'sub-lec-2' }),
    ];

    const state = ConflictPolicy.deriveSessionState('session-xyz', events);
    expect(state?.status).toBe(DerivedSessionStatus.AUTHORIZED);
    expect(state?.substituteLecturerId).toBe('sub-lec-2');
    expect(state?.attendanceCount).toBe(0);
  });
});

