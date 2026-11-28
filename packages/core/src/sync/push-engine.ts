/**
 * Sync Push Engine
 * 
 * Manages outbound batch dispatching to POST /sync/events with exponential backoff,
 * jitter, per-event acknowledgement, and resumability.
 */
import type { NetworkPort } from '../ports/network.port.js';
import type { KeyStorePort } from '../ports/keystore.port.js';
import type { ClockPort } from '../ports/clock.port.js';
import { OutboxStateMachine } from '../outbox/state-machine.js';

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

export type SyncHttpErrorCode =
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'CONFLICT'
  | 'PAYLOAD_TOO_LARGE'
  | 'UPGRADE_REQUIRED'
  | 'RATE_LIMITED'
  | 'SERVER_ERROR';

export interface PushResult {
  totalProcessed: number;
  acknowledgedCount: number;
  rejectedCount: number;
  quarantinedCount: number;
  networkError?: string;
  statusCode?: number;
  errorCode?: SyncHttpErrorCode;
  retryAfterMs?: number;
  suggestedBatchSize?: number;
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
    // Apply jitter: between (1 - jitterRatio) and (1 + jitterRatio) using monotonic clock entropy
    const mono = this.clock.nowMonotonicMs();
    const pseudoRand = ((mono * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    const jitterFactor = 1 + (pseudoRand * 2 - 1) * this.backoffConfig.jitterRatio;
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

        const hasResultsArray = Array.isArray(response.data?.results);
        const ackIdSet = new Set(
          Array.isArray(response.data?.acknowledgedEventIds) ? response.data.acknowledgedEventIds : []
        );
        const rejIdSet = new Set(
          Array.isArray(response.data?.rejectedEventIds) ? response.data.rejectedEventIds : []
        );
        let omittedCount = 0;
        for (const item of items) {
          const res = resultMap.get(item.id);
          if (hasResultsArray && !res) {
            omittedCount++;
            continue;
          }
          const status = res
            ? (typeof res.status === 'string' ? res.status.toLowerCase() : 'rejected')
            : ackIdSet.has(item.id)
              ? 'accepted'
              : rejIdSet.has(item.id)
                ? 'rejected'
                : 'accepted';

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
        if (omittedCount > 0) {
          await this.outbox.recoverFromCrash();
        }

        return {
          totalProcessed: items.length,
          acknowledgedCount,
          rejectedCount,
          quarantinedCount,
        };
      }

      // Revert in-flight SENDING items back to PENDING so next push can resume
      await this.outbox.recoverFromCrash();

      // ─── HTTP Error-Class Dispatching (Requirement 9) ──────────────────────
      const status = response.status;

      if (status === 401) {
        // 401 Unauthorized: Session/token expired. Halt dispatch until re-authenticated.
        return {
          totalProcessed: items.length,
          acknowledgedCount: 0,
          rejectedCount: 0,
          quarantinedCount: 0,
          statusCode: 401,
          errorCode: 'UNAUTHORIZED',
          networkError: 'Unauthorized: authentication token expired or invalid',
        };
      }

      if (status === 403) {
        // 403 Forbidden: Device revoked or suspended by Super Admin.
        return {
          totalProcessed: items.length,
          acknowledgedCount: 0,
          rejectedCount: 0,
          quarantinedCount: 0,
          statusCode: 403,
          errorCode: 'FORBIDDEN',
          networkError: 'Forbidden: device identity suspended or revoked by server',
        };
      }

      if (status === 409) {
        // 409 Conflict: Batch conflict or sequence misalignment.
        return {
          totalProcessed: items.length,
          acknowledgedCount: 0,
          rejectedCount: 0,
          quarantinedCount: 0,
          statusCode: 409,
          errorCode: 'CONFLICT',
          networkError: 'Conflict: sequence gap or batch collision detected on server',
        };
      }

      if (status === 413) {
        // 413 Payload Too Large: Server rejected oversized batch. Suggest bisecting batch size.
        const suggestedBatchSize = Math.max(1, Math.floor(batchSize / 2));
        return {
          totalProcessed: items.length,
          acknowledgedCount: 0,
          rejectedCount: 0,
          quarantinedCount: 0,
          statusCode: 413,
          errorCode: 'PAYLOAD_TOO_LARGE',
          suggestedBatchSize,
          networkError: `Payload Too Large: server rejected batch of ${items.length}. Reduced to ${suggestedBatchSize}.`,
        };
      }

      if (status === 426) {
        // 426 Upgrade Required: Client protocol or app version too old.
        return {
          totalProcessed: items.length,
          acknowledgedCount: 0,
          rejectedCount: 0,
          quarantinedCount: 0,
          statusCode: 426,
          errorCode: 'UPGRADE_REQUIRED',
          networkError: 'Upgrade Required: client version is below server minimum protocol requirement',
        };
      }

      if (status === 429) {
        // 429 Too Many Requests: Rate limited. Parse Retry-After header.
        const retryAfterHeader = response.headers?.['retry-after'] || response.headers?.['Retry-After'];
        let retryAfterMs = 60000; // Default 60s
        if (retryAfterHeader) {
          const parsedSec = parseInt(retryAfterHeader, 10);
          if (!isNaN(parsedSec)) {
            retryAfterMs = parsedSec * 1000;
          }
        }
        this.nextRetryTimeMs = this.clock.nowWallMs() + retryAfterMs;
        return {
          totalProcessed: items.length,
          acknowledgedCount: 0,
          rejectedCount: 0,
          quarantinedCount: 0,
          statusCode: 429,
          errorCode: 'RATE_LIMITED',
          retryAfterMs,
          networkError: `Rate Limited: server requested backoff of ${retryAfterMs}ms via Retry-After`,
        };
      }

      // Default Server Error (5xx or other status codes)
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

