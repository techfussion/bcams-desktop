/**
 * BCAMS Desktop — Electron Main Process
 * 
 * Hardened main process adhering to SR-031, SR-032, and SR-036:
 * - Electron 44.x (supported line, Chromium 152, embedded Node 24)
 * - Custom app protocol (app://app/index.html) replacing file://
 * - Strict Content Security Policy (no remote script/style hosts, no unsafe-eval)
 * - Navigation, webview, and window-open guards with domain allowlist
 * - Allowlisted, schema-validated IPC with sender frame validation and redacted logging
 * - DevTools disabled in packaged builds; dev flags stripped from production
 * - Least-privilege permission handler (geolocation only for trusted app origin)
 * - bcams:// deep-link protocol handler with strict parsing for activation and password reset
 * - Hardware/OS-level safeStorage encryption wrapper
 */

const { app, BrowserWindow, protocol, net, ipcMain, shell, session } = require('electron');
const path = require('path');
const os = require('os');
const { pathToFileURL } = require('url');

const {
  APP_CUSTOM_SCHEME,
  WEB_PREFERENCES,
  CSP_POLICY,
  isNavigationAllowed,
  shouldAllowWindowOpen,
} = require('./security-config');
const { registerSecureIpcHandler, setDeviceManager } = require('./ipc-allowlist');
const { SafeStorageWrapper } = require('./safe-storage');
const { parseDeepLink } = require('./deep-link');
const { createRedactingLogger } = require('./logger');
const {
  DbKeyManager,
  EncryptedDatabase,
  SqliteStorageAdapter,
  repositories: {
    outbox: outboxRepo,
    reference: referenceRepo,
    credentials: credentialsRepo,
    diagnostics: diagnosticsRepo,
  },
} = require('./storage');
const { TokenManager } = require('./auth/token-manager');
const { DeviceKeyManager } = require('./device/device-key-manager');
const { DeviceManager } = require('./device/device-manager');

const logger = createRedactingLogger(console);
const safeStorageWrapper = new SafeStorageWrapper();

let encDb = null;
let storageAdapter = null;
let tokenManager = null;
let deviceKeyManager = null;
let deviceManager = null;
let heartbeatInterval = null;
const API_BASE_URL = process.env.VITE_API_URL || 'http://localhost:8000';

function applyDeviceModeToWindow(win, mode) {
  if (!win || win.isDestroyed()) return;
  if (mode === 'GATE_TERMINAL') {
    win.setKiosk(true);
    win.setFullScreen(true);
    win.setAutoHideMenuBar(true);
    win.setMenu(null);
    logger.info('Applied GATE_TERMINAL fullscreen kiosk lockdown to window');
  } else {
    win.setKiosk(false);
    win.setFullScreen(false);
  }
}

function initEncryptedDatabase() {
  try {
    const userDataPath = app.getPath('userData');
    const dbDir = path.join(userDataPath, 'storage');
    const dbPath = path.join(dbDir, 'bcams-data.db');
    const keyPath = path.join(dbDir, 'keys', 'db.key.enc');
    const tokenPath = path.join(dbDir, 'keys', 'refresh.token.enc');
    const deviceKeyPath = path.join(dbDir, 'keys', 'device-key.enc');

    const dbKeyManager = new DbKeyManager(keyPath, safeStorageWrapper);
    encDb = new EncryptedDatabase(dbPath, dbKeyManager);
    encDb.open();
    storageAdapter = new SqliteStorageAdapter(encDb);

    tokenManager = new TokenManager(tokenPath, safeStorageWrapper, {
      getMainWindow: () => mainWindow,
    });

    deviceKeyManager = new DeviceKeyManager(deviceKeyPath, safeStorageWrapper);
    deviceManager = new DeviceManager({
      keyManager: deviceKeyManager,
      getRawDb: () => encDb ? encDb.getRawDb() : null,
      getMainWindow: () => mainWindow,
      appVersion: app.getVersion(),
      logger,
      storageDir: dbDir,
      onWipeComplete: () => {
        if (encDb) {
          try { encDb.close(); } catch {}
          encDb = null;
        }
        if (fs.existsSync(dbPath)) {
          try { fs.unlinkSync(dbPath); } catch {}
        }
        if (fs.existsSync(`${dbPath}-wal`)) {
          try { fs.unlinkSync(`${dbPath}-wal`); } catch {}
        }
        if (fs.existsSync(`${dbPath}-shm`)) {
          try { fs.unlinkSync(`${dbPath}-shm`); } catch {}
        }
        if (fs.existsSync(keyPath)) {
          try { fs.unlinkSync(keyPath); } catch {}
        }
        if (fs.existsSync(tokenPath)) {
          try { fs.unlinkSync(tokenPath); } catch {}
        }
        initEncryptedDatabase();
      },
    });

    setDeviceManager(deviceManager);

    logger.info('Encrypted SQLite database, DeviceManager, and TokenManager successfully initialized in WAL mode');
  } catch (err) {
    logger.error(`Failed to initialize encrypted database: ${err.message}`);
  }
}

