import { describe, it, expect } from 'vitest';
import {
  createAndSignEvent,
  verifyChainStep,
  computeEventHash,
  signEventEnvelope,
  verifyEventSignature,
  getCanonicalEventPayload,
} from '../src/events';
import { FakeClock } from '../src/harness/fake-clock';
import { FakeCrypto } from '../src/harness/fake-crypto';
import { FakeKeyStore } from '../src/harness/fake-keystore';
import { GENESIS_HASH } from '../src/canonical';

describe('Event Envelope, Signing & Hash Chain', () => {
  const clock = new FakeClock();
  const crypto = new FakeCrypto();
  const keyStore = new FakeKeyStore();

  it('correctly creates and signs the initial genesis event (sequence 1)', async () => {
    const event1 = await createAndSignEvent(
      {
        eventId: '0192a5d4-7000-8000-0000-000000000001',
        eventType: 'SESSION_CREATE',
        sessionId: 'session-01',
      },
      null,
      clock,
      keyStore,
      crypto
    );

    expect(event1.deviceSequenceNumber).toBe(1);
    expect(event1.previousEventHash).toBe(GENESIS_HASH);
    expect(event1.signature).toBeDefined();

    // Verify chain step
    const check = await verifyChainStep(null, event1, crypto);
    expect(check.valid).toBe(true);

    // Verify digital signature
    const isSigValid = await verifyEventSignature(
      event1,
      await keyStore.getDevicePublicKey(),
      crypto
    );
    expect(isSigValid).toBe(true);
  });

  it('correctly creates unbroken sequential event chains', async () => {
    const event1 = await createAndSignEvent(
      { eventId: 'evt-01', eventType: 'SESSION_CREATE', sessionId: 'sess-1' },
      null,
      clock,
      keyStore,
      crypto
    );

    const event2 = await createAndSignEvent(
      { eventId: 'evt-02', eventType: 'SESSION_AUTHORIZE', sessionId: 'sess-1' },
      event1,
      clock,
      keyStore,
      crypto
    );

    const event3 = await createAndSignEvent(
      { eventId: 'evt-03', eventType: 'ATTENDANCE_CAPTURE', sessionId: 'sess-1', studentId: 'stu-1' },
      event2,
      clock,
      keyStore,
      crypto
    );

    expect(event2.deviceSequenceNumber).toBe(2);
    expect(event2.previousEventHash).toBe(await computeEventHash(event1, crypto));

    expect(event3.deviceSequenceNumber).toBe(3);
    expect(event3.previousEventHash).toBe(await computeEventHash(event2, crypto));

    const check12 = await verifyChainStep(event1, event2, crypto);
    expect(check12.valid).toBe(true);

    const check23 = await verifyChainStep(event2, event3, crypto);
    expect(check23.valid).toBe(true);
  });

  it('detects tampering of previous event hash or sequence breaks', async () => {
    const event1 = await createAndSignEvent(
      { eventId: 'evt-01', eventType: 'CLOCK_IN', staffId: 'staff-1', workDate: '2026-10-30' },
      null,
      clock,
      keyStore,
      crypto
    );

    const event2 = await createAndSignEvent(
      { eventId: 'evt-02', eventType: 'CLOCK_OUT', staffId: 'staff-1', workDate: '2026-10-30' },
      event1,
      clock,
      keyStore,
      crypto
    );

    // Tamper with previousEventHash
    const tamperedHashEvent = { ...event2, previousEventHash: 'f'.repeat(64) };
    const checkTamperedHash = await verifyChainStep(event1, tamperedHashEvent, crypto);
    expect(checkTamperedHash.valid).toBe(false);
    expect(checkTamperedHash.reason).toContain('Hash chain break');

    // Tamper with sequence number
    const tamperedSeqEvent = { ...event2, deviceSequenceNumber: 99 };
    const checkTamperedSeq = await verifyChainStep(event1, tamperedSeqEvent, crypto);
    expect(checkTamperedSeq.valid).toBe(false);
    expect(checkTamperedSeq.reason).toContain('Sequence break');
  });

  it('omits signature and wire probe container from canonical signing payload', () => {
    const fullEnvelope = {
      eventId: 'evt-1',
      eventType: 'ATTENDANCE_CAPTURE',
      deviceSequenceNumber: 1,
      previousEventHash: GENESIS_HASH,
      claimedTime: '2026-10-30T09:00:00.000Z',
      monotonicMs: 1200,
      bootId: 'boot-1',
      signature: 'MOCK_SIGNATURE',
      probe: { ciphertext: 'ENCRYPTED_PROBE_BYTES' },
      studentId: 'stu-001',
    };

    const canonical = getCanonicalEventPayload(fullEnvelope as any);
    expect(canonical.signature).toBeUndefined();
    expect(canonical.probe).toBeUndefined();
    expect(canonical.studentId).toBe('stu-001');
    expect(canonical.eventId).toBe('evt-1');
  });
});

