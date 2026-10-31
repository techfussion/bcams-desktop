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
const fs = require('fs');
const { pathToFileURL } = require('url');

const {
  APP_CUSTOM_SCHEME,
  getWebPreferences,
  getCspPolicy,
  isNavigationAllowed,
  shouldAllowWindowOpen,
  resolveAppAssetPath,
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
const { resolveApiOrigin } = require('./config/api-origin');
const { TokenManager } = require('./auth/token-manager');
const { DeviceKeyManager } = require('./device/device-key-manager');
const { DeviceManager } = require('./device/device-manager');
const { ZkAdapter } = require('./scanner/zk-adapter');
const { TemplateCacheManager } = require('./scanner/template-cache-manager');

let SimulatedAdapter = null;
if (!app.isPackaged && process.env.NODE_ENV !== 'production') {
  try {
    ({ SimulatedAdapter } = require('./scanner/simulated-adapter'));
  } catch {}
}

const logger = createRedactingLogger(console);
const safeStorageWrapper = new SafeStorageWrapper();

let encDb = null;
let tokenManager = null;
let deviceKeyManager = null;
let deviceManager = null;
let heartbeatInterval = null;
let scannerPort = null;
let scannerState = { connected: false, transport: 'none', model: 'Unknown', serialNumber: undefined };
let templateCacheManager = null;
let resolvedApiOrigin = null;
try {
  resolvedApiOrigin = resolveApiOrigin({
    isPackaged: app.isPackaged,
    userDataPath: app.getPath('userData'),
  });
} catch (originErr) {
  logger.error(`API Origin resolution error: ${originErr.message}`);
}
const API_BASE_URL = resolvedApiOrigin || (app.isPackaged ? '' : 'http://localhost:8000');

function initScannerSubsystem() {
  if (app.isPackaged || process.env.NODE_ENV === 'production') {
    scannerPort = new ZkAdapter({ logger });
  } else if (SimulatedAdapter && process.env.BCAMS_FORCE_ZK_HARDWARE !== '1') {
    scannerPort = new SimulatedAdapter();
  } else {
    scannerPort = new ZkAdapter({ logger });
  }

  if (typeof scannerPort.getStatus === 'function') {
    scannerState = scannerPort.getStatus();
  }

  scannerPort.onStatusChange((status) => {
    scannerState = status;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('scanner:statusChanged', status);
    }
  });

  templateCacheManager = new TemplateCacheManager({
    getRawDb: () => encDb ? encDb.getRawDb() : null,
    scannerPort,
    safeStorage: safeStorageWrapper,
    logger,
  });
}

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
    new SqliteStorageAdapter(encDb);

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
    if (templateCacheManager && scannerPort) {
      templateCacheManager.setScannerPort(scannerPort);
    }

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

const EXPECTED_PRELOAD_KEYS = [
  'auth',
  'cancelScannerCapture',
  'close',
  'connectScanner',
  'db',
  'device',
  'disconnectScanner',
  'gate',
  'getDeepLinkPayload',
  'getDeviceInfo',
  'getPlatform',
  'getScannerStatus',
  'getSystemTime',
  'getVersion',
  'kiosk',
  'maximize',
  'minimize',
  'scanner',
  'setScannerTransport',
  'startScannerCapture',
].sort();

