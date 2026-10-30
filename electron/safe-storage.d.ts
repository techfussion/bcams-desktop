export class SafeStorageWrapper {
  static WINDOWS_DPAPI_SECURITY_NOTE: string;
  constructor(engine?: any);
  isAvailable(): boolean;
  encrypt(plaintext: string): string;
  decrypt(ciphertextHex: string): string;
}

