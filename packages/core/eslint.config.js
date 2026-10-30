import tsParser from '@typescript-eslint/parser';
import tsPlugin from '@typescript-eslint/eslint-plugin';

export default [
  {
    files: ['src/**/*.ts'],
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        ecmaVersion: 2022,
        sourceType: 'module',
      },
    },
    plugins: {
      '@typescript-eslint': tsPlugin,
    },
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            { name: 'electron', message: 'Core package must be framework-agnostic. No electron imports.' },
            { name: 'fs', message: 'No Node.js fs. Use StoragePort.' },
            { name: 'path', message: 'No Node.js path. Use framework-agnostic path handling.' },
            { name: 'crypto', message: 'No Node.js crypto. Use CryptoPort.' },
            { name: 'net', message: 'No Node.js net.' },
            { name: 'http', message: 'No Node.js http. Use NetworkPort.' },
            { name: 'https', message: 'No Node.js https. Use NetworkPort.' },
            { name: 'child_process', message: 'No child_process.' },
            { name: 'os', message: 'No Node.js os.' },
          ],
          patterns: [
            { group: ['node:*'], message: 'No Node.js built-ins in @bcams/core. Everything must come through ports.' },
          ],
        },
      ],
      'no-restricted-globals': [
        'error',
        { name: 'window', message: 'No DOM window. Core package must be framework-agnostic.' },
        { name: 'document', message: 'No DOM document. Core package must be framework-agnostic.' },
        { name: 'localStorage', message: 'No localStorage. Use StoragePort.' },
        { name: 'sessionStorage', message: 'No sessionStorage. Use StoragePort.' },
        { name: 'indexedDB', message: 'No indexedDB. Use StoragePort.' },
      ],
    },
  },
];

