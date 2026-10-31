/**
 * Automated Electron Fuses Readback Test
 * 
 * Reads the actual fuse wire from the packaged application binary
 * using @electron/fuses getCurrentFuseWire, verifying that all production
 * security fuses match AUTHORITATIVE_FUSES.
 * 
 * Satisfies: Requirement 4.
 */
import { describe, it, expect } from 'vitest';
import * as path from 'path';
import * as fs from 'fs';
import { getCurrentFuseWire, FuseV1Options, FuseState } from '@electron/fuses';
import { AUTHORITATIVE_FUSES } from '../../electron/security-config';

function resolvePackagedBinary(): string | null {
  const releaseDir = path.resolve(__dirname, '../../release');

  // macOS packaged binary inside .app bundle
  const macBinary = path.join(releaseDir, 'mac', 'BCAMS Desktop.app', 'Contents', 'MacOS', 'BCAMS Desktop');
  if (fs.existsSync(macBinary)) {
    return macBinary;
  }

  // Windows unpacked binary
  const winBinary = path.join(releaseDir, 'win-unpacked', 'BCAMS Desktop.exe');
  if (fs.existsSync(winBinary)) {
    return winBinary;
  }

  // Linux unpacked binary
  const linuxBinary = path.join(releaseDir, 'linux-unpacked', 'BCAMS Desktop');
  if (fs.existsSync(linuxBinary)) {
    return linuxBinary;
  }

  return null;
}

describe('Electron Fuses Readback Verification (Requirement 4)', () => {
  it('reads back wire state from real packaged build matching AUTHORITATIVE_FUSES', async () => {
    const binaryPath = resolvePackagedBinary();
    expect(binaryPath, 'Packaged binary should exist in release/ directory').not.toBeNull();

    const wire = await getCurrentFuseWire(binaryPath!);
    expect(wire).toBeDefined();

    // RunAsNode: false -> DISABLE (48)
    expect(wire[FuseV1Options.RunAsNode]).toBe(FuseState.DISABLE);
    expect(AUTHORITATIVE_FUSES.runAsNode).toBe(false);

    // EnableCookieEncryption: true -> ENABLE (49)
    expect(wire[FuseV1Options.EnableCookieEncryption]).toBe(FuseState.ENABLE);
    expect(AUTHORITATIVE_FUSES.enableCookieEncryption).toBe(true);

    // EnableNodeOptionsEnvironmentVariable: false -> DISABLE (48)
    expect(wire[FuseV1Options.EnableNodeOptionsEnvironmentVariable]).toBe(FuseState.DISABLE);
    expect(AUTHORITATIVE_FUSES.enableNodeOptionsEnvironmentVariable).toBe(false);

    // EnableNodeCliInspectArguments: false -> DISABLE (48)
    expect(wire[FuseV1Options.EnableNodeCliInspectArguments]).toBe(FuseState.DISABLE);
    expect(AUTHORITATIVE_FUSES.enableNodeCliInspectArguments).toBe(false);

    // EnableEmbeddedAsarIntegrityValidation: true -> ENABLE (49)
    expect(wire[FuseV1Options.EnableEmbeddedAsarIntegrityValidation]).toBe(FuseState.ENABLE);
    expect(AUTHORITATIVE_FUSES.enableEmbeddedAsarIntegrityValidation).toBe(true);

    // OnlyLoadAppFromAsar: true -> ENABLE (49)
    expect(wire[FuseV1Options.OnlyLoadAppFromAsar]).toBe(FuseState.ENABLE);
    expect(AUTHORITATIVE_FUSES.onlyLoadAppFromAsar).toBe(true);

    // GrantFileProtocolExtraPrivileges: false -> DISABLE (48)
    expect(wire[FuseV1Options.GrantFileProtocolExtraPrivileges]).toBe(FuseState.DISABLE);
    expect(AUTHORITATIVE_FUSES.grantFileProtocolExtraPrivileges).toBe(false);

    // LoadBrowserProcessSpecificV8Snapshot: false -> DISABLE (48)
    expect(wire[FuseV1Options.LoadBrowserProcessSpecificV8Snapshot]).toBe(FuseState.DISABLE);

    // Ninth fuse: WasmTrapHandlers -> ENABLE (49) per Electron runtime default
    expect(FuseV1Options.WasmTrapHandlers).toBe(8);
    expect(wire[FuseV1Options.WasmTrapHandlers]).toBe(FuseState.ENABLE);
  });
});
