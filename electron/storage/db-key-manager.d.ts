export interface SafeStorageLike {
  isAvailable?(): boolean;
  isEncryptionAvailable?(): boolean;
  encrypt?(plaintext: string): string;
  decrypt?(ciphertextHex: string): string;
  encryptString?(plaintext: string): Buffer;
  decryptString?(ciphertextBuf: Buffer): string;
}

export declare class DbKeyManager {
  constructor(keyFilePath: string, safeStorageEngine?: SafeStorageLike | null);
  isAvailable(): boolean;
  getOrCreateKey(): string;
}

