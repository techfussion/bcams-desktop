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

  describe('HTTP Error-Class Scenarios (Requirement 9)', () => {
    it('handles HTTP 401 Unauthorized by halting dispatch without spamming server', async () => {
      storage.clear();
      await outbox.enqueue(mockEnvelope('evt-401', 1));
      network.registerRoute(pushEndpoint, () => ({
        status: 401,
        data: { message: 'Unauthorized: access token expired' },
      }));

      const res = await pushEngine.pushBatch();
      expect(res.statusCode).toBe(401);
      expect(res.errorCode).toBe('UNAUTHORIZED');
      expect(res.acknowledgedCount).toBe(0);

      // Event reverted to PENDING for when user re-authenticates
      const item = await outbox.getItem('evt-401');
      expect(item?.status).toBe(OutboxStatus.PENDING);
    });

    it('handles HTTP 403 Forbidden when device is suspended or revoked', async () => {
      storage.clear();
      await outbox.enqueue(mockEnvelope('evt-403', 1));
      network.registerRoute(pushEndpoint, () => ({
        status: 403,
        data: { message: 'Forbidden: device suspended' },
      }));

      const res = await pushEngine.pushBatch();
      expect(res.statusCode).toBe(403);
      expect(res.errorCode).toBe('FORBIDDEN');
      expect(res.acknowledgedCount).toBe(0);
      expect((await outbox.getItem('evt-403'))?.status).toBe(OutboxStatus.PENDING);
    });

    it('handles HTTP 409 Conflict on batch collision or sequence gap', async () => {
      storage.clear();
      await outbox.enqueue(mockEnvelope('evt-409', 1));
      network.registerRoute(pushEndpoint, () => ({
        status: 409,
        data: { message: 'Conflict: sequence gap detected' },
      }));

      const res = await pushEngine.pushBatch();
      expect(res.statusCode).toBe(409);
      expect(res.errorCode).toBe('CONFLICT');
      expect(res.acknowledgedCount).toBe(0);
      expect((await outbox.getItem('evt-409'))?.status).toBe(OutboxStatus.PENDING);
    });

    it('handles HTTP 413 Payload Too Large by suggesting batch bisection', async () => {
      storage.clear();
      await outbox.enqueue(mockEnvelope('evt-413', 1));
      network.registerRoute(pushEndpoint, () => ({
        status: 413,
        data: { message: 'Payload too large' },
      }));

      const res = await pushEngine.pushBatch(100);
      expect(res.statusCode).toBe(413);
      expect(res.errorCode).toBe('PAYLOAD_TOO_LARGE');
      expect(res.suggestedBatchSize).toBe(50);
      expect((await outbox.getItem('evt-413'))?.status).toBe(OutboxStatus.PENDING);
    });

    it('handles HTTP 426 Upgrade Required when client protocol is obsolete', async () => {
      storage.clear();
      await outbox.enqueue(mockEnvelope('evt-426', 1));
      network.registerRoute(pushEndpoint, () => ({
        status: 426,
        data: { message: 'Upgrade Required: protocol version 2 required' },
      }));

      const res = await pushEngine.pushBatch();
      expect(res.statusCode).toBe(426);
      expect(res.errorCode).toBe('UPGRADE_REQUIRED');
      expect((await outbox.getItem('evt-426'))?.status).toBe(OutboxStatus.PENDING);
    });

    it('handles HTTP 429 Too Many Requests and honors Retry-After header', async () => {
      storage.clear();
      pushEngine.resetBackoff();
      await outbox.enqueue(mockEnvelope('evt-429', 1));
      network.registerRoute(pushEndpoint, () => ({
        status: 429,
        headers: { 'retry-after': '45' },
        data: { message: 'Rate limit exceeded' },
      }));

      const res = await pushEngine.pushBatch();
      expect(res.statusCode).toBe(429);
      expect(res.errorCode).toBe('RATE_LIMITED');
      expect(res.retryAfterMs).toBe(45000);
      expect(pushEngine.isBackoffActive()).toBe(true);

      // Blocked by Retry-After
      const blockedRes = await pushEngine.pushBatch();
      expect(blockedRes.networkError).toBe('Backoff active');

      // Advance clock past 45s
      clock.advance(46000);
      expect(pushEngine.isBackoffActive()).toBe(false);
    });
  });

  describe('Storage Crash Fault Injection at Boundaries (Requirement 9)', () => {
    it('proves transactional atomicity when crash occurs during state transition', async () => {
      storage.clear();
      await outbox.enqueue(mockEnvelope('evt-crash-1', 1));

      // Create a crashing proxy around storage that faults during put
      let shouldCrash = true;
      const faultStorage = {
        ...storage,
        get: storage.get.bind(storage),
        put: storage.put.bind(storage),
        delete: storage.delete.bind(storage),
        list: storage.list.bind(storage),
        transaction: async <R>(fn: any) => {
          return storage.transaction(async (realTx) => {
            const faultTx = {
              get: realTx.get.bind(realTx),
              put: async (table: string, key: string, value: any) => {
                if (shouldCrash && key === 'evt-crash-1') {
                  throw new Error('SIMULATED_POWER_FAILURE_DURING_PUT');
                }
                return realTx.put(table, key, value);
              },
              delete: realTx.delete.bind(realTx),
              list: realTx.list.bind(realTx),
            };
            return fn(faultTx);
          });
        },
      };

      const faultOutbox = new OutboxStateMachine(faultStorage as any, clock);

      // Transition attempts to mark sending; failure must rollback cleanly
      await expect(faultOutbox.markSending(['evt-crash-1'])).rejects.toThrow('SIMULATED_POWER_FAILURE_DURING_PUT');

      // Original state in storage must remain intact
      const itemAfterCrash = await outbox.getItem('evt-crash-1');
      expect(itemAfterCrash?.status).toBe(OutboxStatus.PENDING);

      // Now disable crash and verify normal recovery
      shouldCrash = false;
      await faultOutbox.markSending(['evt-crash-1']);
      expect((await outbox.getItem('evt-crash-1'))?.status).toBe(OutboxStatus.SENDING);
    });
  });

  describe('Outbox Ordering & Idempotency Properties (Requirement 9)', () => {
    it('maintains strict gapless sequence numbering and FIFO ordering', async () => {
      storage.clear();
      const count = 25;
      for (let i = 1; i <= count; i++) {
        await outbox.enqueue(mockEnvelope(`seq-evt-${i}`, i));
      }

      const pendingBatch = await outbox.getPendingBatch(50);
      expect(pendingBatch).toHaveLength(count);

      // Assert sequences are strictly monotonically increasing 1..25
      for (let i = 0; i < count; i++) {
        expect(pendingBatch[i].envelope.deviceSequenceNumber).toBe(i + 1);
        expect(pendingBatch[i].id).toBe(`seq-evt-${i + 1}`);
      }
    });

    it('acknowledges duplicate re-submissions idempotently without state loss', async () => {
      storage.clear();
      await outbox.enqueue(mockEnvelope('dup-evt-1', 1));

      network.registerRoute(pushEndpoint, () => ({
        status: 200,
        data: { results: [{ id: 'dup-evt-1', status: 'duplicate' }] },
      }));

      // Server acknowledges as duplicate
      const res = await pushEngine.pushBatch();
      expect(res.acknowledgedCount).toBe(1);

      const item = await outbox.getItem('dup-evt-1');
      expect(item?.status).toBe(OutboxStatus.ACKNOWLEDGED);

      // Re-running push on already acknowledged items processes 0 items
      const res2 = await pushEngine.pushBatch();
      expect(res2.totalProcessed).toBe(0);
    });
  });
});

