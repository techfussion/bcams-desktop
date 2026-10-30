import { describe, it, expect } from 'vitest';
import { OutboxStateMachine, OutboxStatus } from '../src/outbox';
import { FakeStorage } from '../src/harness/fake-storage';
import { FakeClock } from '../src/harness/fake-clock';
import { GENESIS_HASH } from '../src/canonical';
import type { EventEnvelope } from '../src/events/types';

describe('Outbox State Machine & Crash Safety', () => {
  const clock = new FakeClock();
  const storage = new FakeStorage();
  const outbox = new OutboxStateMachine(storage, clock);

  const mockEnvelope = (id: string, seq: number): EventEnvelope => ({
    eventId: id,
    eventType: 'ATTENDANCE_CAPTURE',
    deviceSequenceNumber: seq,
    previousEventHash: GENESIS_HASH,
    claimedTime: clock.nowWallClock(),
    monotonicMs: clock.nowMonotonicMs(),
    bootId: clock.getBootId(),
    signature: 'mock-sig',
  });

  it('enqueues events with PENDING status and retrieves sorted batches', async () => {
    storage.clear();

    await outbox.enqueue(mockEnvelope('evt-2', 2));
    await outbox.enqueue(mockEnvelope('evt-1', 1));
    await outbox.enqueue(mockEnvelope('evt-3', 3));

    const batch = await outbox.getPendingBatch(10);
    expect(batch).toHaveLength(3);
    expect(batch[0].id).toBe('evt-1');
    expect(batch[1].id).toBe('evt-2');
    expect(batch[2].id).toBe('evt-3');
    expect(batch.every((b) => b.status === OutboxStatus.PENDING)).toBe(true);
  });

  it('atomically transitions PENDING items to SENDING', async () => {
    storage.clear();

    await outbox.enqueue(mockEnvelope('evt-1', 1));
    await outbox.enqueue(mockEnvelope('evt-2', 2));

    await outbox.markSending(['evt-1', 'evt-2']);

    const item1 = await outbox.getItem('evt-1');
    const item2 = await outbox.getItem('evt-2');

    expect(item1?.status).toBe(OutboxStatus.SENDING);
    expect(item1?.attempts).toBe(1);
    expect(item2?.status).toBe(OutboxStatus.SENDING);
  });

  it('recovers from crash: resets SENDING items to PENDING', async () => {
    storage.clear();

    await outbox.enqueue(mockEnvelope('evt-1', 1));
    await outbox.enqueue(mockEnvelope('evt-2', 2));
    await outbox.markSending(['evt-1', 'evt-2']);

    // Simulate crash before server ACK
    const recovered = await outbox.recoverFromCrash();
    expect(recovered).toBe(2);

    const pending = await outbox.getPendingBatch();
    expect(pending).toHaveLength(2);
    expect(pending.every((p) => p.status === OutboxStatus.PENDING)).toBe(true);
  });

  it('transitions items to ACKNOWLEDGED, REJECTED, and QUARANTINED', async () => {
    storage.clear();

    await outbox.enqueue(mockEnvelope('evt-1', 1));
    await outbox.enqueue(mockEnvelope('evt-2', 2));
    await outbox.enqueue(mockEnvelope('evt-3', 3));

    await outbox.markAcknowledged('evt-1');
    await outbox.markRejected('evt-2', 'Student not enrolled');
    await outbox.markQuarantined('evt-3', 'Sequence gap pending');

    const item1 = await outbox.getItem('evt-1');
    const item2 = await outbox.getItem('evt-2');
    const item3 = await outbox.getItem('evt-3');

    expect(item1?.status).toBe(OutboxStatus.ACKNOWLEDGED);
    expect(item2?.status).toBe(OutboxStatus.REJECTED);
    expect(item2?.error).toBe('Student not enrolled');
    expect(item3?.status).toBe(OutboxStatus.QUARANTINED);
  });

  it('allows deletion strictly for ACKNOWLEDGED items only', async () => {
    storage.clear();

    await outbox.enqueue(mockEnvelope('evt-pending', 1));
    await outbox.enqueue(mockEnvelope('evt-acked', 2));
    await outbox.markAcknowledged('evt-acked');

    // Deleting ACKNOWLEDGED item succeeds
    await outbox.deleteItem('evt-acked');
    expect(await outbox.getItem('evt-acked')).toBeNull();

    // Deleting PENDING item throws
    await expect(outbox.deleteItem('evt-pending')).rejects.toThrow(
      /Cannot delete outbox item 'evt-pending' in status 'PENDING'/
    );
  });
});

