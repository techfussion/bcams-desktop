/* global document, window */
/**
 * BCAMS Desktop — Electron Screenshot Capture Utility
 *
 * Captures 1280x800 Electron screenshots for baseline (27f5c72) and current HEAD restyled screens:
 * - Login Screen (#/login)
 * - Activate Screen (#/activate)
 * - Forgot / Reset Password Screen (#/forgot-password or #/activate?mode=reset)
 * - Access Codes Console (#/access-codes)
 * - Issue Code Dialog
 * - Accounts Console (#/admin/accounts)
 */

const electron = require('electron');

if (typeof electron === 'string') {
  const { spawnSync } = require('child_process');
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const res = spawnSync(electron, [__filename, ...process.argv.slice(2)], {
    stdio: 'inherit',
    env,
  });
  process.exit(res.status !== null ? res.status : 0);
}

const { app, BrowserWindow, ipcMain } = electron;
const http = require('http');
const fs = require('fs');
const path = require('path');

// Simple static file server
function createStaticServer(distDir) {
  return http.createServer((req, res) => {
    let reqPath = req.url.split('?')[0].split('#')[0];
    if (reqPath === '/' || reqPath === '') reqPath = '/index.html';

    const filePath = path.join(distDir, reqPath);
    if (!fs.existsSync(filePath)) {
      // Fallback to index.html for SPA
      const indexPath = path.join(distDir, 'index.html');
      const data = fs.readFileSync(indexPath);
      res.writeHead(200, { 'Content-Type': 'text/html' });
      return res.end(data);
    }

    const ext = path.extname(filePath).toLowerCase();
    const mimeTypes = {
      '.html': 'text/html',
      '.js': 'application/javascript',
      '.css': 'text/css',
      '.json': 'application/json',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.svg': 'image/svg+xml',
      '.woff2': 'font/woff2',
    };

    const contentType = mimeTypes[ext] || 'application/octet-stream';
    const data = fs.readFileSync(filePath);
    res.writeHead(200, { 'Content-Type': contentType });
    res.end(data);
  });
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Setup IPC handlers so app renderer doesn't hang on preload calls
function registerMockIpcHandlers(isAuthenticated = false) {
  ipcMain.removeHandler('app:getVersion');
  ipcMain.handle('app:getVersion', () => '1.0.0');

  ipcMain.removeHandler('device:getStatus');
  ipcMain.handle('device:getStatus', () => ({
    status: 'ACTIVE',
    deviceRole: 'WORKSTATION',
    isEnrolled: true,
    humanDeviceId: 'DEV-WORKSTATION-01',
    assignedLocation: 'Main Campus Admin',
    updateRequired: false,
  }));

  ipcMain.removeHandler('auth:hasSession');
  ipcMain.handle('auth:hasSession', () => isAuthenticated);

  ipcMain.removeHandler('auth:getAccessToken');
  ipcMain.handle('auth:getAccessToken', () => (isAuthenticated ? 'mock-valid-token' : null));

  ipcMain.removeHandler('auth:getDeepLinkPayload');
  ipcMain.handle('auth:getDeepLinkPayload', () => null);

  ipcMain.removeHandler('scanner:getStatus');
  ipcMain.handle('scanner:getStatus', () => ({
    connected: false,
    transport: 'none',
    model: 'Simulated',
  }));

  ipcMain.removeHandler('db:getOutboxStatus');
  ipcMain.handle('db:getOutboxStatus', () => ({
    pending: 0,
    sending: 0,
    sent: 0,
    failed: 0,
  }));
}

async function captureScreen(win, url, outputPath, setupFn) {
  console.log(`[Capture] Loading: ${url}`);
  await win.loadURL(url);
  await delay(1200);

  if (setupFn) {
    await win.webContents.executeJavaScript(`(${setupFn.toString()})()`);
    await delay(800);
  }

  const image = await win.webContents.capturePage();
  fs.writeFileSync(outputPath, image.toPNG());
  console.log(`[Capture] Saved: ${outputPath} (${image.getSize().width}x${image.getSize().height})`);
}

async function run() {
  await app.whenReady();

  const targetMode = process.argv[2] || 'all'; // 'baseline', 'restyle', or 'all'

  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    useContentSize: true,
    show: false,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, '../electron/preload.js'),
    },
  });

  // 1. CAPTURE BASELINE 27f5c72 (where existing)
  if (targetMode === 'baseline' || targetMode === 'all') {
    const baselineDist = '/tmp/bcams-baseline-27f5c72/dist';
    if (fs.existsSync(baselineDist)) {
      console.log('\n--- Capturing Baseline 27f5c72 Screenshots ---');
      const baselineServer = createStaticServer(baselineDist);
      const port = 54321;
      await new Promise((resolve) => baselineServer.listen(port, '127.0.0.1', resolve));

      const outDir = path.resolve(__dirname, '../docs/programme/domains/auth/screenshots/baseline-27f5c72');
      fs.mkdirSync(outDir, { recursive: true });

      // Baseline 1: Login
      registerMockIpcHandlers(false);
      await captureScreen(win, `http://127.0.0.1:${port}/#/login`, path.join(outDir, '01_login.png'));

      // Baseline 2: Activate (Invitation Tab)
      await captureScreen(win, `http://127.0.0.1:${port}/#/activate`, path.join(outDir, '02_activate_invitation.png'));

      // Baseline 3: Activate (Code Tab)
      await captureScreen(
        win,
        `http://127.0.0.1:${port}/#/activate`,
        path.join(outDir, '03_activate_code.png'),
        () => {
          const codeTab = Array.from(document.querySelectorAll('button[role="tab"]')).find((el) =>
            el.textContent.includes('Activation Code')
          );
          if (codeTab) codeTab.click();
        }
      );

      // Baseline 4: Forgot Password
      await captureScreen(
        win,
        `http://127.0.0.1:${port}/#/forgot-password`,
        path.join(outDir, '04_forgot_password.png')
      );

      // Baseline 5: Accounts Page
      registerMockIpcHandlers(true);
      await captureScreen(
        win,
        `http://127.0.0.1:${port}/#/admin/accounts`,
        path.join(outDir, '05_accounts.png'),
        () => {
          // Provide mock user in Zustand auth store
          if (window.useAuthStore) {
            window.useAuthStore.setState({
              user: {
                id: 'sa-001',
                email: 'admin@institution.edu',
                role: 'super_admin',
                fullName: 'Super Administrator',
                isSuperAdmin: true,
              },
              isAuthenticated: true,
              isLoading: false,
            });
          }
        }
      );

      baselineServer.close();
    } else {
      console.warn(`[Skip] Baseline dist not found at ${baselineDist}`);
    }
  }

  // 2. CAPTURE RESTYLED HEAD
  if (targetMode === 'restyle' || targetMode === 'all') {
    const headDist = path.resolve(__dirname, '../dist');
    if (fs.existsSync(headDist)) {
      console.log('\n--- Capturing Restyled HEAD Screenshots ---');
      const headServer = createStaticServer(headDist);
      const port = 54322;
      await new Promise((resolve) => headServer.listen(port, '127.0.0.1', resolve));

      const outDir = path.resolve(__dirname, '../docs/programme/domains/auth/screenshots/restyle-head');
      fs.mkdirSync(outDir, { recursive: true });

      // Restyled 1: Login
      registerMockIpcHandlers(false);
      await captureScreen(win, `http://127.0.0.1:${port}/#/login`, path.join(outDir, '01_login.png'));

      // Restyled 2: Activate
      await captureScreen(win, `http://127.0.0.1:${port}/#/activate`, path.join(outDir, '02_activate.png'));

      // Restyled 3: Reset Password
      await captureScreen(
        win,
        `http://127.0.0.1:${port}/#/activate?mode=reset`,
        path.join(outDir, '03_reset_password.png')
      );

      // Restyled 4: Access Codes (Single Tab)
      registerMockIpcHandlers(true);
      await captureScreen(
        win,
        `http://127.0.0.1:${port}/#/access-codes`,
        path.join(outDir, '04_access_codes_single.png'),
        () => {
          if (window.useAuthStore) {
            window.useAuthStore.setState({
              user: {
                id: 'sa-001',
                email: 'superadmin@institution.edu',
                role: 'super_admin',
                fullName: 'Super Administrator',
                isSuperAdmin: true,
              },
              isAuthenticated: true,
              isLoading: false,
            });
          }
        }
      );

      // Restyled 5: Access Codes (Bulk Tab)
      await captureScreen(
        win,
        `http://127.0.0.1:${port}/#/access-codes`,
        path.join(outDir, '05_access_codes_bulk.png'),
        () => {
          const bulkTab = Array.from(document.querySelectorAll('button[role="tab"]')).find((el) =>
            el.textContent.includes('Bulk')
          );
          if (bulkTab) bulkTab.click();
        }
      );

      // Restyled 6: Issue Code Dialog
      await captureScreen(
        win,
        `http://127.0.0.1:${port}/#/access-codes`,
        path.join(outDir, '06_issue_code_dialog.png'),
        () => {
          const singleTab = Array.from(document.querySelectorAll('button[role="tab"]')).find((el) =>
            el.textContent.includes('Single')
          );
          if (singleTab) singleTab.click();
          setTimeout(() => {
            const openBtn = Array.from(document.querySelectorAll('button')).find((el) =>
              el.textContent.includes('Issue Single Code') || el.textContent.includes('Open Single Issuance Dialog')
            );
            if (openBtn) openBtn.click();
          }, 200);
        }
      );

      // Restyled 7: Admin Accounts Page
      await captureScreen(
        win,
        `http://127.0.0.1:${port}/#/admin/accounts`,
        path.join(outDir, '07_accounts.png'),
        () => {
          if (window.useAuthStore) {
            window.useAuthStore.setState({
              user: {
                id: 'sa-001',
                email: 'superadmin@institution.edu',
                role: 'super_admin',
                fullName: 'Super Administrator',
                isSuperAdmin: true,
              },
              isAuthenticated: true,
              isLoading: false,
            });
          }
        }
      );

      headServer.close();
    } else {
      console.warn(`[Skip] Head dist not found at ${headDist}`);
    }
  }

  win.destroy();
  console.log('\nAll screenshots captured successfully.');
  app.exit(0);
}

run().catch((err) => {
  console.error('[Capture Error]', err);
  app.exit(1);
});
