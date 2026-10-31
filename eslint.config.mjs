/**
 * BCAMS Desktop — ESLint 9 flat config (C2.4, requirement 7)
 *
 * Scope: renderer (src/), shared core (packages/core/src), and the Electron
 * main/preload process (electron/), which holds token handling and IPC and is
 * the most security-sensitive code in the app.
 *
 * Security rules are errors. Pre-existing style debt (any, unused vars) stays
 * off so lint can gate CI today; tightening those is tracked separately.
 */
import js from '@eslint/js';
import tseslint from '@typescript-eslint/eslint-plugin';
import tsParser from '@typescript-eslint/parser';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import security from 'eslint-plugin-security';
import noUnsanitized from 'eslint-plugin-no-unsanitized';
import globals from 'globals';

/** Rules that apply to every linted file. */
const securityRules = {
  'no-eval': 'error',
  'no-implied-eval': 'error',
  'no-new-func': 'error',
  'no-script-url': 'error',
  'no-proto': 'error',
  'no-caller': 'error',
  'no-extend-native': 'error',
  'security/detect-eval-with-expression': 'error',
  'security/detect-unsafe-regex': 'error',
  'security/detect-buffer-noassert': 'error',
  'security/detect-pseudoRandomBytes': 'error',
  'security/detect-new-buffer': 'error',
  'security/detect-bidi-characters': 'error',
  'security/detect-disable-mustache-escape': 'error',
  'security/detect-no-csrf-before-method-override': 'error',
  'no-unsanitized/method': 'error',
  'no-unsanitized/property': 'error',
};

/** Renderer must never reach for raw tokens or browser storage for credentials. */
const rendererRestrictions = {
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
};

export default [
  {
    ignores: [
      'dist',
      'dist-electron',
      'release',
      'node_modules',
      'spikes',
      '.vite',
      'src/api/generated/**',
      'packages/core/dist/**',
      '**/*.d.ts',
      'src/__tests__/fixtures/**',
      'packages/core/test/fixtures/**',
    ],
  },
  js.configs.recommended,

  // ─── Renderer (TypeScript / React) ──────────────────────────────────────
  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: {
      parser: tsParser,
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: { ...globals.browser, ...globals.es2021 },
    },
    plugins: {
      '@typescript-eslint': tseslint,
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
      security,
      'no-unsanitized': noUnsanitized,
    },
    rules: {
      ...tseslint.configs.recommended.rules,
      ...reactHooks.configs.recommended.rules,
      ...securityRules,
      ...rendererRestrictions,
      'react-refresh/only-export-components': 'off',
      // Re-enable exhaustive-deps and no-unused-vars as warnings per C2.R1 item 5
      'react-hooks/exhaustive-deps': 'warn',
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/triple-slash-reference': 'off',
      '@typescript-eslint/ban-ts-comment': 'off',
      'no-constant-binary-expression': 'off',
      'no-useless-escape': 'off',
      'no-unused-vars': 'off',
      'no-undef': 'off',
    },
  },

  // ─── Shared core (TypeScript - environment-free) ─────────────────────────
  {
    files: ['packages/core/src/**/*.ts'],
    languageOptions: {
      parser: tsParser,
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: {
        ...globals.es2021,
        TextDecoder: 'readonly',
        TextEncoder: 'readonly',
        URL: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
      },
    },
    plugins: {
      '@typescript-eslint': tseslint,
      security,
      'no-unsanitized': noUnsanitized,
    },
    rules: {
      ...tseslint.configs.recommended.rules,
      ...securityRules,
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/ban-ts-comment': 'off',
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'no-unused-vars': 'off',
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

  // ─── Core test code ───────────────────────────────────────────────────────
  {
    files: ['packages/core/test/**/*.ts'],
    languageOptions: {
      parser: tsParser,
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: { ...globals.node, ...globals.es2021 },
    },
    plugins: {
      '@typescript-eslint': tseslint,
    },
    rules: {
      ...tseslint.configs.recommended.rules,
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/ban-ts-comment': 'off',
      '@typescript-eslint/no-unused-vars': 'off',
    },
  },

  // ─── Electron main and preload (CommonJS, Node) ──────────────────────────
  {
    files: ['electron/**/*.js', 'scripts/**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'commonjs',
      globals: { ...globals.node },
    },
    plugins: { security, 'no-unsanitized': noUnsanitized },
    rules: {
      ...securityRules,
      'security/detect-child-process': 'error',
      'security/detect-non-literal-require': 'error',
      'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none' }],
      'no-empty': ['error', { allowEmptyCatch: true }],
    },
  },

  // ─── Test code: doubles and fixtures are allowed here, nowhere else ──────
  {
    files: ['src/__tests__/**/*.{ts,tsx}', 'packages/core/test/**/*.ts'],
    languageOptions: { globals: { ...globals.node } },
    rules: {
      'no-restricted-imports': 'off',
      'no-restricted-globals': 'off',
      'no-script-url': 'off', // tests assert rejection of javascript: URLs
      '@typescript-eslint/no-require-imports': 'off',
    },
  },
  {
    // Build tooling legitimately spawns processes.
    files: ['scripts/**/*.js'],
    rules: { 'security/detect-child-process': 'off' },
  },
];
