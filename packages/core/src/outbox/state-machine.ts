/**
 * Outbox State Machine
 * 
 * Provides crash-resilient transitions for outgoing events:
 * PENDING -> SENDING -> ACKNOWLEDGED / REJECTED / QUARANTINED.
 * Deletion is permitted strictly after per-event server acknowledgement.
 */
import type { StoragePort } from '../ports/storage.port.js';
import type { ClockPort } from '../ports/clock.port.js';
import type { EventEnvelope } from '../events/types.js';
import { OutboxStatus, type OutboxItem } from './types.js';

export const OUTBOX_TABLE = 'outbox';

export class OutboxStateMachine {
  constructor(
    private readonly storage: StoragePort,
    private readonly clock: ClockPort
  ) {}

  /**
   * Enqueues an event envelope with PENDING status.
   */
  async enqueue(envelope: EventEnvelope): Promise<OutboxItem> {
    const now = this.clock.nowWallClock();
    const item: OutboxItem = {
      id: envelope.eventId,
      envelope,
      status: OutboxStatus.PENDING,
      attempts: 0,
      createdAt: now,
      updatedAt: now,
    };

    await this.storage.put(OUTBOX_TABLE, item.id, item);
    return item;
  }

  /**
   * Returns up to `batchSize` items currently in PENDING status,
   * sorted strictly by deviceSequenceNumber ascending.
   */
  async getPendingBatch(batchSize = 100): Promise<OutboxItem[]> {
    const all = await this.storage.list<OutboxItem>(
      OUTBOX_TABLE,
      (item) => item.status === OutboxStatus.PENDING
    );

    return all
      .sort((a, b) => a.envelope.deviceSequenceNumber - b.envelope.deviceSequenceNumber)
      .slice(0, batchSize);
  }

  /**
   * Transitions a set of items from PENDING to SENDING in a single atomic transaction.
   */
  async markSending(itemIds: string[]): Promise<void> {
    const now = this.clock.nowWallClock();

    await this.storage.transaction(async (tx) => {
      for (const id of itemIds) {
        const item = await tx.get<OutboxItem>(OUTBOX_TABLE, id);
        if (item && item.status === OutboxStatus.PENDING) {
          const updated: OutboxItem = {
            ...item,
            status: OutboxStatus.SENDING,
            attempts: item.attempts + 1,
            lastAttemptAt: now,
            updatedAt: now,
          };
          await tx.put(OUTBOX_TABLE, id, updated);
        }
      }
    });
  }

  /**
   * Transitions an item to ACKNOWLEDGED after explicit server acceptance.
   */
  async markAcknowledged(itemId: string): Promise<void> {
    const now = this.clock.nowWallClock();

    await this.storage.transaction(async (tx) => {
      const item = await tx.get<OutboxItem>(OUTBOX_TABLE, itemId);
      if (item) {
        const updated: OutboxItem = {
          ...item,
          status: OutboxStatus.ACKNOWLEDGED,
          error: null,
          updatedAt: now,
        };
        await tx.put(OUTBOX_TABLE, itemId, updated);
      }
    });
  }

  /**
   * Transitions an item to REJECTED with an unrecoverable domain violation.
   */
  async markRejected(itemId: string, reason: string): Promise<void> {
    const now = this.clock.nowWallClock();

    await this.storage.transaction(async (tx) => {
      const item = await tx.get<OutboxItem>(OUTBOX_TABLE, itemId);
      if (item) {
        const updated: OutboxItem = {
          ...item,
          status: OutboxStatus.REJECTED,
          error: reason,
          updatedAt: now,
        };
        await tx.put(OUTBOX_TABLE, itemId, updated);
      }
    });
  }

  /**
   * Transitions an item to QUARANTINED (e.g. sequence gap or hash mismatch).
   */
  async markQuarantined(itemId: string, reason: string): Promise<void> {
    const now = this.clock.nowWallClock();

    await this.storage.transaction(async (tx) => {
      const item = await tx.get<OutboxItem>(OUTBOX_TABLE, itemId);
      if (item) {
        const updated: OutboxItem = {
          ...item,
          status: OutboxStatus.QUARANTINED,
          error: reason,
          updatedAt: now,
        };
        await tx.put(OUTBOX_TABLE, itemId, updated);
      }
    });
  }

  /**
   * Crash recovery: resets any items stuck in SENDING back to PENDING.
   * Invoked upon application launch or network worker initialization.
   */
  async recoverFromCrash(): Promise<number> {
    const now = this.clock.nowWallClock();
    let recoveredCount = 0;

    await this.storage.transaction(async (tx) => {
      const inFlight = await tx.list<OutboxItem>(
        OUTBOX_TABLE,
        (item) => item.status === OutboxStatus.SENDING
      );

      for (const item of inFlight) {
        const updated: OutboxItem = {
          ...item,
          status: OutboxStatus.PENDING,
          updatedAt: now,
        };
        await tx.put(OUTBOX_TABLE, item.id, updated);
        recoveredCount++;
      }
    });

    return recoveredCount;
  }

  /**
   * Strictly deletes an outbox item only if it has been ACKNOWLEDGED by the server.
   * Throws an error if attempting to delete unacknowledged items.
   */
  async deleteItem(itemId: string): Promise<void> {
    const item = await this.storage.get<OutboxItem>(OUTBOX_TABLE, itemId);
    if (!item) return;

    if (item.status !== OutboxStatus.ACKNOWLEDGED) {
      throw new Error(
        `Cannot delete outbox item '${itemId}' in status '${item.status}'. Only ACKNOWLEDGED items may be deleted.`
      );
    }

    await this.storage.delete(OUTBOX_TABLE, itemId);
  }

  async getItem(itemId: string): Promise<OutboxItem | null> {
    return this.storage.get<OutboxItem>(OUTBOX_TABLE, itemId);
  }

  async listAll(): Promise<OutboxItem[]> {
    return this.storage.list<OutboxItem>(OUTBOX_TABLE);
  }
}

