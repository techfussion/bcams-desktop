/**
 * Deterministic Simulation Fake Storage
 * 
 * In-memory transactional storage supporting isolation, rollbacks,
 * and crash simulation without SQLite/IndexedDB dependencies.
 */
import type { StoragePort, StorageTransaction } from '../ports/storage.port';

function deepClone<T>(val: T): T {
  if (val === undefined || val === null) return val;
  return JSON.parse(JSON.stringify(val));
}

export class FakeStorage implements StoragePort {
  // table -> key -> JSON string
  private tables = new Map<string, Map<string, string>>();

  private getTableMap(table: string): Map<string, string> {
    let map = this.tables.get(table);
    if (!map) {
      map = new Map<string, string>();
      this.tables.set(table, map);
    }
    return map;
  }

  async get<T = any>(table: string, key: string): Promise<T | null> {
    const map = this.getTableMap(table);
    const raw = map.get(key);
    if (raw === undefined) return null;
    return JSON.parse(raw);
  }

  async put<T = any>(table: string, key: string, value: T): Promise<void> {
    const map = this.getTableMap(table);
    map.set(key, JSON.stringify(value));
  }

  async delete(table: string, key: string): Promise<void> {
    const map = this.getTableMap(table);
    map.delete(key);
  }

  async list<T = any>(table: string, filter?: (item: T) => boolean): Promise<T[]> {
    const map = this.getTableMap(table);
    const results: T[] = [];
    for (const raw of map.values()) {
      const item = JSON.parse(raw) as T;
      if (!filter || filter(item)) {
        results.push(item);
      }
    }
    return results;
  }

  async transaction<R>(fn: (tx: StorageTransaction) => Promise<R>): Promise<R> {
    // Stage changes in transaction buffer
    const stage = new Map<string, Map<string, string | null>>();

    const getStageTable = (table: string): Map<string, string | null> => {
      let t = stage.get(table);
      if (!t) {
        t = new Map<string, string | null>();
        stage.set(table, t);
      }
      return t;
    };

    const tx: StorageTransaction = {
      get: async <T = any>(table: string, key: string): Promise<T | null> => {
        const stageTable = getStageTable(table);
        if (stageTable.has(key)) {
          const val = stageTable.get(key);
          if (val === null || val === undefined) return null;
          return JSON.parse(val) as T;
        }
        return this.get<T>(table, key);
      },
      put: async <T = any>(table: string, key: string, value: T): Promise<void> => {
        const stageTable = getStageTable(table);
        stageTable.set(key, JSON.stringify(value));
      },
      delete: async (table: string, key: string): Promise<void> => {
        const stageTable = getStageTable(table);
        stageTable.set(key, null); // tombstone in transaction
      },
      list: async <T = any>(table: string, filter?: (item: T) => boolean): Promise<T[]> => {
        // Overlay staged changes onto current table
        const base = await this.list<T>(table);
        const stageTable = getStageTable(table);
        const map = new Map<string, T>();

        for (const item of base) {
          const k = (item as any).id || (item as any).key;
          if (k !== undefined) {
            map.set(String(k), item);
          }
        }

        for (const [k, raw] of stageTable.entries()) {
          if (raw === null) {
            map.delete(k);
          } else {
            map.set(k, JSON.parse(raw));
          }
        }

        const items = Array.from(map.values());
        return filter ? items.filter(filter) : items;
      },
    };

    // Execute with rollback on error
    const result = await fn(tx);

    // Commit staged changes atomically
    for (const [table, stageTable] of stage.entries()) {
      const targetMap = this.getTableMap(table);
      for (const [key, raw] of stageTable.entries()) {
        if (raw === null) {
          targetMap.delete(key);
        } else {
          targetMap.set(key, raw);
        }
      }
    }

    return result;
  }

  /**
   * Resets all tables in storage.
   */
  clear(): void {
    this.tables.clear();
  }
}
