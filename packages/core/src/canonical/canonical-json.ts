/**
 * RFC 8785 Canonical JSON Serialization (JSON Canonicalization Scheme / JCS)
 * 
 * Provides deterministic, bit-for-bit identical UTF-8 JSON serialization across platforms.
 * Required for digital signature generation/verification and cryptographic hash chaining.
 */

export function canonicalJson(data: unknown): string {
  if (data === null || data === undefined) {
    return 'null';
  }

  const type = typeof data;

  if (type === 'number') {
    if (!Number.isFinite(data)) {
      throw new TypeError('Cannot canonicalize non-finite number (NaN or Infinity)');
    }
    return Object.is(data, -0) ? '0' : String(data);
  }

  if (type === 'boolean') {
    return data ? 'true' : 'false';
  }

  if (type === 'string') {
    return JSON.stringify(data);
  }

  if (type === 'bigint') {
    return JSON.stringify((data as bigint).toString());
  }

  if (data instanceof Date) {
    return JSON.stringify(data.toISOString());
  }

  if (Array.isArray(data)) {
    const elements = data.map((item) => (item === undefined ? 'null' : canonicalJson(item)));
    return `[${elements.join(',')}]`;
  }

  if (type === 'object') {
    const obj = data as Record<string, unknown>;
    // Sort keys lexicographically by UTF-16 code units
    const sortedKeys = Object.keys(obj)
      .filter((k) => obj[k] !== undefined && typeof obj[k] !== 'function')
      .sort();

    const pairs: string[] = [];
    for (const key of sortedKeys) {
      const val = obj[key];
      pairs.push(`${JSON.stringify(key)}:${canonicalJson(val)}`);
    }

    return `{${pairs.join(',')}}`;
  }

  throw new TypeError(`Cannot canonicalize unsupported type: ${type}`);
}

