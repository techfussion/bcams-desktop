/**
 * BCAMS Desktop — Electron Fuses Setter
 * 
 * Invoked during electron-builder afterPack hook to flip production security fuses
 * directly on the packaged executable binary.
 * 
 * Single authoritative source of fuses definition: electron/security-config.js.
 * 
 * ORDERING CONSTRAINT:
 * Fuses MUST be set during afterPack (after files are bundled into the binary,
 * but BEFORE code signing / notarization). Setting fuses modifies the executable
 * binary bytes; any subsequent modification after signing would invalidate the
 * cryptographic signature. Furthermore, embedded ASAR integrity requires the
 * checksum of app.asar to match the embedded fuse validation wire.
 */
const { flipFuses, FuseVersion, FuseV1Options } = require('@electron/fuses');
const path = require('path');
const { AUTHORITATIVE_FUSES } = require('../electron/security-config');

module.exports = async function setFuses(context) {
  const { appOutDir, packager } = context;
  
  let electronBinaryPath;
  if (packager.platform.name === 'mac') {
    electronBinaryPath = path.join(
      appOutDir,
      `${packager.appInfo.productFilename}.app`,
      'Contents',
      'MacOS',
      packager.appInfo.productFilename
    );
  } else if (packager.platform.name === 'windows') {
    electronBinaryPath = path.join(appOutDir, `${packager.appInfo.productFilename}.exe`);
  } else {
    electronBinaryPath = path.join(appOutDir, packager.appInfo.productFilename);
  }

  console.log(`[Fuses] Setting Electron production security fuses on: ${electronBinaryPath}`);

  await flipFuses(electronBinaryPath, {
    version: FuseVersion.V1,
    [FuseV1Options.RunAsNode]: AUTHORITATIVE_FUSES.runAsNode,
    [FuseV1Options.EnableCookieEncryption]: AUTHORITATIVE_FUSES.enableCookieEncryption,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: AUTHORITATIVE_FUSES.enableNodeOptionsEnvironmentVariable,
    [FuseV1Options.EnableNodeCliInspectArguments]: AUTHORITATIVE_FUSES.enableNodeCliInspectArguments,
    [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: AUTHORITATIVE_FUSES.enableEmbeddedAsarIntegrityValidation,
    [FuseV1Options.OnlyLoadAppFromAsar]: AUTHORITATIVE_FUSES.onlyLoadAppFromAsar,
    [FuseV1Options.GrantFileProtocolExtraPrivileges]: AUTHORITATIVE_FUSES.grantFileProtocolExtraPrivileges,
  });

  console.log('[Fuses] All security fuses successfully flipped per AUTHORITATIVE_FUSES.');
};
