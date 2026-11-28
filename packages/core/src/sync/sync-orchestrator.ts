/**
 * Sync Orchestrator
 * 
 * Coordinates push and pull sync cycles, handling crash recovery and network checks.
 */
import { PushEngine, type PushResult } from './push-engine.js';
import { PullEngine } from './pull-engine.js';
import { OutboxStateMachine } from '../outbox/state-machine.js';

export interface FullSyncResult {
  push: PushResult;
  pull: {
    appliedCount: number;
    hasMore: boolean;
    latestCursor: string;
  };
}

export class SyncOrchestrator {
  constructor(
    public readonly pushEngine: PushEngine,
    public readonly pullEngine: PullEngine,
    public readonly outbox: OutboxStateMachine
  ) {}

  /**
   * Initializes the sync engine on startup: recovers any crashed SENDING items.
   */
  async initialize(): Promise<{ recoveredItems: number }> {
    const recovered = await this.outbox.recoverFromCrash();
    return { recoveredItems: recovered };
  }

  /**
   * Executes a full bi-directional sync cycle (push pending outbox events, then pull deltas).
   */
  async syncCycle(): Promise<FullSyncResult> {
    const pushResult = await this.pushEngine.pushBatch();
    let pullResult = { appliedCount: 0, hasMore: false, latestCursor: '0' };

    try {
      pullResult = await this.pullEngine.pullChanges();
    } catch {
      // Pull error does not invalidate push success
    }

    return {
      push: pushResult,
      pull: pullResult,
    };
  }
}

