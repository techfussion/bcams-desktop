/// <reference types="vitest" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

export default defineConfig(({ mode }) => ({
  plugins: [react()],
  resolve: {
    alias: {
      '@/dev-test-access':
        mode === 'production'
          ? path.resolve(__dirname, './src/components/auth/dev-test-access.empty.tsx')
          : path.resolve(__dirname, './src/__tests__/mocks/dev-test-access.tsx'),
      '@': path.resolve(__dirname, './src'),
      '@bcams/core': path.resolve(__dirname, './packages/core/src'),
    },
  },
  base: './',
  build: {
    outDir: 'dist',
  },
  server: {
    port: 5173,
    strictPort: true,
  },
  test: {
    setupFiles: ['./src/__tests__/setup.ts'],
  },
}));
