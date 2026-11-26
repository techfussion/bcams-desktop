/**
 * BCAMS Desktop — Electron Builder Before-Pack Hook
 * 
 * Enforces packaging boundaries:
 * 1. In release builds (BCAMS_BUILD_SMOKE !== '1'), smoke proof test code
 *    (smoke-proof.js) is excluded from the bundle.
 * 2. Test harness worker (crash-test-worker.js) is excluded from all
 *    packaged distributions.
 */

module.exports = async function beforePack(context) {
  const isSmokeBuild = process.env.BCAMS_BUILD_SMOKE === '1';
  const files = context.packager.config.files;

  function addExclusion(pattern) {
    if (Array.isArray(files)) {
      let addedToFilter = false;
      for (const item of files) {
        if (typeof item === 'object' && item !== null && Array.isArray(item.filter)) {
          if (!item.filter.includes(pattern)) {
            item.filter.push(pattern);
          }
          addedToFilter = true;
        }
      }
      if (!addedToFilter) {
        if (!files.includes(pattern)) {
          files.push(pattern);
        }
      }
    }
  }

  function removeExclusion(pattern) {
    if (Array.isArray(files)) {
      for (const item of files) {
        if (typeof item === 'object' && item !== null && Array.isArray(item.filter)) {
          item.filter = item.filter.filter((p) => p !== pattern);
        }
      }
      context.packager.config.files = files.filter((p) => p !== pattern);
    }
  }

  // Always exclude test workers and any scanner simulator modules
  addExclusion('!electron/storage/crash-test-worker.js');
  addExclusion('!electron/scanner/simulated-adapter.js');
  addExclusion('!electron/scanner/simulated-adapter.d.ts');
  addExclusion('!electron/scanner/simulator-driver.js');
  addExclusion('!spikes/**');

  if (!isSmokeBuild) {
    console.log('[Packaging] Production release build: excluding smoke-proof.js from bundle.');
    addExclusion('!electron/smoke-proof.js');
  } else {
    console.log('[Packaging] Smoke verification build: including smoke-proof.js in bundle.');
    removeExclusion('!electron/smoke-proof.js');
  }
};
