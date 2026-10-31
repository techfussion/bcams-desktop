import type { CryptoPort } from '../../packages/core/src/ports/crypto.port';

export declare class ElectronCryptoPort implements CryptoPort {
  constructor();
  sha256Hex(data: string | Uint8Array): Promise<string>;
  signP256(canonicalPayload: string, privateKeyPemOrJwk: string): Promise<string>;
  verifyP256(canonicalPayload: string, signatureBase64: string, publicKeyPemOrJwk: string): Promise<boolean>;
}

