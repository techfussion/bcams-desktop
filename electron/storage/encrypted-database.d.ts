import type { DbKeyManager } from './db-key-manager';

export interface EncryptedDatabaseOptions {
  autoQuarantine?: boolean;
}

export interface EncryptedExportResult {
  exportedCount: number;
  exportPath: string;
}

export declare class DatabaseLockedError extends Error {
  readonly code: string;
  constructor(message?: string);
}

export declare class EncryptedDatabase {
  readonly dbFilePath: string;
  readonly keyManager: DbKeyManager | { getOrCreateKey: () => string };
  readonly options: EncryptedDatabaseOptions;

  constructor(
    dbFilePath: string,
    keyManager: DbKeyManager | { getOrCreateKey: () => string },
    options?: EncryptedDatabaseOptions
  );

  open(): void;
  close(): void;
  getRawDb(): any;
  getMutex(): any;
  transaction<R>(fn: (rawDb: any) => Promise<R> | R): Promise<R>;
  exportUnsyncedEventsEncrypted(exportPath: string, passkey: string): EncryptedExportResult;
  importUnsyncedEventsEncrypted(importFilePath: string, passkey: string): { importedCount: number };
}

