/**
 * Sync Pull Engine
 * 
 * Fetches incremental delta updates using a monotonic sequence cursor
 * and applies changes (including tombstones) inside an atomic storage transaction.
 */
import type { StoragePort } from '../ports/storage.port.js';
import type { NetworkPort } from '../ports/network.port.js';
import type { KeyStorePort } from '../ports/keystore.port.js';

export interface ChangeLogEntry {
  id: string;
  sequenceNumber: string; // BigInt sequence as string
  entityType: string;
  entityId: string;
  operation: 'CREATE' | 'UPDATE' | 'DELETE' | string;
  payload: Record<string, any>;
  deletedAt?: string | null;
}

export interface PullResponse {
  changes: ChangeLogEntry[];
  latestSequenceNumber: string;
  hasMore: boolean;
}

export const SYNC_META_TABLE = 'sync_meta';
export const PULL_CURSOR_KEY = 'pull_cursor';

export class PullEngine {
  constructor(
    private readonly storage: StoragePort,
    private readonly network: NetworkPort,
    private readonly keyStore: KeyStorePort,
    private readonly syncPullEndpoint: string
  ) {}

  /**
   * Retrieves the current local high-water mark cursor.
   */
  async getLocalCursor(): Promise<string> {
    const stored = await this.storage.get<string>(SYNC_META_TABLE, PULL_CURSOR_KEY);
    return stored || '0';
  }

  /**
   * Fetches and applies a delta batch from the server.
   * Returns the count of applied changes and whether more changes are available.
   */
  async pullChanges(limit = 100): Promise<{ appliedCount: number; hasMore: boolean; latestCursor: string }> {
    const currentCursor = await this.getLocalCursor();
    const deviceId = await this.keyStore.getDeviceId();

    const url = `${this.syncPullEndpoint}?cursor=${encodeURIComponent(currentCursor)}&limit=${limit}`;
    const response = await this.network.send<PullResponse>({
      method: 'GET',
      url,
      headers: {
        'Accept': 'application/json',
        'X-Device-Id': deviceId,
      },
    });

    if (response.status < 200 || response.status >= 300 || !response.data) {
      throw new Error(`Pull failed with HTTP ${response.status}`);
    }

    const { changes = [], latestSequenceNumber = currentCursor, hasMore = false } = response.data;

    // Apply changes in a single atomic transaction
    await this.storage.transaction(async (tx) => {
      for (const change of changes) {
        const isDelete = change.operation === 'DELETE' || change.deletedAt != null;

        if (isDelete) {
          await tx.delete(change.entityType, change.entityId);
        } else {
          await tx.put(change.entityType, change.entityId, change.payload);
        }
      }

      // Update cursor in the same atomic transaction
      await tx.put(SYNC_META_TABLE, PULL_CURSOR_KEY, latestSequenceNumber);
    });

    return {
      appliedCount: changes.length,
      hasMore,
      latestCursor: latestSequenceNumber,
    };
  }
}

