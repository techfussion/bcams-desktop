// @vitest-environment node
/**
 * Automated Unit Test Suite for API Origin Resolution & Validation (C2.1c Item 3)
 * 
 * Verifies:
 * 1. Environment variable priority (process.env.BCAMS_API_URL).
 * 2. Institutional provisioned file parsing (<userData>/config/api-origin.json).
 * 3. Packaged mode HTTPS enforcement (rejects http:// with SecurityError fail-closed).
 * 4. Behavior when absent in packaged mode (returns null for offline mode).
 * 5. Development mode behavior (permits HTTP localhost).
 * 6. Origin normalization (strips path, query, hash, trailing slashes).
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { resolveApiOrigin, normalizeApiOrigin } from '../../electron/config/api-origin';

describe('API Origin Resolution & Security Validation (Item 3)', () => {
  let tempDir: string;
  const originalEnv = { ...process.env };

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcams-api-origin-test-'));
    delete process.env.BCAMS_API_URL;
    delete process.env.VITE_API_URL;
  });

  afterEach(() => {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // Ignore temporary directory cleanup failure
    }
    process.env = { ...originalEnv };
  });

  describe('1. Packaged Mode HTTPS Enforcement', () => {
    it('accepts valid HTTPS origin in packaged mode', () => {
      const origin = resolveApiOrigin({
        isPackaged: true,
        envUrl: 'https://api.institution.edu/v1/auth',
      });
      expect(origin).toBe('https://api.institution.edu');
    });

    it('rejects HTTP origin in packaged mode with SecurityError', () => {
      expect(() => {
        resolveApiOrigin({
          isPackaged: true,
          envUrl: 'http://insecure.institution.edu',
        });
      }).toThrow(/SecurityError: Packaged production builds strictly require HTTPS/);
    });

    it('rejects HTTP localhost origin in packaged mode with SecurityError', () => {
      expect(() => {
        resolveApiOrigin({
          isPackaged: true,
          envUrl: 'http://localhost:8000',
        });
      }).toThrow(/SecurityError: Packaged production builds strictly require HTTPS/);
    });
  });

  describe('2. Behavior When Absent', () => {
    it('returns null when absent in packaged mode (enabling offline mode)', () => {
      const origin = resolveApiOrigin({
        isPackaged: true,
        envUrl: undefined,
        userDataPath: tempDir,
      });
      expect(origin).toBeNull();
    });

    it('falls back to local development origin when unpackaged', () => {
      const origin = resolveApiOrigin({
        isPackaged: false,
        envUrl: undefined,
        userDataPath: tempDir,
      });
      expect(origin).toBe('http://localhost:8000');
    });
  });

  describe('3. Provisioned Institutional Configuration File', () => {
    it('resolves API origin from provisioned config file when env is absent', () => {
      const configDir = path.join(tempDir, 'config');
      fs.mkdirSync(configDir, { recursive: true });
      const configFile = path.join(configDir, 'api-origin.json');
      fs.writeFileSync(configFile, JSON.stringify({ apiUrl: 'https://gateway.institution.edu:8443/api' }));

      const origin = resolveApiOrigin({
        isPackaged: true,
        userDataPath: tempDir,
      });
      expect(origin).toBe('https://gateway.institution.edu:8443');
    });

    it('rejects HTTP origin in provisioned config file when packaged', () => {
      const configDir = path.join(tempDir, 'config');
      fs.mkdirSync(configDir, { recursive: true });
      const configFile = path.join(configDir, 'api-origin.json');
      fs.writeFileSync(configFile, JSON.stringify({ apiUrl: 'http://plain-http.institution.edu' }));

      expect(() => {
        resolveApiOrigin({
          isPackaged: true,
          userDataPath: tempDir,
        });
      }).toThrow(/SecurityError/);
    });

    it('prefers environment variable over provisioned config file', () => {
      const configDir = path.join(tempDir, 'config');
      fs.mkdirSync(configDir, { recursive: true });
      const configFile = path.join(configDir, 'api-origin.json');
      fs.writeFileSync(configFile, JSON.stringify({ apiUrl: 'https://provisioned.institution.edu' }));

      const origin = resolveApiOrigin({
        isPackaged: true,
        envUrl: 'https://env-override.institution.edu',
        userDataPath: tempDir,
      });
      expect(origin).toBe('https://env-override.institution.edu');
    });
  });

  describe('4. Origin Normalization', () => {
    it('normalizes URLs by stripping path, queries, and fragments', () => {
      expect(normalizeApiOrigin('https://api.edu:443/some/path?param=1#frag', true)).toBe('https://api.edu');
      expect(normalizeApiOrigin('https://auth.institution.edu/api/v2/', true)).toBe('https://auth.institution.edu');
    });

    it('throws error on malformed URL strings', () => {
      expect(() => normalizeApiOrigin('not-a-valid-url', false)).toThrow(/Invalid API origin URL/);
    });
  });
});
