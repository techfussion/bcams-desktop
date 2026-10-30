export declare const MAX_FAILED_ATTEMPTS: number;
export declare const LOCKOUT_DURATION_MS: number;

export interface Argon2Params {
  iterations: number;
  memorySize: number;
  parallelism: number;
  hashLength: number;
}

export declare const DEFAULT_ARGON2_PARAMS: Argon2Params;

export declare function hashOfflinePassword(password: string): Promise<string>;
export declare function verifyOfflinePassword(password: string, encodedHash: string): Promise<boolean>;

export interface AccountLockState {
  isLocked: boolean;
  remainingMs: number;
}

export declare function checkAccountLock(
  cred: { failed_attempts: number; locked_until?: string | null },
  now?: Date
): AccountLockState;

export interface FailedAttemptResult {
  failedAttempts: number;
  lockedUntil: string | null;
}

export declare function computeFailedAttemptState(
  currentFailedAttempts: number,
  now?: Date
): FailedAttemptResult;

