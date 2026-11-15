export interface TokenManagerOptions {
  getMainWindow?: () => any;
}

export declare class TokenManager {
  readonly tokenStoragePath: string;
  readonly safeStorage: any;
  accessToken: string | null;

  constructor(
    tokenStoragePath: string,
    safeStorageEngine: any,
    options?: TokenManagerOptions
  );

  storeTokens(accessToken: string, refreshToken: string): void;
  setAccessToken(accessToken: string): void;
  getAccessToken(): string | null;
  getRefreshToken(): string | null;
  hasSession(): boolean;
  clearTokens(): void;
  rotateTokens(apiBaseUrl: string): Promise<{ accessToken: string }>;
  unlockSession(apiBaseUrl: string, password: string): Promise<{ accessToken: string }>;
}

