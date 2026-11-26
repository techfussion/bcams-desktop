/**
 * BCAMS Desktop — Production Bundle Cleanliness & Mock Scan Test (C2.4 / L7)
 *
 * Verifies that production build artifacts in dist/ are strictly free of:
 * - Mock API adapters (mock-adapter, mockApi)
 * - Mock user accounts and personas (user-sa, user-hod, user-lec, user-stu-capturer, mockUsers)
 * - Test role cards and dev access switchers (dev-test-access, TEST_ROLE_PROFILES, "Development Personas")
 * - Unprotected dev bypasses
 */

import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

const FORBIDDEN_MOCK_MARKERS = [
  'mock-adapter',
  'mockApi',
  'user-sa',
  'user-hod',
  'user-lec',
  'user-stu-capturer',
  'dev-test-access',
  'setMockUser',
  'TEST_ROLE_PROFILES',
  'mockUsers',
  'Development Personas',
  'SimulatedAdapter',
  'simulated-adapter',
  'SecuGen',
];

describe('Production Bundle Mock Scanner (Locked Decision L7 / SR-031)', () => {
  const distDir = path.resolve(__dirname, '../../dist');

  it('ensures dist/ exists and contains compiled bundle files', () => {
    if (!fs.existsSync(distDir)) {
      // Build bundle if not already built
      execSync('npm run build', { cwd: path.resolve(__dirname, '../..'), stdio: 'inherit' });
    }
    expect(fs.existsSync(distDir)).toBe(true);
    const files = fs.readdirSync(distDir);
    expect(files).toContain('index.html');
    expect(files).toContain('assets');
  });

  it('asserts ZERO occurrences of mock markers in production JavaScript and HTML bundles', () => {
    const assetsDir = path.join(distDir, 'assets');
    const assetFiles = fs.readdirSync(assetsDir);
    const jsFiles = assetFiles.filter((f) => f.endsWith('.js'));
    const htmlFile = path.join(distDir, 'index.html');

    expect(jsFiles.length).toBeGreaterThan(0);

    const bundleContents: { file: string; content: string }[] = [];

    // Read HTML
    bundleContents.push({
      file: 'index.html',
      content: fs.readFileSync(htmlFile, 'utf8'),
    });

    // Read all JS chunks
    for (const jsFile of jsFiles) {
      bundleContents.push({
        file: jsFile,
        content: fs.readFileSync(path.join(assetsDir, jsFile), 'utf8'),
      });
    }

    const violations: { file: string; marker: string }[] = [];

    for (const { file, content } of bundleContents) {
      for (const marker of FORBIDDEN_MOCK_MARKERS) {
        if (content.includes(marker)) {
          violations.push({ file, marker });
        }
      }
    }

    expect(
      violations,
      `Found forbidden mock markers in production bundle: ${JSON.stringify(violations, null, 2)}`
    ).toEqual([]);
  });

  it('verifies index.html specifies strict CSP with app protocol and connect-src boundary', () => {
    const html = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');

    // CSP meta tag removed to prevent duplicate/restrictive policy collision with header (I1c)
    expect(html).not.toContain('http-equiv="Content-Security-Policy"');
    expect(html).not.toContain('connect-src');

    // Authoritative CSP header policy verified from security-config
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { getCspPolicy } = require('../../electron/security-config');
    const headerCsp = getCspPolicy({ isPackaged: true, apiUrl: 'https://api.institution.edu' });
    expect(headerCsp).toContain("default-src 'none'");
    expect(headerCsp).toContain("script-src 'self'");
    expect(headerCsp).toContain("frame-ancestors 'none'");
    expect(headerCsp).toContain("connect-src 'self' https://api.institution.edu wss://api.institution.edu;");
    expect(headerCsp).not.toContain('*');
    expect(headerCsp).not.toContain('localhost');

    // Remote fonts CDN removed
    expect(html).not.toContain('fonts.googleapis.com');
    expect(html).not.toContain('fonts.gstatic.com');
  });

  it('verifies test workers and smoke proof modules are excluded from package configuration (Item 1 & Item 13)', () => {
    const pkgPath = path.resolve(__dirname, '../../package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));

    // Verify package configuration excludes test files
    expect(pkg.build).toBeDefined();
    expect(pkg.build.beforePack).toBe('scripts/before-pack.js');
    expect(pkg.build.files).toContain('!electron/storage/crash-test-worker.js');
    expect(pkg.build.files).toContain('!electron/scanner/simulated-adapter.js');
    expect(pkg.build.files).toContain('!electron/scanner/simulated-adapter.d.ts');

    // Test beforePack exclusion logic for release builds
    const beforePack = require('../../scripts/before-pack');
    const dummyContext = {
      packager: {
        config: {
          files: ['dist/**/*', 'electron/**/*'],
        },
      },
    };

    const originalEnv = process.env.BCAMS_BUILD_SMOKE;
    delete process.env.BCAMS_BUILD_SMOKE;
    beforePack(dummyContext);

    expect(dummyContext.packager.config.files).toContain('!electron/smoke-proof.js');
    expect(dummyContext.packager.config.files).toContain('!electron/storage/crash-test-worker.js');
    expect(dummyContext.packager.config.files).toContain('!electron/scanner/simulated-adapter.js');
    expect(dummyContext.packager.config.files).toContain('!electron/scanner/simulator-driver.js');

    if (originalEnv) process.env.BCAMS_BUILD_SMOKE = originalEnv;
  });
});

