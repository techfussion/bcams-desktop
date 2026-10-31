export interface KeyPairResult {
  publicKey: string;
  fingerprint: string;
}

export declare class DeviceKeyManager {
  static WINDOWS_DPAPI_SECURITY_NOTE: string;

  constructor(keyFilePath: string, safeStorageEngine?: any);

  isAvailable(): boolean;
  hasKey(): boolean;
  generateAndWrapKeyPair(): KeyPairResult;
  loadKey(): KeyPairResult;
  getPublicKey(): string;
  getPublicKeyFingerprint(): string;
  computePublicKeyFingerprint(publicKeyPem: string): string;
  computeBodyHash(body: any): string;
  sign(message: string): string;
  verify(message: string, signatureBase64: string, publicKeyPem?: string): boolean;
  signRequest(method: string, path: string, body: any, timestamp: string, nonce: string): string;
  wipeKey(): void;
}

export declare function canonicalJson(data: unknown): string;

