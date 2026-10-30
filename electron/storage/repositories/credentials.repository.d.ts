export interface CredentialRecord {
  user_id: string;
  username: string;
  password_hash: string;
  failed_attempts: number;
  locked_until: string | null;
  last_authenticated_at: string | null;
  updated_at: string;
}

export interface AuthResult {
  success: boolean;
  isLocked: boolean;
  remainingMs: number;
  userId?: string;
}

export declare function saveCredential(
  db: any,
  userId: string,
  username: string,
  passwordHash: string
): void;

export declare function getCredentialByUsername(db: any, username: string): CredentialRecord | null;

export declare function authenticateOffline(
  db: any,
  username: string,
  password: string
): Promise<AuthResult>;

