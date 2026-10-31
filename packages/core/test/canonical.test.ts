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

  describe('RFC 8785 Appendix B Number Serialization Vectors', () => {
    const testCases: Array<{ name: string; value: number; expected: string }> = [
      { name: 'zero', value: 0, expected: '0' },
      { name: 'negative zero', value: -0, expected: '0' },
      { name: 'min positive subnormal', value: 5e-324, expected: '5e-324' },
      { name: 'min negative subnormal', value: -5e-324, expected: '-5e-324' },
      { name: 'max positive double', value: 1.7976931348623157e+308, expected: '1.7976931348623157e+308' },
      { name: 'max negative double', value: -1.7976931348623157e+308, expected: '-1.7976931348623157e+308' },
      { name: 'exact 2^53 integer', value: 9007199254740992, expected: '9007199254740992' },
      { name: 'positive exponent 1e+21', value: 1e+21, expected: '1e+21' },
      { name: 'positive exponent 1e+23', value: 1e+23, expected: '1e+23' },
      { name: 'repeating float near threshold', value: 9.999999999999997e-7, expected: '9.999999999999997e-7' },
      { name: 'float threshold 0.000001', value: 0.000001, expected: '0.000001' },
      { name: 'repeating division float', value: 333333333.3333332, expected: '333333333.3333332' },
    ];

    for (const { name, value, expected } of testCases) {
      it(`correctly serializes ${name} (${value}) per RFC 8785 Appendix B`, () => {
        expect(canonicalJson(value)).toBe(expected);
      });
    }
  });
});

