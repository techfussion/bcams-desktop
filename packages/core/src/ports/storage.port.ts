/**
 * Storage Port Interface
 * 
 * Defines atomic, transactional key-value or table-based operations
 * for local persistence across workstations and mobile devices.
 */

export interface StorageTransaction {
  get<T = any>(table: string, key: string): Promise<T | null>;
  put<T = any>(table: string, key: string, value: T): Promise<void>;
  delete(table: string, key: string): Promise<void>;
  list<T = any>(table: string, filter?: (item: T) => boolean): Promise<T[]>;
}

export interface StoragePort {
  get<T = any>(table: string, key: string): Promise<T | null>;
  put<T = any>(table: string, key: string, value: T): Promise<void>;
  delete(table: string, key: string): Promise<void>;
  list<T = any>(table: string, filter?: (item: T) => boolean): Promise<T[]>;
  transaction<R>(fn: (tx: StorageTransaction) => Promise<R>): Promise<R>;
}

