/**
 * Sync Push Engine
 * 
 * Manages outbound batch dispatching to POST /sync/events with exponential backoff,
 * jitter, per-event acknowledgement, and resumability.
 */
import type { NetworkPort } from '../ports/network.port';
import type { KeyStorePort } from '../ports/keystore.port';
import type { ClockPort } from '../ports/clock.port';
import { OutboxStateMachine } from '../outbox/state-machine';
import type { OutboxItem } from '../outbox/types';

export interface BackoffConfig {
  baseDelayMs: number;
  maxDelayMs: number;
  factor: number;
  jitterRatio: number; // e.g. 0.2 for +/- 20%
}

export const DEFAULT_BACKOFF_CONFIG: BackoffConfig = {
  baseDelayMs: 1000,
  maxDelayMs: 30000,
  factor: 2,
  jitterRatio: 0.2,
};

export interface PushResult {
  totalProcessed: number;
  acknowledgedCount: number;
  rejectedCount: number;
  quarantinedCount: number;
  networkError?: string;
}

export class PushEngine {
  private consecutiveFailures = 0;
  private nextRetryTimeMs = 0;

  constructor(
    private readonly outbox: OutboxStateMachine,
    private readonly network: NetworkPort,
    private readonly keyStore: KeyStorePort,
    private readonly clock: ClockPort,
    private readonly syncEventsEndpoint: string,
    private readonly backoffConfig: BackoffConfig = DEFAULT_BACKOFF_CONFIG
  ) {}

  /**
   * Calculates exponential backoff delay with jitter.
   */
  calculateBackoffMs(consecutiveFailures: number): number {
    const rawDelay = Math.min(
      this.backoffConfig.baseDelayMs * Math.pow(this.backoffConfig.factor, consecutiveFailures),
      this.backoffConfig.maxDelayMs
    );
    // Apply jitter: between (1 - jitterRatio) and (1 + jitterRatio)
    const jitterFactor = 1 + (Math.random() * 2 - 1) * this.backoffConfig.jitterRatio;
    return Math.floor(rawDelay * jitterFactor);
  }

  isBackoffActive(): boolean {
    return this.clock.nowWallMs() < this.nextRetryTimeMs;
  }

  resetBackoff(): void {
    this.consecutiveFailures = 0;
    this.nextRetryTimeMs = 0;
  }

  /**
   * Executes a single push cycle for a batch of pending outbox items.
   */
  async pushBatch(batchSize = 100): Promise<PushResult> {
    if (this.isBackoffActive()) {
      return {
        totalProcessed: 0,
        acknowledgedCount: 0,
        rejectedCount: 0,
        quarantinedCount: 0,
        networkError: 'Backoff active',
      };
    }

    const items = await this.outbox.getPendingBatch(batchSize);
    if (items.length === 0) {
      return { totalProcessed: 0, acknowledgedCount: 0, rejectedCount: 0, quarantinedCount: 0 };
    }

    const itemIds = items.map((i) => i.id);
    await this.outbox.markSending(itemIds);

    const deviceId = await this.keyStore.getDeviceId();
    const payload = {
      batchId: `batch-${this.clock.nowWallMs()}-${items.length}`,
      deviceId,
      syncDeviceMonotonicMs: this.clock.nowMonotonicMs(),
      syncBootId: this.clock.getBootId(),
      events: items.map((i) => i.envelope),
    };

    try {
      const response = await this.network.send({
        method: 'POST',
        url: this.syncEventsEndpoint,
        headers: {
          'Content-Type': 'application/json',
          'X-Device-Id': deviceId,
        },
        body: payload,
      });

      if (response.status >= 200 && response.status < 300) {
        this.resetBackoff();
        const results = Array.isArray(response.data?.results) ? response.data.results : [];
        let acknowledgedCount = 0;
        let rejectedCount = 0;
        let quarantinedCount = 0;

        // Map results by eventId
        const resultMap = new Map<string, { status: string; reasons?: string[] }>();
        for (const res of results) {
          resultMap.set(res.id, res);
        }

        for (const item of items) {
          const res = resultMap.get(item.id);
          const status = res?.status || 'accepted';

          if (status === 'accepted' || status === 'duplicate' || status === 'ignored') {
            await this.outbox.markAcknowledged(item.id);
            acknowledgedCount++;
          } else if (status === 'quarantined') {
            await this.outbox.markQuarantined(item.id, (res?.reasons || []).join('; '));
            quarantinedCount++;
          } else {
            await this.outbox.markRejected(item.id, (res?.reasons || ['Rejected by server']).join('; '));
            rejectedCount++;
          }
        }

        return {
          totalProcessed: items.length,
          acknowledgedCount,
          rejectedCount,
          quarantinedCount,
        };
      }

      // HTTP Error from server (e.g. 500 or 503)
      throw new Error(`Server returned HTTP ${response.status}`);
    } catch (err: any) {
      // Revert in-flight SENDING items back to PENDING so next push can resume
      await this.outbox.recoverFromCrash();

      this.consecutiveFailures++;
      const backoffMs = this.calculateBackoffMs(this.consecutiveFailures);
      this.nextRetryTimeMs = this.clock.nowWallMs() + backoffMs;

      return {
        totalProcessed: items.length,
        acknowledgedCount: 0,
        rejectedCount: 0,
        quarantinedCount: 0,
        networkError: err?.message || 'Network dispatch failed',
      };
    }
  }
}

