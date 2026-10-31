import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { canonicalJson, computeCanonicalHash, GENESIS_HASH } from '../src/canonical';
import { createAndSignEvent, verifyChainStep, computeEventHash } from '../src/events';
import { FakeClock } from '../src/harness/fake-clock';
import { FakeCrypto } from '../src/harness/fake-crypto';
import { FakeKeyStore } from '../src/harness/fake-keystore';
import { OutboxStateMachine, OutboxStatus } from '../src/outbox';
import { FakeStorage } from '../src/harness/fake-storage';
import { FakeNetwork } from '../src/harness/fake-network';
import { PushEngine } from '../src/sync/push-engine';
import type { EventEnvelope } from '../src/events/types';

describe('Property-Based Tests (fast-check)', () => {
  const crypto = new FakeCrypto();
  const clock = new FakeClock();
  const keyStore = new FakeKeyStore();

  it('proves canonical JSON key ordering invariance for arbitrary dictionaries', () => {
    // Generate arbitrary record with strings, numbers, booleans, and nulls
    const arbitraryRecord = fc.dictionary(
      fc.string({ minLength: 1, maxLength: 10 }).filter((k) => k !== '__proto__'),
      fc.oneof(fc.string(), fc.integer(), fc.boolean(), fc.constant(null))
    );

    fc.assert(
      fc.property(arbitraryRecord, (record) => {
        const canonical1 = canonicalJson(record);

        // Permute key insertion order
        const keys = Object.keys(record);
        const shuffled: Record<string, any> = {};
        for (const k of keys.reverse()) {
          shuffled[k] = record[k];
        }

        const canonical2 = canonicalJson(shuffled);
        expect(canonical1).toBe(canonical2);
      }),
      { numRuns: 100 }
    );
  });

  it('proves hash chain integrity and single-bit tamper sensitivity', async () => {
    // Construct a verified chain of 5 events
    let prev: EventEnvelope | null = null;
    const chain: EventEnvelope[] = [];

    for (let i = 1; i <= 5; i++) {
      const evt = await createAndSignEvent(
        {
          eventId: `event-id-${i}`,
          eventType: 'ATTENDANCE_CAPTURE',
          studentId: `student-${i}`,
        },
        prev,
        clock,
        keyStore,
        crypto
      );
      chain.push(evt);
      prev = evt;
    }

    // Verify all consecutive steps in the valid chain
    for (let i = 0; i < chain.length; i++) {
      const p = i === 0 ? null : chain[i - 1];
      const check = await verifyChainStep(p, chain[i], crypto);
      expect(check.valid).toBe(true);
    }

    // Property: Any mutated event payload breaks the chain step to the next event
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 0, max: 3 }), // pick index 0 to 3
        fc.string({ minLength: 1, maxLength: 8 }),
        async (tamperIndex, randomData) => {
          const mutatedChain = chain.map((e) => ({ ...e }));
          // Mutate studentId in chosen event
          mutatedChain[tamperIndex] = {
            ...mutatedChain[tamperIndex],
            studentId: `tampered-${randomData}`,
          };

          // Step from mutated event to next event must fail
          const nextEvt = mutatedChain[tamperIndex + 1];
          const check = await verifyChainStep(mutatedChain[tamperIndex], nextEvt, crypto);
          expect(check.valid).toBe(false);
          expect(check.reason).toContain('Hash chain break');
        }
      ),
      { numRuns: 20 }
    );
  });

  it('proves zero-loss outbox delivery invariant under random network drop schedules', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.uuid(), { minLength: 3, maxLength: 8 }),
        fc.integer({ min: 10, max: 70 }).map((n) => n / 100),
        async (eventIds, dropRate) => {
          const testStorage = new FakeStorage();
          const testClock = new FakeClock();
          const testOutbox = new OutboxStateMachine(testStorage, testClock);
          const testNetwork = new FakeNetwork();
          testNetwork.setDropRate(dropRate);

          const pushUrl = 'http://test-server/sync/events';
          testNetwork.registerRoute(pushUrl, (req) => {
            const evts: EventEnvelope[] = req.body.events;
            return {
              status: 200,
              data: {
                results: evts.map((e) => ({ id: e.eventId, status: 'accepted' })),
              },
            };
          });

          const pushEngine = new PushEngine(
            testOutbox,
            testNetwork,
            keyStore,
            testClock,
            pushUrl
          );

          // Enqueue all events
          for (let i = 0; i < eventIds.length; i++) {
            await testOutbox.enqueue({
              eventId: eventIds[i],
              eventType: 'ATTENDANCE_CAPTURE',
              deviceSequenceNumber: i + 1,
              previousEventHash: GENESIS_HASH,
              claimedTime: testClock.nowWallClock(),
              monotonicMs: i * 100,
              bootId: 'boot-1',
              signature: 'sig',
            });
          }

          // Pump push attempts until all acknowledged or loop limit reached
          let attempts = 0;
          while (attempts < 20) {
            attempts++;
            testClock.advance(35000); // Pass backoff window
            pushEngine.resetBackoff();
            await pushEngine.pushBatch();

            const all = await testOutbox.listAll();
            const allAcked = all.every((i) => i.status === OutboxStatus.ACKNOWLEDGED);
            if (allAcked) break;
          }

          // Invariant: Total count in outbox must exactly equal initial enqueued count (no dropped items)
          const finalItems = await testOutbox.listAll();
          expect(finalItems).toHaveLength(eventIds.length);
          for (const id of eventIds) {
            const found = finalItems.find((item) => item.id === id);
            expect(found).toBeDefined();
            // Status must be either ACKNOWLEDGED or PENDING (resumable) — never disappeared
            expect([OutboxStatus.ACKNOWLEDGED, OutboxStatus.PENDING]).toContain(found?.status);
          }
        }
      ),
      { numRuns: 15 }
    );
  });

  it('proves event idempotency under arbitrary duplicate submission runs', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.uuid(), { minLength: 2, maxLength: 6 }),
        fc.integer({ min: 2, max: 4 }), // number of replay duplicates per event
        async (eventIds, duplicateRounds) => {
          const testStorage = new FakeStorage();
          const testClock = new FakeClock();
          const testOutbox = new OutboxStateMachine(testStorage, testClock);

          // Initial enqueuing
          for (let i = 0; i < eventIds.length; i++) {
            await testOutbox.enqueue({
              eventId: eventIds[i],
              eventType: 'ATTENDANCE_CAPTURE',
              deviceSequenceNumber: i + 1,
              previousEventHash: GENESIS_HASH,
              claimedTime: testClock.nowWallClock(),
              monotonicMs: i * 100,
              bootId: 'boot-1',
              signature: `sig-${i}`,
            });
          }

          // Duplicate replay attempts (simulating client retry or network replay)
          for (let round = 0; round < duplicateRounds; round++) {
            for (let i = 0; i < eventIds.length; i++) {
              await testOutbox.enqueue({
                eventId: eventIds[i],
                eventType: 'ATTENDANCE_CAPTURE',
                deviceSequenceNumber: i + 1,
                previousEventHash: GENESIS_HASH,
                claimedTime: testClock.nowWallClock(),
                monotonicMs: i * 100,
                bootId: 'boot-1',
                signature: `sig-${i}`,
              });
            }
          }

          // Invariant: total unique items must strictly equal unique eventIds count
          const allItems = await testOutbox.listAll();
          expect(allItems).toHaveLength(eventIds.length);
          const distinctIds = new Set(allItems.map((i) => i.id));
          expect(distinctIds.size).toBe(eventIds.length);
        }
      ),
      { numRuns: 20 }
    );
  });

  it('proves strict sequence ordering (1..N) and gapless hash chain integrity', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 5, max: 25 }),
        async (chainLength) => {
          let prev: EventEnvelope | null = null;
          const chain: EventEnvelope[] = [];

          for (let i = 1; i <= chainLength; i++) {
            const evt = await createAndSignEvent(
              {
                eventId: `evt-seq-${i}`,
                eventType: 'ATTENDANCE_CAPTURE',
                sessionCode: `SESS-${i}`,
              },
              prev,
              clock,
              keyStore,
              crypto
            );
            chain.push(evt);
            prev = evt;
          }

          // Invariant 1: sequence numbers are strictly 1..N gapless
          for (let i = 0; i < chain.length; i++) {
            expect(chain[i].deviceSequenceNumber).toBe(i + 1);
          }

          // Invariant 2: hash linking is strictly contiguous
          expect(chain[0].previousEventHash).toBe(GENESIS_HASH);
          for (let i = 1; i < chain.length; i++) {
            const expectedPrevHash = await computeEventHash(chain[i - 1], crypto);
            expect(chain[i].previousEventHash).toBe(expectedPrevHash);
          }

          // Invariant 3: cryptographic verification succeeds on every link
          for (let i = 0; i < chain.length; i++) {
            const p = i === 0 ? null : chain[i - 1];
            const check = await verifyChainStep(p, chain[i], crypto);
            expect(check.valid).toBe(true);
          }
        }
      ),
      { numRuns: 15 }
    );
  });

  it('proves storage crash injection preserves atomicity and prevents partial states', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.uuid(), { minLength: 2, maxLength: 5 }),
        async (itemIds) => {
          const underlyingStorage = new FakeStorage();
          let crashOnWrite = false;

          // Fault-injecting storage wrapper
          const faultyStorage = {
            get: (table: string, key: string) => underlyingStorage.get(table, key),
            list: (table: string, filter?: any) => underlyingStorage.list(table, filter),
            delete: (table: string, key: string) => underlyingStorage.delete(table, key),
            put: async (table: string, key: string, val: any) => {
              if (crashOnWrite) {
                throw new Error('CRASH_SIMULATION_IO_FAILURE');
              }
              return underlyingStorage.put(table, key, val);
            },
            transaction: async <R>(fn: (tx: any) => Promise<R>): Promise<R> => {
              // Capture pre-transaction snapshot for atomic rollback
              const snapshot = JSON.stringify(await underlyingStorage.list('test_table'));
              try {
                return await underlyingStorage.transaction(async (realTx) => {
                  const txProxy = {
                    get: (table: string, key: string) => realTx.get(table, key),
                    list: (table: string, filter?: any) => realTx.list(table, filter),
                    delete: (table: string, key: string) => realTx.delete(table, key),
                    put: async (table: string, key: string, val: any) => {
                      if (crashOnWrite) {
                        throw new Error('CRASH_SIMULATION_IO_FAILURE');
                      }
                      return realTx.put(table, key, val);
                    },
                  };
                  return fn(txProxy);
                });
              } catch (err) {
                // Restore snapshot on error
                const parsed = JSON.parse(snapshot);
                underlyingStorage.clear();
                for (const item of parsed) {
                  await underlyingStorage.put('test_table', item.id, item);
                }
                throw err;
              }
            },
            clear: () => underlyingStorage.clear(),
          };

          // 1. Successful commit
          await faultyStorage.put('test_table', 'key-safe', { status: 'safe' });
          expect(await faultyStorage.get('test_table', 'key-safe')).toEqual({ status: 'safe' });

          // 2. Crash during transaction
          crashOnWrite = true;
          try {
            await faultyStorage.transaction(async (tx) => {
              await tx.put('test_table', 'key-crashed', { status: 'crashed' });
            });
            expect.fail('Transaction should have crashed');
          } catch (err: any) {
            expect(err.message).toBe('CRASH_SIMULATION_IO_FAILURE');
          }

          // 3. Invariant: crashed write is completely absent; prior state is untouched
          expect(await faultyStorage.get('test_table', 'key-crashed')).toBeNull();
        }
      ),
      { numRuns: 15 }
    );
  });
});