// 1. Remove development switches in production
if (app.isPackaged || process.env.NODE_ENV === 'production') {
  app.commandLine.removeSwitch('remote-debugging-port');
  app.commandLine.removeSwitch('inspect');
  app.commandLine.removeSwitch('inspect-brk');
}

// 2. Register custom privileged protocol BEFORE app is ready
protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_CUSTOM_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      allowServiceWorkers: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
]);

// 3. Single Instance Lock & Deep-Link Protocol Client
let mainWindow = null;
let pendingDeepLinkPayload = null;

function handleIncomingDeepLink(rawUrl) {
  logger.info(`Received deep link event: ${rawUrl}`);
  const parsed = parseDeepLink(rawUrl);
  if (parsed) {
    pendingDeepLinkPayload = parsed;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('auth:deepLinkReceived', parsed);
    }
  } else {
    logger.warn(`Rejected invalid or malformed deep link: ${rawUrl}`);
  }
}

// Register default protocol client for bcams://
if (process.defaultApp) {
  if (process.argv.length >= 2) {
    app.setAsDefaultProtocolClient('bcams', process.execPath, [path.resolve(process.argv[1])]);
  }
} else {
  app.setAsDefaultProtocolClient('bcams');
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  logger.warn('Another instance is already running. Terminating second instance.');
  app.quit();
} else {
  app.on('second-instance', (_, commandLine) => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
    const deepLinkUrl = commandLine.find((arg) => arg.startsWith('bcams://'));
    if (deepLinkUrl) {
      handleIncomingDeepLink(deepLinkUrl);
    }
  });
}

// macOS open-url event
app.on('open-url', (event, url) => {
  event.preventDefault();
  handleIncomingDeepLink(url);
});