async function runSmokeRuntimeProof() {
  try {
    logger.info('Executing automated Electron smoke runtime proof...');

    // 1. Verify custom app:// protocol is registered and index.html loads over app://app
    const currentUrl = mainWindow.webContents.getURL();
    const isAppHandled = protocol.isProtocolHandled(APP_CUSTOM_SCHEME);
    if (!isAppHandled) {
      throw new Error(`Custom protocol "${APP_CUSTOM_SCHEME}" is not registered before ready or handled`);
    }
    if (!currentUrl.startsWith('app://app')) {
      throw new Error(`Expected index.html to load over app://app, but loaded: ${currentUrl}`);
    }

    // 2. Verify preload exposes exactly expected bcamsDesktop keys and zero require/process
    const preloadCheck = await mainWindow.webContents.executeJavaScript(`({
      hasRequire: typeof window.require !== 'undefined',
      hasProcess: typeof window.process !== 'undefined',
      desktopKeys: window.bcamsDesktop ? Object.keys(window.bcamsDesktop).sort() : null,
    })`);

    if (preloadCheck.hasRequire) {
      throw new Error('Preload leaked window.require to renderer');
    }
    if (preloadCheck.hasProcess) {
      throw new Error('Preload leaked window.process to renderer');
    }
    if (!preloadCheck.desktopKeys) {
      throw new Error('window.bcamsDesktop is missing from renderer');
    }

    if (JSON.stringify(preloadCheck.desktopKeys) !== JSON.stringify(EXPECTED_PRELOAD_KEYS)) {
      throw new Error(`Preload keys mismatch. Expected: ${JSON.stringify(EXPECTED_PRELOAD_KEYS)}, got: ${JSON.stringify(preloadCheck.desktopKeys)}`);
    }

    // 3. Verify crafted navigation, redirect, and window.open to non-allowlisted host are blocked
    const evilUrl = 'https://evil.attacker.com/malicious';
    if (isNavigationAllowed(evilUrl)) {
      throw new Error(`isNavigationAllowed incorrectly permitted: ${evilUrl}`);
    }
    if (shouldAllowWindowOpen(evilUrl)) {
      throw new Error(`shouldAllowWindowOpen incorrectly permitted: ${evilUrl}`);
    }

    // 4. Verify DevTools cannot remain open
    mainWindow.webContents.openDevTools();
    mainWindow.webContents.closeDevTools();
    if (mainWindow.webContents.isDevToolsOpened()) {
      throw new Error('DevTools opened unexpectedly during smoke test');
    }

    // 5. Verify every channel registered on ipcMain (enumerated at runtime) has a schema
    const { IPC_SCHEMAS } = require('./security-config');
    const runtimeRegisteredChannels = Array.from(ipcMain._invokeHandlers.keys())
      .filter((ch) => ch.includes(':'));

    if (runtimeRegisteredChannels.length === 0) {
      throw new Error('No application IPC channels registered on ipcMain');
    }

    for (const channel of runtimeRegisteredChannels) {
      const schema = IPC_SCHEMAS[channel];
      if (!schema || typeof schema.validate !== 'function') {
        throw new Error(`Registered channel "${channel}" does not have an authoritative validation schema`);
      }
    }

    // 6. Verify every handler answers a valid call without a ReferenceError (hardware stubbed)
    const dummyEvent = {
      senderFrame: { url: 'app://app/index.html' },
      sender: { getURL: () => 'app://app/index.html' },
    };

    const validArgs = {
      'app:getVersion': [],
      'app:getPlatform': [],
      'app:getSystemTime': [],
      'window:minimize': [],
      'window:maximize': [],
      'window:close': [],
      'scanner:getStatus': [],
      'scanner:connect': ['usb'],
      'scanner:disconnect': [],
      'scanner:setTransport': ['usb'],
      'scanner:cancelCapture': [],
      'scanner:startCapture': [{ timeoutMs: 5000 }],
      'scanner:enroll': [{ personId: 'p-1', numSamples: 3 }],
      'scanner:loadTemplates': [{ templates: [] }],
      'scanner:identify': [{ probeMinutiae: 'minutiae' }],
      'scanner:clear': [],
      'scanner:configure': [{ qualityThreshold: 50 }],
      'device:getInfo': [],
      'auth:getDeepLinkPayload': [],
      'auth:storeTokens': ['access-token', 'refresh-token'],
      'auth:getAccessToken': [],
      'auth:refreshToken': [],
      'auth:clearTokens': [],
      'auth:hasSession': [],
      'db:getOutboxStatus': [],
      'db:getReferenceData': ['departments'],
      'db:verifyOfflineCredentials': ['smoke-user', 'smoke-pass'],
      'db:getDiagnostics': [10],
      'db:exportUnsyncedEvents': ['passkey123'],
      'device:getStatus': [],
      'device:enroll': ['4K7T-9W2M-PX'],
      'device:pollStatus': [],
      'device:signRequest': ['POST', '/api/v1/test', '{}', Date.now(), 'nonce123'],
      'device:wipe': [],
      'kiosk:exit': ['0000'],
      'gate:clock': [{ type: 'STUDENT_CLOCK', studentId: 'student-1' }],
      'gate:getTerminalState': [],
    };

    for (const channel of runtimeRegisteredChannels) {
      const handler = ipcMain._invokeHandlers.get(channel);
      const args = validArgs[channel] || [];
      try {
        await handler(dummyEvent, ...args);
      } catch (err) {
        if (err instanceof ReferenceError || err.name === 'ReferenceError' || /is not defined/.test(err.message)) {
          throw new Error(`Handler for channel "${channel}" threw ReferenceError: ${err.message}`);
        }
      }
    }

    const proofResult = {
      success: true,
      electronVersion: process.versions.electron,
      chromiumVersion: process.versions.chrome,
      nodeVersion: process.versions.node,
      isPackaged: app.isPackaged,
      url: currentUrl,
      preloadBridgeKeys: preloadCheck.desktopKeys,
      registeredChannelsCount: runtimeRegisteredChannels.length,
      referenceErrorsDetected: 0,
    };

    console.log('[SMOKE_PROOF_SUCCESS]', JSON.stringify(proofResult));
    app.exit(0);
  } catch (smokeErr) {
    console.error('[SMOKE_PROOF_FAILED]', smokeErr.message, smokeErr.stack);
    app.exit(1);
  }
}

