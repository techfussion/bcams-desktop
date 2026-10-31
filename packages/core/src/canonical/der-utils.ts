/**
 * IEEE P1363 (Raw r || s) <-> ASN.1 DER (0x30) Signature Conversion Utilities
 *
 * SPECIFICATION & ARCHITECTURAL DOCUMENTATION:
 * --------------------------------------------
 * Where IEEE P1363 raw r||s is converted to ASN.1 DER 0x30:
 *
 * 1. Background:
 *    - IEEE P1363 representation consists of a fixed-length concatenation of two integers:
 *      r (32 bytes) || s (32 bytes) = 64 bytes total for NIST P-256 (secp256r1).
 *      WebCrypto API (`crypto.subtle.sign`) and hardware HSMs / PKCS#11 tokens output this format.
 *    - ASN.1 DER format wraps r and s inside an ASN.1 SEQUENCE (`0x30`), each as an ASN.1 INTEGER (`0x02`).
 *      Per DER encoding rules:
 *        - Integers are two's complement and must be non-negative for ECDSA.
 *        - If the most significant bit (MSB) of r or s is 1 (value >= 0x80), a leading `0x00` padding
 *          byte must be prepended to prevent the integer from being interpreted as negative.
 *        - Superfluous leading zeros (more than one `0x00` when MSB < 0x80) are prohibited.
 *
 * 2. BCAMS System Standard:
 *    - All wire protocols (HTTP request signing, check-in, sync events DTO) and persistent storage
 *      (outbox_events, offline_leases) in BCAMS standardize strictly on Base64-encoded ASN.1 DER (0x30).
 *    - Whenever an environmental provider (such as WebCrypto or a mobile Secure Enclave) generates
 *      IEEE P1363 raw signatures, `rawP1363ToDer` is invoked to convert the 64-byte signature to DER
 *      prior to setting `EventEnvelope.signature`.
 */

/**
 * Converts a 64-byte IEEE P1363 signature (32-byte r || 32-byte s) to ASN.1 DER format.
 * Output starts with byte 0x30 (ASN.1 SEQUENCE).
 */
export function rawP1363ToDer(rawSig: Uint8Array): Uint8Array {
  if (rawSig.length !== 64) {
    throw new Error(`Invalid IEEE P1363 signature length: expected 64 bytes, got ${rawSig.length}`);
  }

  const r = rawSig.slice(0, 32);
  const s = rawSig.slice(32, 64);

  function encodeDerInteger(bytes: Uint8Array): Uint8Array {
    // Strip redundant leading zeros, but keep at least 1 byte
    let start = 0;
    while (start < bytes.length - 1 && bytes[start] === 0) {
      start++;
    }
    const trimmed = bytes.slice(start);

    // If highest bit is set, prepend 0x00 padding byte to indicate positive signed integer
    const needsPadding = (trimmed[0] & 0x80) !== 0;
    const len = trimmed.length + (needsPadding ? 1 : 0);
    const result = new Uint8Array(2 + len);
    result[0] = 0x02; // ASN.1 INTEGER tag
    result[1] = len;

    if (needsPadding) {
      result[2] = 0x00;
      result.set(trimmed, 3);
    } else {
      result.set(trimmed, 2);
    }
    return result;
  }

  const derR = encodeDerInteger(r);
  const derS = encodeDerInteger(s);

  const totalBodyLength = derR.length + derS.length;
  const derSeq = new Uint8Array(2 + totalBodyLength);
  derSeq[0] = 0x30; // ASN.1 SEQUENCE tag
  derSeq[1] = totalBodyLength;
  derSeq.set(derR, 2);
  derSeq.set(derS, 2 + derR.length);

  return derSeq;
}

/**
 * Converts an ASN.1 DER signature (starting with 0x30) to 64-byte IEEE P1363 format (r || s).
 */
export function derToRawP1363(derSig: Uint8Array): Uint8Array {
  if (derSig.length < 8 || derSig[0] !== 0x30) {
    throw new Error('Invalid ASN.1 DER signature: must begin with sequence tag 0x30');
  }

  let offset = 2; // skip 0x30 and sequence length

  // Parse r
  if (derSig[offset] !== 0x02) throw new Error('Malformed DER signature: expected INTEGER tag 0x02 for r');
  const rLen = derSig[offset + 1];
  offset += 2;
  let rBytes = derSig.slice(offset, offset + rLen);
  offset += rLen;

  // Parse s
  if (derSig[offset] !== 0x02) throw new Error('Malformed DER signature: expected INTEGER tag 0x02 for s');
  const sLen = derSig[offset + 1];
  offset += 2;
  let sBytes = derSig.slice(offset, offset + sLen);

  // If r has leading 0x00 padding, strip it
  if (rBytes.length === 33 && rBytes[0] === 0x00) {
    rBytes = rBytes.slice(1);
  }
  // If s has leading 0x00 padding, strip it
  if (sBytes.length === 33 && sBytes[0] === 0x00) {
    sBytes = sBytes.slice(1);
  }

  // Pad to 32 bytes each if shorter
  const raw = new Uint8Array(64);
  raw.set(rBytes, 32 - rBytes.length);
  raw.set(sBytes, 64 - sBytes.length);

  return raw;
}
