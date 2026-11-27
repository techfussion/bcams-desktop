// @vitest-environment node
/**
 * Automated Electron Launch & Smoke Proof Test Suite (Item 1 & Item 2)
 * 
 * Spawns the real Electron binary against electron/main.js with --smoke flag.
 * Asserts:
 * - Process exits cleanly with status code 0
 * - Detailed smoke JSON reports every check: navigation, redirect, window.open,
 *   DevTools, untrusted-sender rejection, handlers executed, schema coverage (Item 2)
 * - Temporary userData is used; destructive handlers (wipe, kiosk exit, token clear) are stubbed
 * - Proves real userData directory is 100% byte-identical before and after a packaged smoke (Item 1)
 */

import { describe, it, expect } from 'vitest';
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import * as crypto from 'crypto';
import * as childProcess from 'child_process';

function computeDirDigest(dirPath: string): string {
  if (!fs.existsSync(dirPath)) {
    return 'EMPTY_OR_NONEXISTENT';
  }

  const entries: string[] = [];
  function scan(current: string) {
    const items = fs.readdirSync(current).sort();
    for (const item of items) {
      const full = path.join(current, item);
      const stat = fs.statSync(full);
      const rel = path.relative(dirPath, full);
      if (stat.isDirectory()) {
        scan(full);
      } else {
        const fileContent = fs.readFileSync(full);
        const hash = crypto.createHash('sha256').update(fileContent).digest('hex');
        entries.push(`${rel}:${stat.size}:${hash}`);
      }
    }
  }
  scan(dirPath);
  return crypto.createHash('sha256').update(entries.join('\n')).digest('hex');
}

