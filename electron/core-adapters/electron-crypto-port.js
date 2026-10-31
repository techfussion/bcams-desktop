/**
 * BCAMS Desktop — Electron CryptoPort Adapter (C2.7 / Part A / L13)
 *
 * Implements the CryptoPort interface from @bcams/core using Node.js crypto.
 * Conforms bit-for-bit to central server DeviceCryptoService:
 * - SHA-256 canonical hashing (RFC 8785)
 * - ECDSA P-256 (prime256v1 / secp256r1) signing and verification
 * - Standard ASN.1 DER sequence (0x30) encoded in Base64
 */

const crypto = require('crypto');

class ElectronCryptoPort {
  /**
   * Computes 64-character lowercase hexadecimal SHA-256 digest.
   * @param {string | Uint8Array} data
   * @returns {Promise<string>}
   */
  async sha256Hex(data) {
    const hash = crypto.createHash('sha256');
    if (typeof data === 'string') {
      hash.update(data, 'utf8');
    } else {
      hash.update(Buffer.from(data));
    }
    return hash.digest('hex');
  }

  /**
   * Signs a canonical UTF-8 payload using ECDSA P-256; returns Base64 DER signature.
   * Node crypto natively outputs ASN.1 DER format starting with 0x30.
   *
   * @param {string} canonicalPayload
   * @param {string} privateKeyPemOrJwk
   * @returns {Promise<string>} Base64 DER signature
   */
  async signP256(canonicalPayload, privateKeyPemOrJwk) {
    const sign = crypto.createSign('SHA256');
    sign.update(canonicalPayload, 'utf8');
    sign.end();
    return sign.sign(privateKeyPemOrJwk, 'base64');
  }

  /**
   * Verifies an ECDSA P-256 Base64 DER signature over canonical UTF-8 payload.
   *
   * @param {string} canonicalPayload
   * @param {string} signatureBase64
   * @param {string} publicKeyPemOrJwk
   * @returns {Promise<boolean>}
   */
  async verifyP256(canonicalPayload, signatureBase64, publicKeyPemOrJwk) {
    try {
      const verify = crypto.createVerify('SHA256');
      verify.update(canonicalPayload, 'utf8');
      verify.end();
      return verify.verify(publicKeyPemOrJwk, signatureBase64, 'base64');
    } catch {
      return false;
    }
  }
}

module.exports = {
  ElectronCryptoPort,
};

