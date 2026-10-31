import type { StoragePort, StorageTransaction } from '@bcams/core';
import type { EncryptedDatabase } from './encrypted-database';

export declare class StorageTransactionImpl implements StorageTransaction {
  constructor(db: any);
  get<T = any>(table: string, key: string): Promise<T | null>;
  put<T = any>(table: string, key: string, value: T): Promise<void>;
  delete(table: string, key: string): Promise<void>;
  list<T = any>(table: string, filter?: (item: T) => boolean): Promise<T[]>;
}

export declare class SqliteStorageAdapter implements StoragePort {
  constructor(encDb: EncryptedDatabase | any);
  getMutex(): any;
  get<T = any>(table: string, key: string): Promise<T | null>;
  put<T = any>(table: string, key: string, value: T): Promise<void>;
  delete(table: string, key: string): Promise<void>;
  list<T = any>(table: string, filter?: (item: T) => boolean): Promise<T[]>;
  transaction<R>(fn: (tx: StorageTransaction) => Promise<R>): Promise<R>;
}

