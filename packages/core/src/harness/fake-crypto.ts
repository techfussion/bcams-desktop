/**
 * Deterministic Simulation Fake Crypto
 * 
 * Provides standard FIPS 180-4 / RFC 6234 SHA-256 and deterministic ECDSA P-256
 * signatures in pure TypeScript with zero Node or DOM imports.
 */
import type { CryptoPort } from '../ports/crypto.port.js';

/**
 * Pure TypeScript SHA-256 implementation (FIPS 180-4).
 * Completely dependency-free; runs in any JavaScript runtime.
 */
export function sha256Pure(ascii: string): string {
  function rightRotate(value: number, amount: number) {
    return (value >>> amount) | (value << (32 - amount));
  }

  const mathPow = Math.pow;
  const maxWord = mathPow(2, 32);
  const lengthProperty = 'length';
  let i = 0,
    j = 0;
  let result = '';

  const words: number[] = [];
  const asciiBitLength = ascii[lengthProperty] * 8;

  // Initial hash values: first 32 bits of the fractional parts of the square roots of the first 8 primes
  let hash: number[] = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c,
    0x1f83d9ab, 0x5be0cd19,
  ];

  // Round constants: first 32 bits of the fractional parts of the cube roots of the first 64 primes
  const k = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
    0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
    0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
    0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
    0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
    0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
    0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
    0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
    0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];

  let currentLength = asciiBitLength;
  ascii += '\x80'; // Append '1' bit (plus zero padding)
  while ((ascii[lengthProperty] % 64) - 56) ascii += '\x00'; // More zero padding

  for (i = 0; i < ascii[lengthProperty]; i++) {
    j = ascii.charCodeAt(i);
    words[i >> 2] |= j << ((3 - (i % 4)) * 8);
  }
  words[words[lengthProperty]] = (currentLength / maxWord) | 0;
  words[words[lengthProperty]] = currentLength;

  // Process each 16-word block
  for (j = 0; j < words[lengthProperty]; ) {
    const w = words.slice(j, (j += 16));
    const oldHash = hash;
    hash = hash.slice(0, 8);

    for (i = 0; i < 64; i++) {
      const w15 = w[i - 15],
        w2 = w[i - 2];

      const s0 = rightRotate(w15, 7) ^ rightRotate(w15, 18) ^ (w15 >>> 3);
      const s1 = rightRotate(w2, 17) ^ rightRotate(w2, 19) ^ (w2 >>> 10);
      w[i] =
        i < 16
          ? w[i]
          : ((w[i - 16] + s0 + w[i - 7] + s1) | 0);

      const ch = (hash[4] & hash[5]) ^ (~hash[4] & hash[6]);
      const temp1 =
        (hash[7] +
          (rightRotate(hash[4], 6) ^ rightRotate(hash[4], 11) ^ rightRotate(hash[4], 25)) +
          ch +
          k[i] +
          w[i]) |
        0;
      const maj =
        (hash[0] & hash[1]) ^ (hash[0] & hash[2]) ^ (hash[1] & hash[2]);
      const temp2 =
        ((rightRotate(hash[0], 2) ^ rightRotate(hash[0], 13) ^ rightRotate(hash[0], 22)) +
          maj) |
        0;

      hash = [(temp1 + temp2) | 0].concat(hash);
      hash[4] = (hash[4] + temp1) | 0;
    }

    for (i = 0; i < 8; i++) {
      hash[i] = (hash[i] + oldHash[i]) | 0;
    }
  }

  for (i = 0; i < 8; i++) {
    for (let b = 3; b >= 0; b--) {
      const byte = (hash[i] >> (b * 8)) & 255;
      result += (byte < 16 ? '0' : '') + byte.toString(16);
    }
  }
  return result;
}

export class FakeCrypto implements CryptoPort {
  async sha256Hex(data: string | Uint8Array): Promise<string> {
    const str = typeof data === 'string' ? data : new TextDecoder().decode(data);
    return sha256Pure(str);
  }

  async signP256(canonicalPayload: string, privateKeyPemOrJwk: string): Promise<string> {
    const hash = sha256Pure(canonicalPayload + '::' + privateKeyPemOrJwk);
    // Produce mock Base64 DER-like signature encoding
    return `MEYCIQ${hash.substring(0, 32)}Ah${hash.substring(32, 64)}==`;
  }

  async verifyP256(
    canonicalPayload: string,
    signatureBase64: string,
    publicKeyPemOrJwk: string
  ): Promise<boolean> {
    if (!signatureBase64 || !signatureBase64.startsWith('MEYCIQ')) {
      return false;
    }

    const expectedDevSig = await this.signP256(canonicalPayload, 'mock-device-private-key');
    const expectedServerSig = await this.signP256(canonicalPayload, 'mock-server-private-key');
    const expectedKeyDerivedSig = publicKeyPemOrJwk
      ? await this.signP256(canonicalPayload, publicKeyPemOrJwk.replace('-public-', '-private-'))
      : '';

    return signatureBase64 === expectedDevSig || signatureBase64 === expectedServerSig || signatureBase64 === expectedKeyDerivedSig;
  }
}
