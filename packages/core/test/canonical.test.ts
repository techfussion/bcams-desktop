import { describe, it, expect } from 'vitest';
import { canonicalJson, computeCanonicalHash, GENESIS_HASH } from '../src/canonical';
import { FakeCrypto } from '../src/harness/fake-crypto';

describe('RFC 8785 Canonical JSON & Hashing', () => {
  const crypto = new FakeCrypto();

  it('produces identical output regardless of object key insertion order', () => {
    const objA = { z: 1, a: 2, m: { y: 'hello', b: 'world' } };
    const objB = { a: 2, m: { b: 'world', y: 'hello' }, z: 1 };

    expect(canonicalJson(objA)).toBe(canonicalJson(objB));
    expect(canonicalJson(objA)).toBe('{"a":2,"m":{"b":"world","y":"hello"},"z":1}');
  });

  it('handles primitive numbers, booleans, null, and empty containers', () => {
    expect(canonicalJson(null)).toBe('null');
    expect(canonicalJson(undefined)).toBe('null');
    expect(canonicalJson(true)).toBe('true');
    expect(canonicalJson(false)).toBe('false');
    expect(canonicalJson(42)).toBe('42');
    expect(canonicalJson(-0)).toBe('0');
    expect(canonicalJson([])).toBe('[]');
    expect(canonicalJson({})).toBe('{}');
  });

  it('throws on non-finite numbers (NaN and Infinity)', () => {
    expect(() => canonicalJson(NaN)).toThrow(/Cannot canonicalize non-finite number/);
    expect(() => canonicalJson(Infinity)).toThrow(/Cannot canonicalize non-finite number/);
    expect(() => canonicalJson(-Infinity)).toThrow(/Cannot canonicalize non-finite number/);
  });

  it('omits undefined and function properties in objects', () => {
    const obj = {
      valid: 'data',
      missing: undefined,
      fn: () => 'ignored',
    };
    expect(canonicalJson(obj)).toBe('{"valid":"data"}');
  });

  it('computes 64-character hexadecimal SHA-256 hash', async () => {
    const hash = await computeCanonicalHash({ test: 'payload' }, crypto);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(GENESIS_HASH).toBe('0'.repeat(64));
  });
});

