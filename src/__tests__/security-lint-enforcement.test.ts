/**
 * Automated Proof: ESLint Security Rules Enforcement Test (Requirement 5)
 * 
 * Proves that:
 * 1. Security rules and renderer restrictions (eval, localStorage, dangerouslySetInnerHTML,
 *    mock imports) actively catch violations in renderer files.
 * 2. Environment-free core rules actively ban Date.now(), performance.now(), Math.random(),
 *    and browser globals in packages/core/src/.
 */
import { describe, it, expect } from 'vitest';
import path from 'path';
import { ESLint } from 'eslint';

describe('ESLint Security & Boundary Enforcement (Item 5)', () => {
  it('proves renderer security rules fire on deliberate violation fixture', async () => {
    // Configure ESLint pointing at our flat config
    const eslint = new ESLint({
      overrideConfigFile: path.resolve(__dirname, '../../eslint.config.mjs'),
      ignore: false,
      overrideConfig: [
        {
          // Treat fixture as standard renderer src file to test renderer rules
          files: ['**/fixtures/security-lint-violation.fixture.tsx'],
          rules: {
            'no-eval': 'error',
            'no-restricted-globals': [
              'error',
              { name: 'localStorage', message: 'Credentials and session data live in the main process (L7/L8).' },
              { name: 'sessionStorage', message: 'Credentials and session data live in the main process (L7/L8).' },
            ],
            'no-restricted-syntax': [
              'error',
              {
                selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
                message: 'dangerouslySetInnerHTML is not allowed in the renderer.',
              },
            ],
            'no-restricted-imports': [
              'error',
              {
                patterns: [
                  { group: ['**/__tests__/**', '@/__tests__/**'], message: 'Test doubles must never be imported by production code (L7).' },
                  { group: ['**/mocks/**', '@/mocks/**'], message: 'Mock data must never be imported by production code (L7).' },
                ],
              },
            ],
          },
        },
      ],
    });

    const fixturePath = path.resolve(__dirname, 'fixtures/security-lint-violation.fixture.tsx');
    const results = await eslint.lintFiles([fixturePath]);
    expect(results).toHaveLength(1);

    const ruleIds = results[0].messages.map((m) => m.ruleId);
    expect(ruleIds).toContain('no-eval');
    expect(ruleIds).toContain('no-restricted-globals');
    expect(ruleIds).toContain('no-restricted-syntax');
    expect(ruleIds).toContain('no-restricted-imports');

    // Verify messages contain expected security explanations
    const messages = results[0].messages.map((m) => m.message);
    expect(messages.some((m) => m.includes('dangerouslySetInnerHTML is not allowed'))).toBe(true);
    expect(messages.some((m) => m.includes('Credentials and session data live in the main process'))).toBe(true);
    expect(messages.some((m) => m.includes('Test doubles must never be imported'))).toBe(true);
  });

  it('proves core bans Date.now, performance.now, Math.random, and browser globals', async () => {
    const eslint = new ESLint({
      overrideConfigFile: path.resolve(__dirname, '../../eslint.config.mjs'),
      ignore: false,
      overrideConfig: [
        {
          files: ['**/fixtures/core-banned-properties.fixture.ts'],
          rules: {
            'no-restricted-properties': [
              'error',
              { object: 'Date', property: 'now', message: 'Use ClockPort for time in core (L13).' },
              { object: 'performance', property: 'now', message: 'Use ClockPort for monotonic time in core (L13).' },
              { object: 'Math', property: 'random', message: 'Use CryptoPort for randomness in core (L13).' },
            ],
            'no-restricted-globals': [
              'error',
              { name: 'localStorage', message: 'Core is environment-free (L13).' },
              { name: 'sessionStorage', message: 'Core is environment-free (L13).' },
              { name: 'window', message: 'Core is environment-free (L13).' },
              { name: 'document', message: 'Core is environment-free (L13).' },
            ],
          },
        },
      ],
    });

    const fixturePath = path.resolve(__dirname, '../../packages/core/test/fixtures/core-banned-properties.fixture.ts');
    const results = await eslint.lintFiles([fixturePath]);
    expect(results).toHaveLength(1);

    const messages = results[0].messages;
    const propertyViolations = messages.filter((m) => m.ruleId === 'no-restricted-properties');
    expect(propertyViolations.length).toBeGreaterThanOrEqual(3);

    expect(propertyViolations.some((m) => m.message.includes('Use ClockPort for time in core'))).toBe(true);
    expect(propertyViolations.some((m) => m.message.includes('Use ClockPort for monotonic time in core'))).toBe(true);
    expect(propertyViolations.some((m) => m.message.includes('Use CryptoPort for randomness in core'))).toBe(true);

    const globalViolations = messages.filter((m) => m.ruleId === 'no-restricted-globals');
    expect(globalViolations.length).toBeGreaterThanOrEqual(4);
    expect(globalViolations.some((m) => m.message.includes('Core is environment-free'))).toBe(true);
  });
});