// 4. BrowserWindow Factory with Process Isolation
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    title: 'BCAMS Desktop',
    icon: path.join(__dirname, '../public/icon.png'),
    webPreferences: WEB_PREFERENCES,
    show: false,
    titleBarStyle: 'default',
    backgroundColor: '#FFFFFF',
  });

  // Graceful window display
  mainWindow.once('ready-to-show', () => {
    // Apply Kiosk mode if confirmed GATE_TERMINAL
    if (deviceManager && deviceManager.getMode() === 'GATE_TERMINAL') {
      applyDeviceModeToWindow(mainWindow, 'GATE_TERMINAL');
    }
    mainWindow.show();
  });

  // Intercept keyboard exit shortcuts in GATE_TERMINAL kiosk mode
  mainWindow.webContents.on('before-input-event', (event, input) => {
    const isGate = deviceManager && deviceManager.getMode() === 'GATE_TERMINAL';
    if (isGate) {
      if (
        input.key === 'F11' ||
        input.key === 'Escape' ||
        (input.alt && input.key === 'F4') ||
        (input.control && (input.key === 'w' || input.key === 'W' || input.key === 'q' || input.key === 'Q')) ||
        (input.meta && (input.key === 'w' || input.key === 'q'))
      ) {
        event.preventDefault();
      }
    }
  });

  // Disable DevTools in packaged production builds
  if (app.isPackaged) {
    mainWindow.webContents.on('devtools-opened', () => {
      mainWindow.webContents.closeDevTools();
    });
  }

  // Navigation Guard: block unexpected navigation
  mainWindow.webContents.on('will-navigate', (event, navigationUrl) => {
    if (!isNavigationAllowed(navigationUrl)) {
      logger.warn(`Navigation blocked to unallowlisted URL: ${navigationUrl}`);
      event.preventDefault();
    }
  });

  // Webview Guard: block attachment of any <webview> tags
  mainWindow.webContents.on('will-attach-webview', (event) => {
    logger.warn('Webview creation blocked by security policy');
    event.preventDefault();
  });

  // Window Open Handler: allow only allowlisted external HTTPS links opened externally
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (shouldAllowWindowOpen(url)) {
      logger.info(`Opening allowlisted external HTTPS URL in system browser: ${url}`);
      shell.openExternal(url);
    } else {
      logger.warn(`Blocked unauthorized window open attempt for: ${url}`);
    }
    return { action: 'deny' };
  });

  // Load the app via custom app:// protocol (or dev server in local development)
  if (process.env.VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    mainWindow.loadURL('app://app/index.html');
  }
}

// 5. Hardware State & Simulation Pool
let scannerState = {
  connected: true,
  transport: 'usb',
  model: 'SecuGen Hamster Pro 20 (FDU08)',
  serialNumber: 'SG-2026-NG-4081',
  firmware: 'v3.2.1-prod',
  qualityThreshold: 70,
  isCapturing: false,
};

const biometricRoster = [
  { id: 'stu-001', name: 'Oluwaseun Adeyemi', regNo: 'CSC/2021/001', quality: 92, minutiae: 48 },
  { id: 'stu-002', name: 'Ngozi Chukwuma', regNo: 'CSC/2021/002', quality: 89, minutiae: 44 },
  { id: 'stu-005', name: 'Chinedu Obi', regNo: 'CSC/2021/005', quality: 95, minutiae: 52 },
  { id: 'stu-006', name: 'Folake Ogunleye', regNo: 'CSC/2021/006', quality: 86, minutiae: 39 },
  { id: 'stu-007', name: 'Emmanuel Okechukwu', regNo: 'CSC/2021/007', quality: 91, minutiae: 46 },
  { id: 'stu-008', name: 'Blessing Adekunle', regNo: 'CSC/2021/008', quality: 88, minutiae: 41 },
];
let captureSequence = 0;

// 6. Register Allowlisted IPC Channels with Schema & Origin Enforcement
registerSecureIpcHandler(ipcMain, 'app:getVersion', () => app.getVersion(), logger);
registerSecureIpcHandler(ipcMain, 'app:getPlatform', () => process.platform, logger);
registerSecureIpcHandler(ipcMain, 'app:getSystemTime', () => ({
  wallClock: new Date().toISOString(),
  monotonicNs: process.hrtime.bigint().toString(),
  uptimeSeconds: Math.floor(process.uptime()),
}), logger);

registerSecureIpcHandler(ipcMain, 'window:minimize', () => {
  mainWindow?.minimize();
}, logger);

registerSecureIpcHandler(ipcMain, 'window:maximize', () => {
  if (mainWindow?.isMaximized()) {
    mainWindow.unmaximize();
  } else {
    mainWindow?.maximize();
  }
}, logger);

registerSecureIpcHandler(ipcMain, 'window:close', () => {
  mainWindow?.close();
}, logger);

registerSecureIpcHandler(ipcMain, 'scanner:getStatus', () => ({ ...scannerState }), logger);

registerSecureIpcHandler(ipcMain, 'scanner:connect', (_, data) => {
  scannerState.connected = true;
  scannerState.transport = data.transport || 'usb';
  return { success: true, status: { ...scannerState } };
}, logger);

