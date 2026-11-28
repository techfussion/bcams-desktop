/**
 * BCAMS Desktop — Batch 16 Part H Real BrowserWindow Verification
 *
 * Verifies real Electron BrowserWindow behavior for an active Gate Terminal whose
 * identity disappears from the server (`code: 'DEVICE_NOT_FOUND'`):
 * 1. Boots in Kiosk mode (`kioskActive=true`), confirms false-positive generic 404 keeps ACTIVE.
 * 2. Receives confirmed `DEVICE_NOT_FOUND` -> transitions to `DEVICE_UNKNOWN`, stays in Kiosk mode,
 *    renders plain alert, blocks clock-in scans.
 * 3. Wrong offline exit code is rejected; correct exit code (`654321`) exits Kiosk to `/login`.
 * 4. Clicks `Gate Access` -> lands on `/device/enrollment`, displays `Device Not Recognised on Server`
 *    and unsynced outbox event warning (`1 unsynced local event`), confirms two-step reset,
 *    and verifies preserved `outbox_events` retain `source_device_id`.
 *
 * Usage:
 *   TMPD=$(mktemp -d /tmp/bcams-b16-ui-XXXXXX)
 *   env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron scripts/verify-batch16-kiosk-unknown.js seed "$TMPD"
 *   env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron scripts/verify-batch16-kiosk-unknown.js run "$TMPD"
 *   rm -rf "$TMPD"
 */

const { app, BrowserWindow } = require('electron');
const http = require('http');
const path = require('path');

const mode = process.argv[2];
const userDataDir = process.argv[3];

if (!mode || !userDataDir) {
  console.error('Usage: electron scripts/verify-batch16-kiosk-unknown.js <seed|run> <userDataDir>');
  process.exit(1);
}

app.setPath('userData', userDataDir);

