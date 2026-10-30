/**
 * BCAMS Desktop — Electron Fuses Setter
 * 
 * Invoked during electron-builder afterPack hook to flip production security fuses
 * directly on the packaged executable binary.
 * 
 * Enforces:
 * - RunAsNode = false
 * - EnableCookieEncryption = true
 * - EnableNodeOptionsEnvironmentVariable = false
 * - EnableNodeCliInspectArguments = false
 * - EnableEmbeddedAsarIntegrityValidation = true
 * - OnlyLoadAppFromAsar = true
 */
const { flipFuses, FuseVersion, FuseV1Options } = require('@electron/fuses');
const path = require('path');

module.exports = async function setFuses(context) {
  const { appOutDir, packager } = context;
  const ext = packager.platform.name === 'windows' ? '.exe' : '';
  const electronBinaryPath = path.join(appOutDir, `${packager.appInfo.productFilename}${ext}`);

  console.log(`[Fuses] Setting Electron production security fuses on: ${electronBinaryPath}`);

  await flipFuses(electronBinaryPath, {
    version: FuseVersion.V1,
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableCookieEncryption]: true,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
    [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
    [FuseV1Options.OnlyLoadAppFromAsar]: true,
  });

  console.log('[Fuses] All security fuses successfully flipped.');
};