registerSecureIpcHandler(ipcMain, 'scanner:disconnect', () => {
  scannerState.connected = false;
  scannerState.isCapturing = false;
  return { success: true, status: { ...scannerState } };
}, logger);

registerSecureIpcHandler(ipcMain, 'scanner:setTransport', (_, data) => {
  if (['usb', 'bluetooth', 'none'].includes(data.transport)) {
    scannerState.transport = data.transport;
  }
  return { ...scannerState };
}, logger);

registerSecureIpcHandler(ipcMain, 'scanner:cancelCapture', () => {
  scannerState.isCapturing = false;
  return { success: true };
}, logger);

registerSecureIpcHandler(ipcMain, 'scanner:startCapture', async () => {
  if (!scannerState.connected) {
    return {
      type: 'error',
      message: 'Fingerprint scanner is not connected. Connect via USB or Bluetooth.',
      timestamp: new Date().toISOString(),
    };
  }

  scannerState.isCapturing = true;

  try {
    await new Promise((resolve) => setTimeout(resolve, 850));

    if (!scannerState.isCapturing) {
      return { type: 'error', message: 'Capture was cancelled by user or system.', timestamp: new Date().toISOString() };
    }

    const candidate = biometricRoster[captureSequence % biometricRoster.length];
    captureSequence++;
    scannerState.isCapturing = false;

    const isNoMatch = captureSequence % 7 === 0;
    if (isNoMatch) {
      return {
        type: 'no_match',
        timestamp: new Date().toISOString(),
        qualityScore: 68,
        minutiaeCount: 22,
        sensorModel: scannerState.model,
      };
    }

    return {
      type: 'success',
      personId: candidate.id,
      personName: candidate.name,
      registrationNumber: candidate.regNo,
      qualityScore: candidate.quality,
      minutiaeCount: candidate.minutiae,
      sensorModel: scannerState.model,
      timestamp: new Date().toISOString(),
    };
  } catch (err) {
    scannerState.isCapturing = false;
    return {
      type: 'error',
      message: err instanceof Error ? err.message : 'Biometric capture failed',
      timestamp: new Date().toISOString(),
    };
  }
}, logger);

registerSecureIpcHandler(ipcMain, 'device:getInfo', () => ({
  platform: process.platform,
  arch: process.arch,
  hostname: os.hostname(),
  cpus: os.cpus().length,
  cpuModel: os.cpus()[0]?.model || 'Unknown CPU',
  totalMemBytes: os.totalmem(),
  freeMemBytes: os.freemem(),
  osRelease: os.release(),
  uptimeSeconds: Math.floor(os.uptime()),
}), logger);

registerSecureIpcHandler(ipcMain, 'storage:isAvailable', () => {
  return safeStorageWrapper.isAvailable();
}, logger);

registerSecureIpcHandler(ipcMain, 'storage:encryptString', (_, data) => {
  return safeStorageWrapper.encrypt(data.plaintext);
}, logger);

registerSecureIpcHandler(ipcMain, 'storage:decryptString', (_, data) => {
  return safeStorageWrapper.decrypt(data.ciphertextHex);
}, logger);

registerSecureIpcHandler(ipcMain, 'auth:getDeepLinkPayload', () => {
  const payload = pendingDeepLinkPayload;
  pendingDeepLinkPayload = null;
  return payload;
}, logger);

registerSecureIpcHandler(ipcMain, 'auth:storeTokens', (_, data) => {
  if (!tokenManager) throw new Error('Token manager not initialized');
  tokenManager.storeTokens(data.accessToken, data.refreshToken);
  return { success: true };
}, logger);

registerSecureIpcHandler(ipcMain, 'auth:getAccessToken', () => {
  if (!tokenManager) return null;
  return tokenManager.getAccessToken();
}, logger);

registerSecureIpcHandler(ipcMain, 'auth:refreshToken', async () => {
  if (!tokenManager) throw new Error('Token manager not initialized');
  return tokenManager.rotateTokens(API_BASE_URL);
}, logger);

