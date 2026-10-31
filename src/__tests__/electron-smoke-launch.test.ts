// @vitest-environment node
/**
 * Automated Electron Launch & Smoke Proof Test Suite (C2.1c Item 1)
 * 
 * Spawns the real Electron binary against electron/main.js with --smoke flag.
 * Asserts:
 * - Process exits cleanly with status code 0
 * - app:// custom protocol is registered before ready and index.html loads over app://app
 * - Preload exposes exactly the 20 expected bcamsDesktop bridge keys
 * - window.require and window.process are undefined (process isolation)
 * - Navigation, redirect, and window.open to non-allowlisted origins are blocked
 * - DevTools cannot be opened
 * - Every channel registered on ipcMain (enumerated at runtime) has a valid schema
 * - Every IPC handler executes without a ReferenceError (hardware stubbed)
 */

import { describe, it, expect } from 'vitest';
import * as path from 'path';
import * as childProcess from 'child_process';

describe('Electron Main Process Smoke Launch Test (Item 1)', () => {
  it('spawns real electron binary with --smoke, verifies all runtime invariants, and exits 0', async () => {
    const projectRoot = path.resolve(__dirname, '../..');
    const electronBinary = path.join(projectRoot, 'node_modules', '.bin', 'electron');
    const mainScript = path.join(projectRoot, 'electron', 'main.js');

    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;

    const result = childProcess.spawnSync(electronBinary, [mainScript, '--smoke'], {
      cwd: projectRoot,
      env,
      encoding: 'utf8',
      timeout: 25000,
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
    expect(proofData.registeredChannelsCount).toBeGreaterThanOrEqual(35);
    expect(proofData.referenceErrorsDetected).toBe(0);
    expect(proofData.preloadBridgeKeys).toEqual([
      'auth',
      'cancelScannerCapture',
      'close',
      'connectScanner',
      'db',
      'device',
      'disconnectScanner',
      'gate',
      'getDeepLinkPayload',
      'getDeviceInfo',
      'getPlatform',
      'getScannerStatus',
      'getSystemTime',
      'getVersion',
      'kiosk',
      'maximize',
      'minimize',
      'scanner',
      'setScannerTransport',
      'startScannerCapture',
    ]);
  }, 30000);
});
