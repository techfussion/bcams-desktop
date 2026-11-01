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

  // Always exclude test worker
  addExclusion('!electron/storage/crash-test-worker.js');

  if (!isSmokeBuild) {
    console.log('[Packaging] Production release build: excluding smoke-proof.js from bundle.');
    addExclusion('!electron/smoke-proof.js');
  } else {
    console.log('[Packaging] Smoke verification build: including smoke-proof.js in bundle.');
    removeExclusion('!electron/smoke-proof.js');
  }
};