registerSecureIpcHandler(ipcMain, 'auth:clearTokens', () => {
  if (tokenManager) tokenManager.clearTokens();
  return { success: true };
}, logger);

registerSecureIpcHandler(ipcMain, 'auth:hasSession', () => {
  if (!tokenManager) return false;
  return tokenManager.hasSession();
}, logger);

// 6b. Encrypted Database & Local Persistence Handlers (C2.3)
registerSecureIpcHandler(ipcMain, 'db:getOutboxStatus', () => {
  if (!encDb) throw new Error('Database not initialized');
  return outboxRepo.getOutboxDiagnostics(encDb.getRawDb());
}, logger);

registerSecureIpcHandler(ipcMain, 'db:getReferenceData', (_, data) => {
  if (!encDb) throw new Error('Database not initialized');
  if (data.itemId) {
    return referenceRepo.getReferenceItem(encDb.getRawDb(), data.collection, data.itemId);
  }
  return referenceRepo.getReferenceItems(encDb.getRawDb(), data.collection);
}, logger);

registerSecureIpcHandler(ipcMain, 'db:verifyOfflineCredentials', async (_, data) => {
  if (!encDb) throw new Error('Database not initialized');
  const result = await credentialsRepo.authenticateOffline(encDb.getRawDb(), data.username, data.password);
  return {
    success: result.success,
    isLocked: result.isLocked,
    remainingMs: result.remainingMs,
  };
}, logger);

registerSecureIpcHandler(ipcMain, 'db:getDiagnostics', (_, data) => {
  if (!encDb) throw new Error('Database not initialized');
  return diagnosticsRepo.getRecentDiagnostics(encDb.getRawDb(), data.limit);
}, logger);

registerSecureIpcHandler(ipcMain, 'db:exportUnsyncedEvents', (_, data) => {
  if (!encDb) throw new Error('Database not initialized');
  const userDataPath = app.getPath('userData');
  const defaultExportPath = path.join(userDataPath, 'exports', `unsynced-events-${Date.now()}.bcams-enc`);
  const exportPath = data.exportPath || defaultExportPath;
  return encDb.exportUnsyncedEventsEncrypted(exportPath, data.passkey);
}, logger);

// 6c. Device Enrollment & Mode Management Handlers (C2.5 / L3 / L4)
registerSecureIpcHandler(ipcMain, 'device:getStatus', () => {
  if (!deviceManager) throw new Error('Device manager not initialized');
  return deviceManager.getState();
}, logger);

registerSecureIpcHandler(ipcMain, 'device:enroll', async (_, data) => {
  if (!deviceManager) throw new Error('Device manager not initialized');
  const result = await deviceManager.enrollDevice({
    apiBaseUrl: API_BASE_URL,
    enrollmentCode: data.enrollmentCode,
    scannerSerial: data.scannerSerial || scannerState.serialNumber,
    scannerModel: scannerState.model,
  });
  return result;
}, logger);

registerSecureIpcHandler(ipcMain, 'device:pollStatus', async () => {
  if (!deviceManager) throw new Error('Device manager not initialized');
  const result = await deviceManager.pollStatus(API_BASE_URL);
  if (result.status === 'ACTIVE' && mainWindow) {
    applyDeviceModeToWindow(mainWindow, result.deviceRole);
  }
  return result;
}, logger);

registerSecureIpcHandler(ipcMain, 'device:signRequest', (_, data) => {
  if (!deviceKeyManager) throw new Error('Device key manager not initialized');
  const signature = deviceKeyManager.signRequest(
    data.method,
    data.path,
    data.body,
    data.timestamp,
    data.nonce
  );
  const state = deviceManager.getState();
  return {
    signature,
    deviceId: state.deviceId || state.humanDeviceId,
    timestamp: data.timestamp,
    nonce: data.nonce,
  };
}, logger);

registerSecureIpcHandler(ipcMain, 'device:wipe', async () => {
  if (!deviceManager) throw new Error('Device manager not initialized');
  const result = await deviceManager.wipeDevice(API_BASE_URL);
  if (mainWindow) {
    applyDeviceModeToWindow(mainWindow, null);
  }
  return result;
}, logger);

