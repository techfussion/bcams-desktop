/**
 * BCAMS Desktop — Batch 15 Kiosk Enter -> Wrong Code -> Correct Code -> Sign In -> Re-Enter Verification
 *
 * Usage:
 *   TMPD=$(mktemp -d /tmp/bcams-d7-XXXXXX)
 *   env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron scripts/verify-batch15-kiosk.js seed "$TMPD"
 *   env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron scripts/verify-batch15-kiosk.js run "$TMPD"
 *   rm -rf "$TMPD"
 */

const { app, BrowserWindow } = require('electron');
const path = require('path');

const mode = process.argv[2];
const userDataDir = process.argv[3];

if (!mode || !userDataDir) {
  console.error('Usage: electron scripts/verify-batch15-kiosk.js <seed|run> <userDataDir>');
  process.exit(1);
}

app.setPath('userData', userDataDir);

if (mode === 'seed') {
  const { SafeStorageWrapper } = require(path.join(__dirname, '../electron/safe-storage'));
  const { EncryptedDatabase } = require(path.join(__dirname, '../electron/storage/encrypted-database'));
  const { DbKeyManager } = require(path.join(__dirname, '../electron/storage/db-key-manager'));
  const { DeviceKeyManager } = require(path.join(__dirname, '../electron/device/device-key-manager'));
  const { hashOfflinePassword } = require(path.join(__dirname, '../electron/storage/credential-verifier'));

  app.whenReady().then(async () => {
    const dbDir = path.join(userDataDir, 'storage');
    const dbPath = path.join(dbDir, 'bcams-data.db');
    const keyPath = path.join(dbDir, 'keys', 'db.key.enc');
    const devKeyPath = path.join(dbDir, 'keys', 'device-key.enc');
    const safeStorageWrapper = new SafeStorageWrapper();

    const dbKeyMgr = new DbKeyManager(keyPath, safeStorageWrapper);
    const encDb = new EncryptedDatabase(dbPath, dbKeyMgr);
    encDb.open();
    const dkm = new DeviceKeyManager(devKeyPath, safeStorageWrapper);
    const keyInfo = dkm.generateAndWrapKeyPair();
    const exitHash = await hashOfflinePassword('654321');
    encDb.getRawDb().prepare(`
      INSERT INTO device_identity (device_id, institution_id, human_device_id, public_key, enrolled_at, status, device_role, exit_code_hash, exit_code_version)
      VALUES ('gate-real-d7', 'INST-01', 'GT-D7-01', ?, ?, 'ACTIVE', 'GATE_TERMINAL', ?, 1)
    `).run(keyInfo.publicKey, new Date().toISOString(), exitHash);
    encDb.close();
    console.log('[KIOSK SEED] Seeded isolated EncryptedDatabase in', userDataDir);
    app.exit(0);
  });
} else {
  require(path.join(__dirname, '../electron/main.js'));

  app.whenReady().then(async () => {
    setTimeout(() => {
      console.error('[KIOSK VERIFY TIMEOUT]');
      app.exit(1);
    }, 35000).unref?.();

    try {
      let win = null;
      for (let i = 0; i < 60; i++) {
        const wins = BrowserWindow.getAllWindows();
        if (wins.length > 0 && !wins[0].webContents.isLoading()) {
          win = wins[0];
          const text = await win.webContents.executeJavaScript('document.body ? document.body.innerText : ""');
          if (text.includes('Staff gate terminal')) break;
        }
        await new Promise((r) => setTimeout(r, 250));
      }
      if (!win) throw new Error('Main window never opened');

      const waitForText = async (pattern, timeoutMs = 8000) => {
        const start = Date.now();
        while (Date.now() - start < timeoutMs) {
          const txt = await win.webContents.executeJavaScript('document.body.innerText');
          if (txt.includes(pattern)) return txt;
          await new Promise((r) => setTimeout(r, 150));
        }
        const finalTxt = await win.webContents.executeJavaScript('document.body.innerText');
        throw new Error(`Timed out waiting for text "${pattern}". Current body:\n${finalTxt.slice(0, 600)}`);
      };

      await waitForText('Staff gate terminal');
      const s1 = await win.webContents.executeJavaScript('window.bcamsDesktop.device.getStatus()');
      if (!s1.kioskActive) throw new Error('Expected kioskActive=true on startup');
      console.log('✓ Step 1: Kiosk started (kioskActive=true, isFullScreen=' + win.isFullScreen() + ', isKiosk=' + win.isKiosk() + ')');

      await win.webContents.executeJavaScript(`
        (() => {
          const exitBtn = Array.from(document.querySelectorAll('button')).find((b) => /Exit kiosk/i.test(b.textContent || ''));
          exitBtn.click();
        })()
      `);
      await waitForText('Exit kiosk mode');

      await win.webContents.executeJavaScript(`
        (() => {
          const inp = document.getElementById('kiosk-exit-pin');
          const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
          setter.call(inp, '111111');
          inp.dispatchEvent(new Event('input', { bubbles: true }));
          inp.dispatchEvent(new Event('change', { bubbles: true }));
          Array.from(document.querySelector('[role="dialog"]').querySelectorAll('button')).find((b) => b.type === 'submit').click();
        })()
      `);
      await waitForText('Invalid exit code');
      console.log('✓ Step 2: Wrong exit code rejected offline');

      await win.webContents.executeJavaScript(`
        (() => {
          const inp = document.getElementById('kiosk-exit-pin');
          const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
          setter.call(inp, '654321');
          inp.dispatchEvent(new Event('input', { bubbles: true }));
          inp.dispatchEvent(new Event('change', { bubbles: true }));
          Array.from(document.querySelector('[role="dialog"]').querySelectorAll('button')).find((b) => b.type === 'submit').click();
        })()
      `);
      await waitForText('Gate Access');
      await new Promise((r) => setTimeout(r, 300));
      const s3 = await win.webContents.executeJavaScript('window.bcamsDesktop.device.getStatus()');
      if (win.isFullScreen() || win.isKiosk() || s3.kioskActive) {
        throw new Error('Expected kiosk exited and fullscreen/kiosk off');
      }
      console.log('✓ Step 3: Correct exit code exited kiosk, cleared session, landed on Sign In');

      await win.webContents.executeJavaScript(`
        (() => {
          const gateBtn = Array.from(document.querySelectorAll('button')).find((b) => /Gate Access/i.test(b.textContent || ''));
          gateBtn.click();
        })()
      `);
      await waitForText('Staff gate terminal');
      await new Promise((r) => setTimeout(r, 300));
      const s4 = await win.webContents.executeJavaScript('window.bcamsDesktop.device.getStatus()');
      if (!s4.kioskActive) throw new Error('Expected kioskActive=true after Gate Access re-entry');
      console.log('✓ Step 4: Re-entered kiosk via Gate Access (kioskActive=true, isKiosk=' + win.isKiosk() + ')');

      app.exit(0);
    } catch (err) {
      console.error('[KIOSK VERIFY FAIL]', err);
      app.exit(1);
    }
  });
}

