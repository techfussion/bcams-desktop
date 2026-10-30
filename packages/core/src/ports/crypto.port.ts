/**
 * Cryptographic Port Interface
 * 
 * Provides SHA-256 hashing and ECDSA P-256 digital signature operations
 * without tying core logic to Node.js `crypto` or browser `SubtleCrypto`.
 */

export interface CryptoPort {
  /** Computes 64-character lowercase hexadecimal SHA-256 digest */
  sha256Hex(data: string | Uint8Array): Promise<string>;

  /** Signs a canonical UTF-8 payload using ECDSA P-256; returns Base64 DER signature */
  signP256(canonicalPayload: string, privateKeyPemOrJwk: string): Promise<string>;

  /** Verifies an ECDSA P-256 Base64 signature over canonical UTF-8 payload */
  verifyP256(
    canonicalPayload: string,
    signatureBase64: string,
    publicKeyPemOrJwk: string
  ): Promise<boolean>;
}

