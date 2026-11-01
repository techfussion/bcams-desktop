// @vitest-environment node
/**
 * Automated Unit Test Suite for API Origin Resolution & Security Validation (Item 3)
 * 
 * Verifies:
 * 1. Environment variable override ONLY when !isPackaged (ignored when isPackaged === true).
 * 2. Packaged mode reads provisioned machine-level file or build-time constant.
 * 3. Packaged mode strictly enforces HTTPS (rejects http:// fail-closed with SecurityError).
 * 4. Zero VITE_API_URL fallback in packaged mode (returns null for offline mode).
 * 5. Development mode permits HTTP localhost and environment overrides.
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

  describe('1. Environment Override Boundary (Env Override ONLY when !isPackaged)', () => {
    it('ignores BCAMS_API_URL and envUrl in packaged mode', () => {
      process.env.BCAMS_API_URL = 'https://attacker-env.institution.edu';
      const origin = resolveApiOrigin({
        isPackaged: true,
        envUrl: 'https://attacker-env.institution.edu',
      });
      // In packaged mode with no provisioned file, must return null, ignoring env
      expect(origin).toBeNull();
    });

    it('honors BCAMS_API_URL and envUrl when unpackaged (!isPackaged)', () => {
      process.env.BCAMS_API_URL = 'https://valid-dev.institution.edu';
      const origin = resolveApiOrigin({
        isPackaged: false,
      });
      expect(origin).toBe('https://valid-dev.institution.edu');
    });
  });

  describe('2. Packaged Mode Provisioned Machine-Level File & Build-Time Constant', () => {
    it('reads HTTPS origin from provisioned machine-level config file in packaged mode', () => {
      const configFile = path.join(tempDir, 'api-origin.json');
      fs.writeFileSync(configFile, JSON.stringify({ apiUrl: 'https://gateway.institution.edu:8443/api/v1' }));

      const origin = resolveApiOrigin({
        isPackaged: true,
        configPath: configFile,
      });
      expect(origin).toBe('https://gateway.institution.edu:8443');
    });

    it('reads HTTPS origin from build-time constant in packaged mode when file is absent', () => {
      const origin = resolveApiOrigin({
        isPackaged: true,
        configPath: path.join(tempDir, 'nonexistent.json'),
        buildTimeConstant: 'https://embedded-prod.institution.edu',
      });
      expect(origin).toBe('https://embedded-prod.institution.edu');
    });

    it('prefers provisioned machine-level file over build-time constant in packaged mode', () => {
      const configFile = path.join(tempDir, 'api-origin.json');
      fs.writeFileSync(configFile, JSON.stringify({ apiUrl: 'https://machine-override.institution.edu' }));

      const origin = resolveApiOrigin({
        isPackaged: true,
        configPath: configFile,
        buildTimeConstant: 'https://embedded-prod.institution.edu',
      });
      expect(origin).toBe('https://machine-override.institution.edu');
    });

    it('packaged mode never reads from userData, even if a config file is present in userData', () => {
      const userDataConfig = path.join(tempDir, 'userData-api-origin.json');
      fs.writeFileSync(userDataConfig, JSON.stringify({ apiUrl: 'https://user-data-attacker.institution.edu' }));

      const origin = resolveApiOrigin({
        isPackaged: true,
        configPath: path.join(tempDir, 'nonexistent-machine.json'),
        // @ts-expect-error userDataPath is prohibited in packaged mode
        userDataPath: tempDir,
      });
      expect(origin).toBeNull();
    });
  });

  describe('3. Packaged Mode HTTPS Enforcement', () => {
    it('rejects HTTP origin in provisioned file with SecurityError when packaged', () => {
      const configFile = path.join(tempDir, 'insecure.json');
      fs.writeFileSync(configFile, JSON.stringify({ apiUrl: 'http://insecure.institution.edu' }));

      expect(() => {
        resolveApiOrigin({
          isPackaged: true,
          configPath: configFile,
        });
      }).toThrow(/SecurityError: Packaged production builds strictly require HTTPS/);
    });

    it('rejects HTTP build-time constant with SecurityError when packaged', () => {
      expect(() => {
        resolveApiOrigin({
          isPackaged: true,
          configPath: path.join(tempDir, 'nonexistent.json'),
          buildTimeConstant: 'http://insecure-constant.institution.edu',
        });
      }).toThrow(/SecurityError: Packaged production builds strictly require HTTPS/);
    });
  });

  describe('4. Behavior When Absent & Zero VITE_API_URL Fallback in Packaged Mode', () => {
    it('returns null in packaged mode even if VITE_API_URL is set in environment', () => {
      process.env.VITE_API_URL = 'http://localhost:8000';
      const origin = resolveApiOrigin({
        isPackaged: true,
        configPath: path.join(tempDir, 'nonexistent.json'),
      });
      expect(origin).toBeNull();
    });

    it('falls back to VITE_API_URL or http://localhost:3000 ONLY when unpackaged', () => {
      process.env.VITE_API_URL = 'http://localhost:4000';
      const originWithEnv = resolveApiOrigin({
        isPackaged: false,
      });
      expect(originWithEnv).toBe('http://localhost:4000');

      delete process.env.VITE_API_URL;
      const originDefault = resolveApiOrigin({
        isPackaged: false,
      });
      expect(originDefault).toBe('http://localhost:3000');
    });
  });

  describe('5. Origin Normalization', () => {
    it('normalizes URLs by stripping path, queries, and fragments', () => {
      expect(normalizeApiOrigin('https://api.edu:443/some/path?param=1#frag', true)).toBe('https://api.edu');
      expect(normalizeApiOrigin('https://auth.institution.edu/api/v2/', true)).toBe('https://auth.institution.edu');
    });

    it('throws error on malformed URL strings', () => {
      expect(() => normalizeApiOrigin('not-a-valid-url', false)).toThrow(/Invalid API origin URL/);
    });
  });
});
