import { describe, it, expect } from 'vitest';
import { PushEngine } from '../src/sync/push-engine';
import { PullEngine, SYNC_META_TABLE, PULL_CURSOR_KEY } from '../src/sync/pull-engine';
import { SyncOrchestrator } from '../src/sync/sync-orchestrator';
import { OutboxStateMachine, OutboxStatus } from '../src/outbox';
import { FakeStorage } from '../src/harness/fake-storage';
import { FakeClock } from '../src/harness/fake-clock';
import { FakeNetwork } from '../src/harness/fake-network';
import { FakeKeyStore } from '../src/harness/fake-keystore';
import { GENESIS_HASH } from '../src/canonical';
import type { EventEnvelope } from '../src/events/types';

describe('Sync Engine — Push, Pull & Backoff', () => {
  const clock = new FakeClock();
  const storage = new FakeStorage();
  const network = new FakeNetwork();
  const keyStore = new FakeKeyStore();
  const outbox = new OutboxStateMachine(storage, clock);

  const pushEndpoint = 'http://backend/api/v1/sync/events';
  const pullEndpoint = 'http://backend/api/v1/sync/pull';

  const pushEngine = new PushEngine(outbox, network, keyStore, clock, pushEndpoint);
  const pullEngine = new PullEngine(storage, network, keyStore, pullEndpoint);
  const orchestrator = new SyncOrchestrator(pushEngine, pullEngine, outbox);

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

  it('pushes pending outbox batch and processes per-event acknowledgements', async () => {
    storage.clear();
    network.clearHistory();

    await outbox.enqueue(mockEnvelope('evt-1', 1));
    await outbox.enqueue(mockEnvelope('evt-2', 2));

    network.registerRoute(pushEndpoint, (req) => {
      const events: EventEnvelope[] = req.body.events;
      return {
        status: 200,
        data: {
          results: events.map((e) => ({ id: e.eventId, status: 'accepted' })),
        },
      };
    });

    const res = await pushEngine.pushBatch();
    expect(res.totalProcessed).toBe(2);
    expect(res.acknowledgedCount).toBe(2);

    const item1 = await outbox.getItem('evt-1');
    const item2 = await outbox.getItem('evt-2');
    expect(item1?.status).toBe(OutboxStatus.ACKNOWLEDGED);
    expect(item2?.status).toBe(OutboxStatus.ACKNOWLEDGED);
  });

  it('applies exponential backoff on network failure and resumes gracefully', async () => {
    storage.clear();
    await outbox.enqueue(mockEnvelope('evt-fail', 1));

    network.goOffline();

    const failedPush = await pushEngine.pushBatch();
    expect(failedPush.networkError).toBeDefined();
    expect(pushEngine.isBackoffActive()).toBe(true);

    // Items revert from SENDING back to PENDING for crash safety
    const item = await outbox.getItem('evt-fail');
    expect(item?.status).toBe(OutboxStatus.PENDING);

    // Subsequent immediate push is blocked by active backoff
    const blockedPush = await pushEngine.pushBatch();
    expect(blockedPush.networkError).toBe('Backoff active');

    // Advance clock past backoff window & reconnect network
    clock.advance(60000);
    network.goOnline();
    network.registerRoute(pushEndpoint, () => ({
      status: 200,
      data: { results: [{ id: 'evt-fail', status: 'accepted' }] },
    }));

    const resumedPush = await pushEngine.pushBatch();
    expect(resumedPush.acknowledgedCount).toBe(1);
    expect((await outbox.getItem('evt-fail'))?.status).toBe(OutboxStatus.ACKNOWLEDGED);
  });

  it('pulls delta changes with tombstones and updates high-water mark cursor', async () => {
    storage.clear();

    // Initial state
    await storage.put('Course', 'csc101', { id: 'csc101', code: 'CSC 101', title: 'Intro to CS' });

    network.registerRoute(pullEndpoint, (req) => {
      return {
        status: 200,
        data: {
          changes: [
            {
              id: 'cl-1',
              sequenceNumber: '501',
              entityType: 'Course',
              entityId: 'csc102',
              operation: 'CREATE',
              payload: { id: 'csc102', code: 'CSC 102', title: 'Data Structures' },
            },
            {
              id: 'cl-2',
              sequenceNumber: '502',
              entityType: 'Course',
              entityId: 'csc101',
              operation: 'DELETE',
              payload: {},
              deletedAt: '2026-10-30T10:00:00.000Z', // Tombstone
            },
          ],
          latestSequenceNumber: '502',
          hasMore: false,
        },
      };
    });

    const pullResult = await pullEngine.pullChanges();
    expect(pullResult.appliedCount).toBe(2);
    expect(pullResult.latestCursor).toBe('502');

    // csc102 was inserted
    const csc102 = await storage.get('Course', 'csc102');
    expect(csc102?.code).toBe('CSC 102');

    // csc101 was deleted via tombstone
    const csc101 = await storage.get('Course', 'csc101');
    expect(csc101).toBeNull();

    // Cursor high-water mark persisted
    const savedCursor = await storage.get(SYNC_META_TABLE, PULL_CURSOR_KEY);
    expect(savedCursor).toBe('502');
  });
});

