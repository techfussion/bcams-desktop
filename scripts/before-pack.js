/**
 * BCAMS Desktop — Electron Builder Before-Pack Hook
 * 
 * Enforces packaging boundaries:
 * 1. In release builds (BCAMS_BUILD_SMOKE !== '1'), smoke proof test code
 *    (smoke-proof.js) is strictly excluded from the bundle (Item 1).
 * 2. Test harness worker (crash-test-worker.js) is strictly excluded from all
 *    packaged distributions (Item 13).
 */

module.exports = async function beforePack(context) {
  if (Array.isArray(context.packager.config.files)) {
    // Always exclude test worker
    if (!context.packager.config.files.includes('!electron/storage/crash-test-worker.js')) {
      context.packager.config.files.push('!electron/storage/crash-test-worker.js');
    }

    const isSmokeBuild = process.env.BCAMS_BUILD_SMOKE === '1';
    if (!isSmokeBuild) {
      console.log('[Packaging] Production release build: excluding smoke-proof.js from bundle.');
      if (!context.packager.config.files.includes('!electron/smoke-proof.js')) {
        context.packager.config.files.push('!electron/smoke-proof.js');
      }
    } else {
      console.log('[Packaging] Smoke verification build: including smoke-proof.js in bundle.');
      // Remove exclusion if present
      context.packager.config.files = context.packager.config.files.filter(
        (f) => f !== '!electron/smoke-proof.js'
      );
    }
  }
};