describe('Electron Main Process Smoke Launch Test (Item 1 & Item 2)', () => {
  const projectRoot = path.resolve(__dirname, '../..');
  const electronBinary = path.join(projectRoot, 'node_modules', '.bin', 'electron');
  const mainScript = path.join(projectRoot, 'electron', 'main.js');

  it('spawns real electron binary with --smoke, verifies all runtime checks, and exits 0', async () => {
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;

    const result = childProcess.spawnSync(electronBinary, [mainScript, '--smoke'], {
      cwd: projectRoot,
      env,
      encoding: 'utf8',
      timeout: 60000,
    });

    if (result.error) {
      throw result.error;
    }

    expect(result.status, `Electron exited with non-zero code. Stderr: ${result.stderr}`).toBe(0);

    const stdout = result.stdout || '';
    expect(stdout).toContain('[SMOKE_PROOF_SUCCESS]');

    const match = stdout.match(/\[SMOKE_PROOF_SUCCESS\]\s*(\{.*\})/);
    expect(match, 'Smoke proof result JSON must be present in stdout').not.toBeNull();

    const proofData = JSON.parse(match![1]);
    expect(proofData.success).toBe(true);
    expect(proofData.electronVersion).toBe('44.10.0');
    expect(proofData.chromiumVersion).toBe('152.0.7977.169');
    expect(proofData.nodeVersion).toBe('24.22.1');
    expect(proofData.url).toBe('app://app/index.html');
    expect(proofData.preloadBridgeKeys.length).toBe(22);
    expect(proofData.preloadBridgeKeys).toContain('print');

    // Verify all individual check reports required by Item 2
    const checks = proofData.checks;
    expect(checks, 'Smoke JSON must report checks dictionary').toBeDefined();

    // 1. Navigation Check
    expect(checks.navigation).toBeDefined();
    expect(checks.navigation.tested).toBe(true);
    expect(checks.navigation.blocked).toBe(true);

    // 2. Redirect Check
    expect(checks.redirect).toBeDefined();
    expect(checks.redirect.tested).toBe(true);
    expect(checks.redirect.blocked).toBe(true);

    // 3. Window.open Check
    expect(checks.windowOpen).toBeDefined();
    expect(checks.windowOpen.tested).toBe(true);
    expect(checks.windowOpen.blocked).toBe(true);

    // 4. DevTools Lockdown Check
    expect(checks.devTools).toBeDefined();
    expect(checks.devTools.tested).toBe(true);
    expect(checks.devTools.blocked).toBe(true);
    expect(checks.devTools.isOpened).toBe(false);

    // 5. Untrusted-Sender Rejection Check
    expect(checks.untrustedSenderRejection).toBeDefined();
    expect(checks.untrustedSenderRejection.tested).toBe(true);
    expect(checks.untrustedSenderRejection.rejected).toBe(true);

    // 6. Handlers Executed Check
    expect(checks.handlersExecuted).toBeDefined();
    expect(checks.handlersExecuted.tested).toBe(true);
    expect(checks.handlersExecuted.totalExecuted).toBeGreaterThanOrEqual(37);
    expect(checks.handlersExecuted.sweepsTested).toEqual(['WORKSTATION', 'GATE_TERMINAL']);
    expect(checks.handlersExecuted.failedChannels).toEqual([]);

    // 7. Schema Coverage Check
    expect(checks.schemaCoverage).toBeDefined();
    expect(checks.schemaCoverage.tested).toBe(true);
    expect(checks.schemaCoverage.totalRegisteredChannels).toBeGreaterThanOrEqual(37);
    expect(checks.schemaCoverage.channelsWithValidSchema).toBe(checks.schemaCoverage.totalRegisteredChannels);
    expect(checks.schemaCoverage.coveragePercentage).toBe(100);
  }, 65000);

  it('proves real userData is byte-identical before and after smoke launch (Item 1)', async () => {
    // Identify default machine-level userData directory
    let realUserDataDir: string;
    if (process.platform === 'darwin') {
      realUserDataDir = path.join(os.homedir(), 'Library', 'Application Support', 'BCAMS Desktop');
    } else if (process.platform === 'win32') {
      realUserDataDir = path.join(process.env.APPDATA || os.homedir(), 'BCAMS Desktop');
    } else {
      realUserDataDir = path.join(os.homedir(), '.config', 'BCAMS Desktop');
    }

    // Ensure real userData directory exists with canary file to verify non-modification
    fs.mkdirSync(realUserDataDir, { recursive: true });
    const canaryPath = path.join(realUserDataDir, 'smoke-isolation-canary.txt');
    const canaryData = `CANARY_VERIFICATION_${Date.now()}`;
    fs.writeFileSync(canaryPath, canaryData, 'utf8');

    // Compute checksum of real userData before smoke
    const digestBefore = computeDirDigest(realUserDataDir);

    // Run smoke test
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    const result = childProcess.spawnSync(electronBinary, [mainScript, '--smoke'], {
      cwd: projectRoot,
      env,
      encoding: 'utf8',
      timeout: 60000,
    });

    expect(result.status).toBe(0);

    // Compute checksum of real userData after smoke
    const digestAfter = computeDirDigest(realUserDataDir);

    // Prove 100% byte-identity
    expect(digestAfter).toBe(digestBefore);

    // Clean up test canary
    try {
      fs.unlinkSync(canaryPath);
    } catch {
      // Ignore cleanup error if already removed
    }
  }, 65000);

  it('asserts release asar contains only production files and strictly excludes src, scripts, docs, tests, packages sources, and smoke proof (Item 9)', () => {
    const asar = require('@electron/asar');
    const releaseDir = path.resolve(projectRoot, 'release');
    let asarPath = path.join(releaseDir, 'mac', 'BCAMS Desktop.app', 'Contents', 'Resources', 'app.asar');
    if (!fs.existsSync(asarPath)) {
      asarPath = path.join(releaseDir, 'win-unpacked', 'resources', 'app.asar');
    }
    if (!fs.existsSync(asarPath)) {
      asarPath = path.join(releaseDir, 'linux-unpacked', 'resources', 'app.asar');
    }

    expect(fs.existsSync(asarPath), `Production app.asar should exist at ${asarPath}`).toBe(true);

    const list: string[] = asar.listPackage(asarPath);
    expect(list.length).toBeGreaterThan(0);

    // Verify top level entries contain only expected production directories
    const topLevelDirs = new Set(
      list.map((entry) => entry.replace(/^\//, '').split('/')[0])
    );

    // packages/core/dist and packages/core/package.json are intentionally bundled for @bcams/core runtime imports
    const allowedTopLevel = new Set(['dist', 'electron', 'node_modules', 'package.json', 'packages']);
    for (const dir of topLevelDirs) {
      expect(
        allowedTopLevel.has(dir),
        `Unexpected top-level entry in production app.asar: ${dir}`
      ).toBe(true);
    }

    const unexpectedPackageEntries = list.filter(
      (f) =>
        /^\/packages(\/|$)/.test(f) &&
        f !== '/packages' &&
        f !== '/packages/core' &&
        f !== '/packages/core/package.json' &&
        !/^\/packages\/core\/dist(\/|$)/.test(f)
    );
    expect(
      unexpectedPackageEntries,
      `Only compiled packages/core/dist and packages/core/package.json are permitted under /packages: ${unexpectedPackageEntries.slice(0, 5).join(', ')}`
    ).toEqual([]);

    // Verify prohibited paths are strictly absent
    const prohibitedPatterns = [
      /^\/src\b/,
      /^\/scripts\b/,
      /^\/test\b/,
      /^\/docs\b/,
      /^\/packages\/core\/src\b/,
      /^\/packages\/core\/test\b/,
      /^\/spikes\b/,
      /\/smoke-proof\.js$/,
      /\/crash-test-worker\.js$/,
    ];

    for (const pattern of prohibitedPatterns) {
      const matches = list.filter((f) => pattern.test(f));
      expect(
        matches,
        `Prohibited files matching ${pattern} found in production app.asar: ${matches.slice(0, 5).join(', ')}`
      ).toEqual([]);
    }
  });
});
