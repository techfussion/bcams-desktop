export interface Migration {
  version: number;
  description: string;
  up: (db: any) => void;
}

export declare const MIGRATIONS: Migration[];
export declare function getCurrentVersion(db: any): number;
export declare function createPreMigrationBackup(dbPath: string, currentVersion: number, db?: any): string;
export declare function restoreFromBackup(dbPath: string, backupPath: string): void;
export declare function runMigrations(db: any, dbPath: string): void;
export declare function purgeOldBackups(backupsDir: string): void;