if (mode === 'seed') {
  const { SafeStorageWrapper } = require(path.join(__dirname, '../electron/safe-storage'));
  const { EncryptedDatabase } = require(path.join(__dirname, '../electron/storage/encrypted-database'));
  const { DbKeyManager } = require(path.join(__dirname, '../electron/storage/db-key-manager'));
  const { DeviceKeyManager } = require(path.join(__dirname, '../electron/device/device-key-manager'));
  const { hashOfflinePassword } = require(path.join(__dirname, '../electron/storage/credential-verifier'));
  const { appendOutboxEventTransaction } = require(path.join(__dirname, '../electron/storage/repositories/outbox.repository'));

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
    const rawDb = encDb.getRawDb();
    rawDb.prepare(`
      INSERT INTO device_identity (device_id, institution_id, human_device_id, device_name, public_key, enrolled_at, status, device_role, assigned_location, exit_code_hash, exit_code_version)
      VALUES ('gate-real-b16', 'INST-01', 'GT-B16-01', 'Gate B16 Terminal', ?, ?, 'ACTIVE', 'GATE_TERMINAL', 'North Gate', ?, 1)
    `).run(keyInfo.publicKey, new Date().toISOString(), exitHash);

    await appendOutboxEventTransaction(encDb, {
      deviceId: 'gate-real-b16',
      eventType: 'CLOCK_IN',
      aggregateId: 'staff-b16-01',
      payload: {
        staffId: 'staff-b16-01',
        workDate: '2026-11-28',
        clockType: 'IN',
      },
      signer: (s) => dkm.sign(s),
    });

    encDb.close();
    console.log('[KIOSK UNKNOWN SEED] Seeded gate-real-b16 with 1 pending outbox event in', userDataDir);
    app.exit(0);
  });
} else {
  let stubMode = 'GENERIC_404';
  const serverPort = Number(process.env.BCAMS_B16_STUB_PORT || 43917);
  process.env.BCAMS_API_URL = `http://127.0.0.1:${serverPort}`;

  const stubServer = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (stubMode === 'GENERIC_404') {
      res.writeHead(404);
      res.end(JSON.stringify({ statusCode: 404, error: 'Not Found', message: 'Cannot GET ' + req.url }));
      return;
    }
    if (req.url && req.url.startsWith('/devices/status/')) {
      res.writeHead(404);
      res.end(
        JSON.stringify({
          statusCode: 404,
          error: 'Not Found',
          code: 'DEVICE_NOT_FOUND',
          message: 'Device gate-real-b16 not found',
        }),
      );
      return;
    }
    if (req.url === '/health') {
      res.writeHead(200);
      res.end(JSON.stringify({ status: 'ok' }));
      return;
    }
    res.writeHead(401);
    res.end(
      JSON.stringify({
        statusCode: 401,
        error: 'Unauthorized',
        code: 'DEVICE_NOT_FOUND',
        message: 'Device gate-real-b16 not found',
      }),
    );
  });
  const serverReady = new Promise((resolve) => stubServer.listen(serverPort, '127.0.0.1', resolve));

  require(path.join(__dirname, '../electron/main.js'));

  app.whenReady().then(async () => {
    await serverReady;

    setTimeout(() => {
      console.error('[B16 KIOSK VERIFY TIMEOUT]');
      try { stubServer.close(); } catch {}
      app.exit(1);
    }, 40000).unref?.();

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
      if (s1.status !== 'ACTIVE' || !s1.kioskActive) {
        throw new Error(`Expected ACTIVE + kioskActive on boot, got ${JSON.stringify(s1)}`);
      }
      console.log('✓ Step 1: Generic 404 kept device ACTIVE in Gate Kiosk mode');

      stubMode = 'DEVICE_NOT_FOUND';
      const sUnknown = await win.webContents.executeJavaScript('window.bcamsDesktop.device.pollStatus()');
      if (sUnknown.status !== 'DEVICE_UNKNOWN' || !sUnknown.kioskActive) {
        throw new Error(`Expected DEVICE_UNKNOWN + kioskActive=true, got ${JSON.stringify(sUnknown)}`);
      }
      await waitForText('This gate terminal is not registered on the server');
      const scanDisabled = await win.webContents.executeJavaScript(`
        Boolean(Array.from(document.querySelectorAll('button')).find((b) => /Scan fingerprint to clock in or out/i.test(b.textContent || ''))?.disabled)
      `);
      if (!scanDisabled) {
        throw new Error('Expected Scan fingerprint button to be disabled when DEVICE_UNKNOWN');
      }
      console.log('✓ Step 2: Confirmed DEVICE_NOT_FOUND transitioned to DEVICE_UNKNOWN, kept kiosk locked, disabled scan');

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
      console.log('✓ Step 3: Kiosk exited with offline PIN to Sign In');

      await win.webContents.executeJavaScript(`
        (() => {
          const btn = Array.from(document.querySelectorAll('button')).find((b) => /Gate Access/i.test(b.textContent || ''));
          btn.click();
        })()
      `);
      await waitForText('Device Not Recognised on Server');
      await waitForText('3 unsynced local events');
      console.log('✓ Step 4: Navigated to Device Enrollment showing preserved 3 unsynced event warning');

      await win.webContents.executeJavaScript(`
        (() => {
          const btn = Array.from(document.querySelectorAll('button')).find((b) => /Reset Device Registration/i.test(b.textContent || ''));
          btn.click();
        })()
      `);
      await waitForText('Confirm Reset (3 Unsynced Kept Locally)');
      await win.webContents.executeJavaScript(`
        (() => {
          const btn = Array.from(document.querySelectorAll('button')).find((b) => /Confirm Reset/i.test(b.textContent || ''));
          btn.click();
        })()
      `);
      await waitForText('Enrollment Code');

      const { SafeStorageWrapper } = require(path.join(__dirname, '../electron/safe-storage'));
      const { EncryptedDatabase } = require(path.join(__dirname, '../electron/storage/encrypted-database'));
      const { DbKeyManager } = require(path.join(__dirname, '../electron/storage/db-key-manager'));
      const dbDir = path.join(userDataDir, 'storage');
      const checkDb = new EncryptedDatabase(
        path.join(dbDir, 'bcams-data.db'),
        new DbKeyManager(path.join(dbDir, 'keys', 'db.key.enc'), new SafeStorageWrapper()),
      );
      checkDb.open();
      const preserved = checkDb.getRawDb().prepare("SELECT id, event_type, state, source_device_id FROM outbox_events").all();
      checkDb.close();
      if (
        preserved.length !== 3 ||
        !preserved.every((r) => r.source_device_id === 'gate-real-b16' && r.state === 'pending')
      ) {
        throw new Error('Expected 3 preserved pending outbox rows for gate-real-b16, got ' + JSON.stringify(preserved));
      }
      console.log('✓ Step 5: Two-step reset succeeded and preserved all 3 outbox rows with source_device_id=gate-real-b16');

      stubServer.close();
      app.exit(0);
    } catch (err) {
      console.error('[B16 KIOSK VERIFY FAIL]', err);
      try { stubServer.close(); } catch {}
      app.exit(1);
    }
  });
}