registerSecureIpcHandler(ipcMain, 'kiosk:exit', async (_, data) => {
  if (!deviceManager) throw new Error('Device manager not initialized');
  const valid = await deviceManager.verifyAdminPin(data.adminPin);
  if (!valid) {
    throw new Error('Invalid Admin PIN');
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setKiosk(false);
    mainWindow.setFullScreen(false);
  }
  logger.info('Kiosk mode exited via authorized Admin PIN');
  return { success: true };
}, logger);

registerSecureIpcHandler(ipcMain, 'gate:clock', async (_, data) => {
  if (!deviceManager) throw new Error('Device manager not initialized');
  logger.info(`Gate clock scan recorded: ${JSON.stringify(data.payload)}`);
  return { success: true, timestamp: new Date().toISOString() };
}, logger);

registerSecureIpcHandler(ipcMain, 'gate:getTerminalState', () => {
  if (!deviceManager) throw new Error('Device manager not initialized');
  const state = deviceManager.getState();
  return {
    mode: state.deviceRole,
    status: state.status,
    location: state.assignedLocation,
    scannerConnected: scannerState.connected,
  };
}, logger);

// 7. App Initialization & Security Setup
app.whenReady().then(() => {
  // Protocol handler for app:// scheme (serving renderer assets securely)
  protocol.handle(APP_CUSTOM_SCHEME, (request) => {
    try {
      const url = new URL(request.url);
      let decodedPath = decodeURIComponent(url.pathname);
      if (decodedPath === '/' || !decodedPath) {
        decodedPath = '/index.html';
      }
      const distDir = path.resolve(__dirname, '../dist');
      const safePath = path.normalize(decodedPath).replace(/^(\.\.[/\\])+/, '');
      const filePath = path.join(distDir, safePath);

      if (!filePath.startsWith(distDir)) {
        logger.warn(`Path traversal attempt blocked in app protocol: ${decodedPath}`);
        return new Response('Forbidden', { status: 403 });
      }

      return net.fetch(pathToFileURL(filePath).toString());
    } catch (err) {
      logger.error(`Protocol error serving app resource: ${err}`);
      return new Response('Internal Error', { status: 500 });
    }
  });

  // Strict CSP & HTTP Security Headers for all renderer sessions
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [CSP_POLICY],
        'X-Content-Type-Options': ['nosniff'],
        'X-Frame-Options': ['DENY'],
      },
    });
  });

  // Least-Privilege Permission Handler: only allow geolocation for trusted internal app origin
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    const url = webContents.getURL();
    if (permission === 'geolocation' && isNavigationAllowed(url)) {
      return callback(true);
    }
    logger.warn(`Permission request denied: '${permission}' by origin: ${url}`);
    return callback(false);
  });

  session.defaultSession.setPermissionCheckHandler((webContents, permission) => {
    const url = webContents ? webContents.getURL() : '';
    return permission === 'geolocation' && isNavigationAllowed(url);
  });

  // Initialize Encrypted SQLite Database in Main Process (C2.3)
  initEncryptedDatabase();

  createWindow();

  // Start continuous heartbeat scheduler (Requirement 7 / SR-003)
  if (heartbeatInterval) clearInterval(heartbeatInterval);
  heartbeatInterval = setInterval(async () => {
    if (deviceManager) {
      try {
        await deviceManager.sendHeartbeat(API_BASE_URL, {
          scannerSerial: scannerState.serialNumber,
        });
      } catch (err) {
        logger.warn(`Heartbeat sync error: ${err.message}`);
      }
    }
  }, 60000);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('will-quit', () => {
  if (heartbeatInterval) {
    clearInterval(heartbeatInterval);
    heartbeatInterval = null;
  }
  if (encDb) {
    try {
      encDb.close();
      logger.info('Encrypted SQLite database closed cleanly');
    } catch {}
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
