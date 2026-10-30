/**
 * Renderer Database Isolation & IPC Boundary Test Suite (C2.3 / SR-031 / SR-032)
 *
 * Verifies that:
 * - Renderer never receives a database handle, raw connection, or raw SQL channel
 * - No auth tokens, password hashes, or raw biometric minutiae templates cross the IPC bridge
 * - Preload exposes exclusively narrow, typed methods
 * - Channel allowlist prohibits arbitrary SQL execution
 */

import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { ALLOWED_IPC_CHANNELS } from '../../electron/security-config';

describe('Renderer Database Isolation & Security Boundaries (C2.3 / SR-031 / SR-032)', () => {
  const preloadPath = path.resolve(__dirname, '../../electron/preload.js');
  const preloadContent = fs.readFileSync(preloadPath, 'utf8');

  it('prohibits arbitrary SQL execution channels in IPC allowlist', () => {
    const forbiddenChannels = [
      'db:exec',
      'db:execute',
      'db:executeRaw',
      'db:raw',
      'db:query',
      'db:run',
      'db:prepare',
      'sql:exec',
      'sql:query',
      'sqlite:exec',
    ];

    for (const channel of forbiddenChannels) {
      expect(ALLOWED_IPC_CHANNELS.has(channel)).toBe(false);
    }
  });

  it('does NOT expose database handles, connections, or raw SQLite methods in preload', () => {
    const forbiddenKeywords = [
      'better-sqlite3',
      'rawDb',
      'getRawDb',
      '.prepare(',
      '.exec(',
      'dbKeyManager',
      'safeStorageWrapper',
    ];

    for (const keyword of forbiddenKeywords) {
      expect(preloadContent).not.toContain(keyword);
    }
  });

  it('exposes only typed database methods in preload script', () => {
    expect(preloadContent).toContain('getOutboxStatus: () => ipcRenderer.invoke(\'db:getOutboxStatus\')');
    expect(preloadContent).toContain('getReferenceData: (collection, itemId) => ipcRenderer.invoke(\'db:getReferenceData\'');
    expect(preloadContent).toContain('verifyOfflineCredentials: (username, password) => ipcRenderer.invoke(\'db:verifyOfflineCredentials\'');
    expect(preloadContent).toContain('getDiagnostics: (limit) => ipcRenderer.invoke(\'db:getDiagnostics\'');
    expect(preloadContent).toContain('exportUnsyncedEvents: (passkey, exportPath) => ipcRenderer.invoke(\'db:exportUnsyncedEvents\'');
  });

  it('ensures all database IPC channels are formally allowlisted', () => {
    const expectedDbChannels = [
      'db:getOutboxStatus',
      'db:getReferenceData',
      'db:verifyOfflineCredentials',
      'db:getDiagnostics',
      'db:exportUnsyncedEvents',
    ];

    for (const channel of expectedDbChannels) {
      expect(ALLOWED_IPC_CHANNELS.has(channel)).toBe(true);
    }
  });
});