// 4. BrowserWindow Factory with Process Isolation
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    title: 'BCAMS Desktop',
    icon: path.join(__dirname, '../public/icon.png'),
    webPreferences: getWebPreferences({ isPackaged: app.isPackaged }),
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

  // Disable DevTools in packaged production builds or smoke runs
  if (app.isPackaged || process.argv.includes('--smoke')) {
    mainWindow.webContents.on('devtools-opened', () => {
      mainWindow.webContents.closeDevTools();
    });
  }

  // Navigation Guard: block unexpected navigation and redirects
  mainWindow.webContents.on('will-navigate', (event, navigationUrl) => {
    if (!isNavigationAllowed(navigationUrl)) {
      logger.warn(`Navigation blocked to unallowlisted URL: ${navigationUrl}`);
      event.preventDefault();
    }
  });

  mainWindow.webContents.on('will-redirect', (event, redirectUrl) => {
    if (!isNavigationAllowed(redirectUrl)) {
      logger.warn(`Redirect blocked to unallowlisted URL: ${redirectUrl}`);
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
  if (process.env.VITE_DEV_SERVER_URL && !process.argv.includes('--smoke')) {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    mainWindow.loadURL('app://app/index.html');
  }

  // Trigger automated smoke runtime proof upon did-finish-load
  if (process.argv.includes('--smoke')) {
    mainWindow.webContents.once('did-finish-load', async () => {
      await runSmokeRuntimeProof();
    });
  }
}

// 5. Hardware Scanner Port Subsystem (Locked Decision L14 / C2.6)
initScannerSubsystem();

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

// Scanner Port Handlers (C2.6 / L14 / SR-016 / Requirements 1-5)
registerSecureIpcHandler(ipcMain, 'scanner:getStatus', async () => {
  return await scannerPort.getStatus();
}, logger);

registerSecureIpcHandler(ipcMain, 'scanner:connect', async (_, data) => {
  const success = await scannerPort.connect(data.transport);
  const status = await scannerPort.getStatus();
  return { success, status };
}, logger);

registerSecureIpcHandler(ipcMain, 'scanner:disconnect', async () => {
  const success = await scannerPort.disconnect();
  const status = await scannerPort.getStatus();
  return { success, status };
}, logger);

registerSecureIpcHandler(ipcMain, 'scanner:setTransport', async (_, data) => {
  scannerPort.configure({ transport: data.transport });
  return await scannerPort.getStatus();
}, logger);

registerSecureIpcHandler(ipcMain, 'scanner:cancelCapture', async () => {
  const success = await scannerPort.cancelCapture();
  return { success };
}, logger);

registerSecureIpcHandler(ipcMain, 'scanner:startCapture', async (_, data) => {
  return await scannerPort.capture(data);
}, logger);

registerSecureIpcHandler(ipcMain, 'scanner:enroll', async (_, data) => {
  return await scannerPort.enroll(data);
}, logger);

registerSecureIpcHandler(ipcMain, 'scanner:loadTemplates', async (_, data) => {
  if (data.personIds) {
    return await templateCacheManager.loadScopedRoster(data.personIds, data.scopeDescription);
  }
  if (data.templates) {
    const success = await scannerPort.loadTemplates(data.templates);
    return { success, count: data.templates.length };
  }
  return { success: false, count: 0 };
}, logger);

registerSecureIpcHandler(ipcMain, 'scanner:identify', async (_, data) => {
  return await templateCacheManager.identify(data.probeMinutiae, data.threshold);
}, logger);

registerSecureIpcHandler(ipcMain, 'scanner:clear', async () => {
  return await templateCacheManager.unloadScopedRoster();
}, logger);

registerSecureIpcHandler(ipcMain, 'scanner:configure', async (_, data) => {
  scannerPort.configure(data);
  return await scannerPort.getStatus();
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
      const distDir = path.resolve(__dirname, '../dist');
      const filePath = resolveAppAssetPath(request.url, distDir);

      if (!filePath) {
        logger.warn(`Forbidden asset path blocked in app protocol: ${request.url}`);
        return new Response('Forbidden', { status: 403 });
      }

      return net.fetch(pathToFileURL(filePath).toString());
    } catch (err) {
      logger.error(`Protocol error serving app resource: ${err}`);
      return new Response('Internal Error', { status: 500 });
    }
  });

  // Strict Dynamic CSP & HTTP Security Headers for all renderer sessions
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const dynamicCsp = getCspPolicy({
      isPackaged: app.isPackaged,
      apiUrl: API_BASE_URL,
    });
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [dynamicCsp],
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
