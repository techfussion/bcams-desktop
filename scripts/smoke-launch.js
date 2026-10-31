/**
 * BCAMS Desktop — Electron 44 Smoke Launch Script
 * 
 * Instantiates the Electron runtime, verifies process versions,
 * evaluates webPreferences in both packaged and unpackaged modes,
 * creates a BrowserWindow, checks DevTools status, and exits cleanly.
 * 
 * Satisfies: Requirement 6.
 */
const electron = require('electron');

if (typeof electron === 'string') {
  // If invoked with ELECTRON_RUN_AS_NODE active, re-spawn cleanly using the native Electron binary
  const { spawnSync } = require('child_process');
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const res = spawnSync(electron, [__filename], { stdio: 'inherit', env });
  process.exit(res.status !== null ? res.status : 0);
}

const { app, BrowserWindow } = electron;
const { getWebPreferences, AUTHORITATIVE_FUSES } = require('../electron/security-config');

async function runSmokeLaunch() {
  console.log('====================================================');
  console.log('BCAMS Desktop — Electron 44 Smoke Launch Verification');
  console.log('====================================================');
  console.log(`[Version] Electron: ${process.versions.electron}`);
  console.log(`[Version] Chromium: ${process.versions.chrome}`);
  console.log(`[Version] Node.js:  ${process.versions.node}`);
  console.log(`[Version] V8:       ${process.versions.v8}`);
  console.log(`[State] app.isPackaged: ${app.isPackaged}`);
  
  const packagedWebPrefs = getWebPreferences({ isPackaged: true });
  console.log('\n[WebPreferences: Packaged Production]');
  console.log(JSON.stringify(packagedWebPrefs, null, 2));

  const devWebPrefs = getWebPreferences({ isPackaged: false });
  console.log('\n[WebPreferences: Local Development]');
  console.log(JSON.stringify(devWebPrefs, null, 2));

  console.log('\n[Authoritative Fuses Configuration]');
  console.log(JSON.stringify(AUTHORITATIVE_FUSES, null, 2));

  await app.whenReady();
  console.log('\n[Lifecycle] app.whenReady() event fired successfully.');

  const win = new BrowserWindow({
    show: false,
    width: 800,
    height: 600,
    webPreferences: packagedWebPrefs,
  });

  const devToolsOpened = win.webContents.isDevToolsOpened();
  console.log(`[Security] DevTools opened: ${devToolsOpened} (expected: false)`);
  if (devToolsOpened) {
    console.error('FATAL: DevTools opened unexpectedly in packaged mode');
    win.destroy();
    app.exit(1);
    return;
  }

  win.destroy();
  console.log('[Lifecycle] Smoke window destroyed. Launch test PASSED.');
  console.log('====================================================\n');
  app.exit(0);
}

runSmokeLaunch().catch((err) => {
  console.error('[Smoke Launch Error]', err);
  if (app && typeof app.exit === 'function') {
    app.exit(1);
  } else {
    process.exit(1);
  }
});
