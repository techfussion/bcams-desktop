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

  describe('RFC 8785 Appendix B.1 Whitespace Elimination', () => {
    it('eliminates all structural whitespace around tokens while preserving string content', () => {
      const obj = {
        title: 'Attendance Session #1',
        description: 'Line 1\nLine 2\tTabbed',
        numbers: [1, 2, 3],
        nested: { a: true, b: null },
      };

      const result = canonicalJson(obj);
      // No space after colon or comma in structural tokens
      expect(result).not.toMatch(/:\s/);
      expect(result).not.toMatch(/,\s/);
      // Whitespace inside string literals is preserved verbatim
      expect(result).toContain('"Attendance Session #1"');
      expect(result).toContain('"Line 1\\nLine 2\\tTabbed"');
    });
  });

  describe('RFC 8785 Appendix B.2 UTF-16 Surrogate Pairs and Member Sorting', () => {
    it('sorts keys strictly by UTF-16 code units: surrogate pair sorts before U+E000', () => {
      // Per RFC 8785 Section 3.2.3:
      // Property names are sorted by UTF-16 code unit values.
      // "\uD83D\uDE00" (grinning face) has first code unit 0xD83D.
      // "\uE000" (private use area) has code unit 0xE000.
      // Since 0xD83D < 0xE000, the surrogate pair MUST sort before "\uE000".
      const obj: Record<string, number> = {
        '\uE000': 4,
        '\uD83D\uDE00': 3,
        '\u20AC': 2, // Euro sign 0x20AC
        'b': 1,      // ASCII 'b' 0x0062
      };

      const result = canonicalJson(obj);
      // Expected sorted order of keys: 'b' (0x62), '€' (0x20AC), '😀' (0xD83D), '\uE000' (0xE000)
      const expectedKeysOrder = ['"b":1', '"\u20AC":2', '"\uD83D\uDE00":3', '"\uE000":4'];
      expect(result).toBe(`{${expectedKeysOrder.join(',')}}`);

      // Verify exact index positions
      const bIdx = result.indexOf('"b"');
      const euroIdx = result.indexOf('"\u20AC"');
      const emojiIdx = result.indexOf('"\uD83D\uDE00"');
      const puaIdx = result.indexOf('"\uE000"');

      expect(bIdx).toBeLessThan(euroIdx);
      expect(euroIdx).toBeLessThan(emojiIdx);
      expect(emojiIdx).toBeLessThan(puaIdx);
    });
  });

  describe('RFC 8785 Appendix B.4 String Escaping', () => {
    it('escapes quotes, backslashes, and control characters while keeping forward slashes unescaped', () => {
      const payload = {
        quotes: 'He said "Hello"',
        backslashes: 'C:\\Program Files\\BCAMS',
        slash: 'https://bcams.institution.edu/api/v1',
        controls: '\u0000\u0008\u000c\n\r\t\u001f',
        unicode: 'Biométrie / Attendance / 学生 / 🌟',
      };

      const result = canonicalJson(payload);

      // Quotes escaped as \"
      expect(result).toContain('"He said \\"Hello\\""');
      // Backslashes escaped as \\
      expect(result).toContain('"C:\\\\Program Files\\\\BCAMS"');
      // Forward slashes MUST NOT be escaped (RFC 8785 Section 3.2.2.2)
      expect(result).toContain('"https://bcams.institution.edu/api/v1"');
      expect(result).not.toContain('https:\\/\\/');
      // Control characters escaped
      expect(result).toContain('\\u0000');
      expect(result).toContain('\\b');
      expect(result).toContain('\\f');
      expect(result).toContain('\\n');
      expect(result).toContain('\\r');
      expect(result).toContain('\\t');
      expect(result).toContain('\\u001f');
      // Unicode characters above U+007F remain unescaped literal UTF-8
      expect(result).toContain('"Biométrie / Attendance / 学生 / 🌟"');
    });
  });
});

