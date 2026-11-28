/**
 * BCAMS Desktop — Electron Main Process
 */

const { app, BrowserWindow, protocol, net, ipcMain, shell, session, clipboard } = require('electron');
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
  assertAllChannelsClassified,
  ALLOWED_IPC_CHANNELS,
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
const { resolveApiOrigin, DEFAULT_DEV_API_ORIGIN } = require('./config/api-origin');
const { BackendConnectivityMonitor } = require('./config/backend-connectivity');
const { TokenManager } = require('./auth/token-manager');
const { verifyStepUpToken } = require('./auth/step-up-verifier');
const { DeviceKeyManager, canonicalJson } = require('./device/device-key-manager');
const { DeviceManager, NO_SCANNER_SENTINEL } = require('./device/device-manager');
const dbRecovery = require('./storage/db-recovery');
const { ZkAdapter } = require('./scanner/zk-adapter');
const { TemplateCacheManager } = require('./scanner/template-cache-manager');
const { ElectronClockPort } = require('./core-adapters/electron-clock-port');
const { ElectronCryptoPort } = require('./core-adapters/electron-crypto-port');
const { ElectronKeyStorePort } = require('./core-adapters/electron-keystore-port');
const { ElectronNetworkPort } = require('./core-adapters/electron-network-port');
const { GateWorkflow } = require('./workflows/gate-workflow');
const { ClassCaptureWorkflow } = require('./workflows/class-capture-workflow');

let SimulatedAdapter = null;
if (!app.isPackaged && process.env.NODE_ENV !== 'production' && process.env.BCAMS_DEV_SIMULATOR === '1') {
  try {
    ({ SimulatedAdapter } = require('./scanner/simulated-adapter'));
  } catch { }
}

const logger = createRedactingLogger(console);
const safeStorageWrapper = new SafeStorageWrapper();

let encDb = null;
let tokenManager = null;
let deviceKeyManager = null;
let deviceManager = null;
let clockPort = new ElectronClockPort();
let cryptoPort = new ElectronCryptoPort();
let keyStorePort = null;
let networkPort = null;
let storageAdapter = null;
let gateWorkflow = null;
let classCaptureWorkflow = null;
let isDatabaseLocked = false;
let databaseLockReason = null;
let isNetworkOnline = false;
const HEARTBEAT_INTERVAL_MS = 60000;
let heartbeatInterval = null;
let heartbeatInFlight = null;
let connectivityMonitor = null;

function collectLocalHeartbeatMetrics() {
  const scannerSerial =
    scannerState.connected && scannerState.serialNumber
      ? scannerState.serialNumber
      : undefined;

  const defaults = {
    pendingEventsCount: 0,
    rejectedEventsCount: 0,
    oldestUnsyncedEventAt: null,
    leaseState: 'VALID',
    localClockOffsetMs: 0,
    scannerSerial,
  };

  if (!encDb) return defaults;

  try {
    const rawDb = encDb.getRawDb();
    if (!rawDb) return defaults;

    const activeDevId = deviceManager ? deviceManager.getState()?.deviceId || null : null;
    const diag = outboxRepo.getOutboxDiagnostics(rawDb, activeDevId);
    defaults.pendingEventsCount = (diag.pending || 0) + (diag.sending || 0);
    defaults.rejectedEventsCount = diag.rejected || 0;
    defaults.oldestUnsyncedEventAt = defaults.pendingEventsCount > 0 ? (diag.oldestPendingAt || null) : null;

    try {
      const leaseRow = rawDb
        .prepare('SELECT expires_at FROM offline_leases ORDER BY expires_at DESC LIMIT 1')
        .get();
      if (leaseRow && leaseRow.expires_at) {
        const remainingMs = new Date(leaseRow.expires_at).getTime() - Date.now();
        if (remainingMs <= 0) {
          defaults.leaseState = 'EXPIRED';
        } else if (remainingMs < 24 * 3600 * 1000) {
          defaults.leaseState = 'WARNING';
        }
      }
    } catch { }

    try {
      const anchorRow = rawDb
        .prepare("SELECT value FROM trusted_time WHERE key = 'anchor' LIMIT 1")
        .get();
      if (anchorRow && anchorRow.value) {
        const parsed = JSON.parse(anchorRow.value);
        if (typeof parsed?.offsetMs === 'number') {
          defaults.localClockOffsetMs = parsed.offsetMs;
        }
      }
    } catch { }
  } catch { }

  return defaults;
}

async function executeDeviceHeartbeat({ triggerPoll = true } = {}) {
  if (!deviceManager || !API_BASE_URL) return null;
  if (heartbeatInFlight) {
    return heartbeatInFlight;
  }

  heartbeatInFlight = (async () => {
    try {
      let state = deviceManager.getState();
      if (triggerPoll && state.status === 'PENDING') {
        try {
          const polled = await deviceManager.pollStatus(API_BASE_URL);
          if (polled?.status === 'ACTIVE' && mainWindow && !mainWindow.isDestroyed()) {
            applyDeviceModeToWindow(mainWindow, polled.deviceRole);
          }
          state = deviceManager.getState();
        } catch (err) {
          logger.warn(`Pending device status poll error: ${err.message}`);
        }
      }

      if (state.status !== 'ACTIVE' && state.status !== 'SUSPENDED') {
        return null;
      }

      const hbRes = await deviceManager.sendHeartbeat(API_BASE_URL, collectLocalHeartbeatMetrics());
      if (connectivityMonitor) {
        connectivityMonitor.recordSuccess();
        isNetworkOnline = connectivityMonitor.isOnline();
      }
      return hbRes;
    } catch (err) {
      if (connectivityMonitor) {
        connectivityMonitor.recordFailure(err?.message || 'Heartbeat network error');
        isNetworkOnline = connectivityMonitor.isOnline();
      }
      logger.warn(`Heartbeat sync error: ${err.message}`);
      return null;
    } finally {
      heartbeatInFlight = null;
    }
  })();

  return heartbeatInFlight;
}
function getBackendOnlineStatus() {
  if (connectivityMonitor) {
    isNetworkOnline = connectivityMonitor.isOnline();
  }
  return isNetworkOnline;
}
let scannerPort = null;
let scannerState = { connected: false, transport: 'none', model: 'Unknown', serialNumber: undefined };
let templateCacheManager = null;
let syncService = null;
let resolvedApiOrigin = null;
try {
  resolvedApiOrigin = resolveApiOrigin({
    isPackaged: app.isPackaged,
  });
} catch (originErr) {
  logger.error(`API Origin resolution error: ${originErr.message}`);
}
const API_BASE_URL = resolvedApiOrigin || (app.isPackaged ? '' : DEFAULT_DEV_API_ORIGIN);

function initScannerSubsystem() {
  if (app.isPackaged || process.env.NODE_ENV === 'production') {
    scannerPort = new ZkAdapter({ logger });
  } else if (SimulatedAdapter && process.env.BCAMS_DEV_SIMULATOR === '1' && process.env.BCAMS_FORCE_ZK_HARDWARE !== '1') {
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

function isKioskLockdownActive() {
  if (!deviceManager) return false;
  if (typeof deviceManager.isKioskActive === 'function') {
    return deviceManager.isKioskActive();
  }
  return deviceManager.getMode() === 'GATE_TERMINAL';
}

function applyDeviceModeToWindow(win, mode) {
  if (!win || win.isDestroyed()) return;
  if (mode === 'GATE_TERMINAL' && isKioskLockdownActive()) {
    win.setKiosk(true);
    win.setFullScreen(true);
    win.setAutoHideMenuBar(true);
    win.setMenu(null);
    logger.info('Applied GATE_TERMINAL fullscreen kiosk lockdown to window');
  } else {
    win.setKiosk(false);
    win.setFullScreen(false);
    win.setAutoHideMenuBar(false);
  }
}

function initEncryptedDatabase() {
  try {
    isDatabaseLocked = false;
    databaseLockReason = null;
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
          try { encDb.close(); } catch { }
          encDb = null;
        }
        if (fs.existsSync(dbPath)) {
          try { fs.unlinkSync(dbPath); } catch { }
        }
        if (fs.existsSync(`${dbPath}-wal`)) {
          try { fs.unlinkSync(`${dbPath}-wal`); } catch { }
        }
        if (fs.existsSync(`${dbPath}-shm`)) {
          try { fs.unlinkSync(`${dbPath}-shm`); } catch { }
        }
        if (fs.existsSync(keyPath)) {
          try { fs.unlinkSync(keyPath); } catch { }
        }
        if (fs.existsSync(tokenPath)) {
          try { fs.unlinkSync(tokenPath); } catch { }
        }
        initEncryptedDatabase();
      },
    });

    keyStorePort = new ElectronKeyStorePort({
      deviceKeyManager,
      getRawDb: () => encDb ? encDb.getRawDb() : null,
    });

    networkPort = new ElectronNetworkPort({
      getApiBaseUrl: () => {
        let origin = null;
        try {
          origin = resolveApiOrigin({ isPackaged: app.isPackaged });
        } catch { }
        if (!origin && !app.isPackaged) origin = DEFAULT_DEV_API_ORIGIN;
        return origin || '';
      },
      keyManager: deviceKeyManager,
      tokenManager,
      getDeviceToken: () => (deviceManager && typeof deviceManager.getDeviceToken === 'function' ? deviceManager.getDeviceToken() : null),
      refreshDeviceToken: async () => {
        if (!deviceManager) return null;
        const st = deviceManager.getState();
        if (!st?.deviceId || st.status !== 'ACTIVE') return null;
        const apiUrl = (() => {
          let origin = null;
          try {
            origin = resolveApiOrigin({ isPackaged: app.isPackaged });
          } catch { }
          return origin || (!app.isPackaged ? DEFAULT_DEV_API_ORIGIN : '');
        })();
        if (!apiUrl) return null;
        const refreshed = await deviceManager.issueDeviceToken(apiUrl, st.deviceId, st.scannerSerial || undefined);
        deviceManager._persistRefreshedToken(st.deviceId, refreshed);
        if (refreshed?.exitCode) {
          deviceManager.applySyncedExitCode(refreshed.exitCode);
        }
        return refreshed;
      },
      onDeviceNotFound: (info) => {
        if (deviceManager && typeof deviceManager.markDeviceUnknown === 'function') {
          deviceManager.markDeviceUnknown(info?.message);
        }
        if (syncService && typeof syncService.stop === 'function') {
          syncService.stop();
        }
      },
      getDeviceId: () => {
        const state = deviceManager ? deviceManager.getState() : null;
        return state?.deviceId || '00000000-0000-0000-0000-000000000000';
      },
      notifyUi: (channel, data) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send(channel, data);
        }
      },
      onReachabilityResult: (ok, detail) => {
        if (!connectivityMonitor) return;
        if (ok) {
          connectivityMonitor.recordHttpStatus(detail);
        } else {
          connectivityMonitor.recordFailure(detail);
        }
        isNetworkOnline = connectivityMonitor.isOnline();
      },
    });

    gateWorkflow = new GateWorkflow({
      encDb,
      storageAdapter,
      clockPort,
      cryptoPort,
      keyStorePort,
      templateCacheManager,
      deviceManager,
      onEventQueued: () => {
        if (syncService && getBackendOnlineStatus()) {
          syncService.triggerImmediateSync().catch(() => { });
        }
      },
      isOnline: () => getBackendOnlineStatus(),
    });

    classCaptureWorkflow = new ClassCaptureWorkflow({
      encDb,
      storageAdapter,
      clockPort,
      cryptoPort,
      keyStorePort,
      networkPort,
      templateCacheManager,
      deviceManager,
      isOnline: () => isNetworkOnline,
    });

    setDeviceManager(deviceManager);
    if (templateCacheManager && scannerPort) {
      templateCacheManager.setScannerPort(scannerPort);
    }

    const { SyncService } = require('./sync/sync-service');
    syncService = new SyncService({
      encDb,
      storageAdapter,
      networkPort,
      keyStorePort,
      clockPort,
      cryptoPort,
      deviceManager,
      templateCacheManager,
      decryptBiometricPackage: (pkg) => deviceKeyManager.decryptEcdhPackage(pkg),
      isOnline: () => getBackendOnlineStatus(),
      getApiBaseUrl: () => API_BASE_URL,
      logger,
      notifyUi: (channel, data) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send(channel, data);
        }
      },
    });
    const syncOrchestrator = syncService.getOrchestrator();
    syncService.initialize().catch((err) => {
      logger.warn(`Sync subsystem background initialization notice: ${err.message}`);
    });

    logger.info(`Encrypted SQLite database, DeviceManager, TokenManager, and SyncService (${syncOrchestrator ? 'ready' : 'unconfigured'}) successfully initialized`);
  } catch (err) {
    if (err.name === 'DatabaseLockedError' || /locked|key/i.test(err.message)) {
      isDatabaseLocked = true;
      databaseLockReason = err.message;
    }
    logger.error(`Failed to initialize encrypted database: ${err.message}`);
  }
}

// Smoke proof runner is conditionally loaded (absent from release builds via build-time packaging exclusion)
let runSmokeRuntimeProof = null;
try {
  ({ runSmokeRuntimeProof } = require('./smoke-proof'));
} catch {
  // Excluded in release builds
}

// If smoke proof runner is absent, --smoke is completely inert
const isSmokeMode = process.argv.includes('--smoke') && typeof runSmokeRuntimeProof === 'function';
let tempSmokeUserDataDir = null;
if (isSmokeMode) {
  tempSmokeUserDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcams-smoke-userdata-'));
  app.setPath('userData', tempSmokeUserDataDir);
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
  const devIconPath = path.join(__dirname, '../public/icon.png');
  const distIconPath = path.join(__dirname, '../dist/icon.png');
  const resolvedIconPath =
    app.isPackaged && fs.existsSync(distIconPath)
      ? distIconPath
      : fs.existsSync(devIconPath)
        ? devIconPath
        : distIconPath;

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    title: 'BCAMS Desktop',
    icon: resolvedIconPath,
    webPreferences: getWebPreferences({ isPackaged: app.isPackaged }),
    show: false,
    titleBarStyle: 'default',
    backgroundColor: '#FFFFFF',
  });

let isAppQuitting = false;
app.on('before-quit', () => {
  isAppQuitting = true;
});

  // Graceful window display
  mainWindow.once('ready-to-show', () => {
    // Apply Kiosk mode only if confirmed GATE_TERMINAL with active exit code & kiosk lock
    if (isKioskLockdownActive()) {
      applyDeviceModeToWindow(mainWindow, 'GATE_TERMINAL');
    }
    mainWindow.show();
  });

  // Block closing window while kiosk lockdown is active
  mainWindow.on('close', (event) => {
    if (!isAppQuitting && isKioskLockdownActive()) {
      event.preventDefault();
    }
  });

  // Intercept keyboard exit shortcuts while GATE_TERMINAL kiosk mode is active
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (isKioskLockdownActive()) {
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

  // Trigger automated smoke runtime proof upon did-finish-load (when present)
  if (isSmokeMode && typeof runSmokeRuntimeProof === 'function') {
    mainWindow.webContents.once('did-finish-load', async () => {
      await runSmokeRuntimeProof({
        mainWindow,
        app,
        logger,
        deviceManager,
        deviceKeyManager,
        tokenManager,
      });
    });
  }
}

// 5. Hardware Scanner Port Subsystem
initScannerSubsystem();

// 6. Assert Channel Security Classification & Register Allowlisted IPC Channels
assertAllChannelsClassified(ALLOWED_IPC_CHANNELS);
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

// Scanner Port Handlers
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
  if (scannerPort && typeof scannerPort.capture === 'function') {
    const devState = deviceManager ? deviceManager.getState() : null;
    if (devState && devState.status === 'DEVICE_UNKNOWN') {
      return {
        success: false,
        status: 'DEVICE_UNKNOWN',
        reason: 'DEVICE_UNKNOWN',
        errorMessage: 'This device is not recognised on the server. Reset device registration to continue.',
      };
    }
  }
  if (data && data.sessionId && classCaptureWorkflow) {
    const liveSerial =
      scannerState.connected &&
      typeof scannerState.serialNumber === 'string' &&
      scannerState.serialNumber.trim() &&
      scannerState.serialNumber.trim() !== NO_SCANNER_SENTINEL
        ? scannerState.serialNumber.trim()
        : undefined;
    const captureReq =
      data.scannerSerial || !liveSerial ? data : { ...data, scannerSerial: liveSerial };
    return await classCaptureWorkflow.captureClassAttendance(captureReq);
  }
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

registerSecureIpcHandler(ipcMain, 'auth:setAccessToken', (_, data) => {
  if (!tokenManager) throw new Error('Token manager not initialized');
  tokenManager.setAccessToken(data.accessToken);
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

registerSecureIpcHandler(ipcMain, 'auth:sessionUnlock', async (_, data) => {
  const { password } = data;
  if (!password || typeof password !== 'string') {
    throw new Error('Password is required to unlock session');
  }

  // 1. If online and API base URL is available, attempt server session unlock
  if (isNetworkOnline && API_BASE_URL && tokenManager) {
    try {
      const res = await tokenManager.unlockSession(API_BASE_URL, password);
      return { success: true, accessToken: res.accessToken };
    } catch (err) {
      const msg = err.message || '';
      if (
        msg.includes('HTTP 401') ||
        msg.includes('HTTP 403') ||
        msg.includes('SESSION_SUPERSEDED') ||
        msg.includes('incorrect password') ||
        msg.includes('Invalid or expired')
      ) {
        throw err;
      }
      // If network failure, fall through to offline local credential check
    }
  }

  // 2. Offline fallback: local credential verification via offline_credentials Argon2id hash
  if (encDb) {
    try {
      const rawDb = encDb.getRawDb();
      if (rawDb) {
        const credRow = rawDb.prepare(
          "SELECT id, username, password_hash, role, failed_attempts, locked_until FROM offline_credentials WHERE status = 'ACTIVE' LIMIT 1"
        ).get();

        if (credRow && credRow.password_hash) {
          const { verifyOfflinePassword, checkAccountLock, computeFailedAttemptState } = require('./storage/credential-verifier');
          const lockStatus = checkAccountLock(credRow);
          if (lockStatus.isLocked) {
            throw new Error('Account locked due to consecutive failed attempts. Please wait 15 minutes.');
          }

          const isValid = await verifyOfflinePassword(password, credRow.password_hash);
          if (!isValid) {
            const nextState = computeFailedAttemptState(credRow.failed_attempts);
            rawDb.prepare('UPDATE offline_credentials SET failed_attempts = ?, locked_until = ? WHERE id = ?')
              .run(nextState.failedAttempts, nextState.lockedUntil, credRow.id);
            throw new Error('Incorrect password');
          }

          // Reset failed attempts on success
          rawDb.prepare('UPDATE offline_credentials SET failed_attempts = 0, locked_until = NULL WHERE id = ?')
            .run(credRow.id);
          return { success: true, offline: true };
        }
      }
    } catch (dbErr) {
      if (dbErr.message === 'Incorrect password' || dbErr.message.includes('Account locked')) {
        throw dbErr;
      }
    }
  }

  throw new Error('Incorrect password. Please try again.');
}, logger);

registerSecureIpcHandler(ipcMain, 'auth:getLeaseStatus', () => {
  if (!encDb) {
    return { hasLease: false, remainingMs: 0, hoursRemaining: 0, warning: false, expired: false };
  }
  try {
    const rawDb = encDb.getRawDb();
    if (!rawDb) {
      return { hasLease: false, remainingMs: 0, hoursRemaining: 0, warning: false, expired: false };
    }
    const leaseRow = rawDb
      .prepare('SELECT expires_at FROM offline_leases ORDER BY expires_at DESC LIMIT 1')
      .get();
    if (!leaseRow || !leaseRow.expires_at) {
      return { hasLease: false, remainingMs: 0, hoursRemaining: 0, warning: false, expired: false };
    }
    const remainingMs = Math.max(0, new Date(leaseRow.expires_at).getTime() - Date.now());
    const hoursRemaining = Math.floor(remainingMs / (3600 * 1000));
    const expired = remainingMs <= 0;
    const warning = remainingMs > 0 && remainingMs < 48 * 3600 * 1000;
    return {
      hasLease: true,
      expiresAt: leaseRow.expires_at,
      remainingMs,
      hoursRemaining,
      warning,
      expired,
    };
  } catch {
    return { hasLease: false, remainingMs: 0, hoursRemaining: 0, warning: false, expired: false };
  }
}, logger);

// 6b. Encrypted Database & Local Persistence Handlers
registerSecureIpcHandler(ipcMain, 'db:getOutboxStatus', () => {
  if (!encDb) throw new Error('Database not initialized');
  const rawDb = encDb.getRawDb();
  const activeDevId = deviceManager ? deviceManager.getState()?.deviceId || null : null;
  const diag = outboxRepo.getOutboxDiagnostics(rawDb, activeDevId);

  let oldestUnsyncedAgeMs = 0;
  try {
    const oldestRow = activeDevId
      ? rawDb
          .prepare(
            "SELECT created_at FROM outbox_events WHERE state IN ('pending', 'sending') AND (source_device_id IS NULL OR source_device_id = ?) ORDER BY sequence_number ASC LIMIT 1",
          )
          .get(activeDevId)
      : rawDb
          .prepare("SELECT created_at FROM outbox_events WHERE state IN ('pending', 'sending') ORDER BY sequence_number ASC LIMIT 1")
          .get();
    if (oldestRow && oldestRow.created_at) {
      oldestUnsyncedAgeMs = Math.max(0, Date.now() - new Date(oldestRow.created_at).getTime());
    }
  } catch { }

  let leaseRemainingMs = 7 * 24 * 3600 * 1000;
  let leaseStatus = 'VALID';
  try {
    const leaseRow = rawDb
      .prepare('SELECT expires_at FROM offline_leases ORDER BY expires_at DESC LIMIT 1')
      .get();
    if (leaseRow && leaseRow.expires_at) {
      leaseRemainingMs = new Date(leaseRow.expires_at).getTime() - Date.now();
      if (leaseRemainingMs <= 0) {
        leaseStatus = 'EXPIRED';
        leaseRemainingMs = 0;
      } else if (leaseRemainingMs < 24 * 3600 * 1000) {
        leaseStatus = 'WARNING';
      }
    }
  } catch { }

  let lastSyncAt = syncService?.lastSyncAt || null;
  if (!lastSyncAt) {
    try {
      const cursorRow = rawDb
        .prepare("SELECT last_synced_at FROM sync_cursor WHERE entity_name = 'last_successful_sync' LIMIT 1")
        .get();
      if (cursorRow?.last_synced_at) lastSyncAt = cursorRow.last_synced_at;
    } catch { }
  }

  let syncErrors = [];
  try {
    syncErrors = rawDb
      .prepare("SELECT id, message, created_at FROM queue_diagnostics WHERE level = 'ERROR' ORDER BY created_at DESC LIMIT 5")
      .all();
  } catch { }

  const onlineNow = getBackendOnlineStatus();

  return {
    ...diag,
    queueSize: (diag.pending || 0) + (diag.sending || 0),
    oldestUnsyncedAgeMs,
    lastSyncAt,
    leaseRemainingMs,
    leaseStatus,
    syncErrors,
    serverFlags: [],
    isOnline: onlineNow,
    lastSuccessfulContactAt: connectivityMonitor?.lastSuccessfulContactAtMs
      ? new Date(connectivityMonitor.lastSuccessfulContactAtMs).toISOString()
      : null,
  };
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
  const rawDb = encDb.getRawDb();

  // Verify offline lease is valid
  try {
    const leaseRow = rawDb
      .prepare('SELECT expires_at FROM offline_leases ORDER BY expires_at DESC LIMIT 1')
      .get();
    if (leaseRow && leaseRow.expires_at) {
      const remainingMs = new Date(leaseRow.expires_at).getTime() - Date.now();
      if (remainingMs <= 0) {
        return {
          success: false,
          isLocked: false,
          remainingMs: 0,
          leaseExpired: true,
          error: 'Offline lease has expired. Please connect to campus network to sign in.',
        };
      }
    }
  } catch { }

  const result = await credentialsRepo.authenticateOffline(rawDb, data.username, data.password);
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

registerSecureIpcHandler(ipcMain, 'db:exportUnsyncedEvents', async (_, data) => {
  if (!encDb) throw new Error('Database not initialized');

  // Gating:
  // - Workstations require Super Admin step-up authorization
  // - Gate terminals require local Admin PIN verification
  const currentRole = deviceManager ? (deviceManager.getMode() || deviceManager.getState().deviceRole) : 'WORKSTATION';

  if (currentRole === 'GATE_TERMINAL') {
    if (!data.adminPin || typeof data.adminPin !== 'string') {
      throw new Error('Forbidden: db:exportUnsyncedEvents on gate terminal requires admin PIN');
    }
    const isValidPin = await deviceManager.verifyAdminPin(data.adminPin);
    if (!isValidPin) {
      throw new Error('Forbidden: Invalid admin PIN for db:exportUnsyncedEvents on gate terminal');
    }
  } else {
    // Workstation mode: Super Admin step-up required
    if (!data.stepUpToken || typeof data.stepUpToken !== 'string' || !data.stepUpToken.trim()) {
      throw new Error('Forbidden: db:exportUnsyncedEvents on workstation requires Super Admin step-up authorization');
    }
    const currentUserId = (tokenManager && typeof tokenManager.getCurrentUserId === 'function')
      ? tokenManager.getCurrentUserId()
      : null;
    verifyStepUpToken(data.stepUpToken, { currentUserId });
    if (app.isPackaged && tokenManager && !tokenManager.hasSession()) {
      throw new Error('Forbidden: db:exportUnsyncedEvents requires authenticated administrator session');
    }
  }

  // Export path is strictly main-chosen under app userData, ignoring any client-supplied path
  const userDataPath = app.getPath('userData');
  const exportDir = path.join(userDataPath, 'exports');
  const exportPath = path.join(exportDir, `unsynced-events-${Date.now()}.bcams-enc`);
  return encDb.exportUnsyncedEventsEncrypted(exportPath, data.passkey);
}, logger);

registerSecureIpcHandler(ipcMain, 'db:wipeAndReset', async (_, data) => {
  const userDataPath = app.getPath('userData');
  const dbDir = path.join(userDataPath, 'storage');
  const dbPath = path.join(dbDir, 'bcams-data.db');
  const keyPath = path.join(dbDir, 'keys', 'db.key.enc');
  const tokenPath = path.join(dbDir, 'keys', 'refresh.token.enc');
  const deviceKeyPath = path.join(dbDir, 'keys', 'device-key.enc');

  logger.warn('[DB Recovery] Evaluating db:wipeAndReset request.');

  dbRecovery.wipeAndResetIfLockedOrFailed({
    isDatabaseLocked,
    encDb,
    confirmation: data?.confirmation,
    dbPath,
    keyPath,
    deviceKeyPath,
    tokenPath,
    closeDb: () => {
      if (encDb) encDb.close();
      encDb = null;
    },
    wipeDeviceKey: () => {
      if (deviceKeyManager) deviceKeyManager.wipeKey();
      deviceKeyManager = null;
    },
    clearTokens: () => {
      if (tokenManager) tokenManager.clearTokens();
      tokenManager = null;
    },
    onResetComplete: () => {
      deviceManager = null;
      storageAdapter = null;
      gateWorkflow = null;
      classCaptureWorkflow = null;
      syncService = null;
      isDatabaseLocked = false;
      databaseLockReason = null;
      initEncryptedDatabase();
    },
    logger,
  });

  if (isDatabaseLocked) {
    throw new Error(databaseLockReason || 'Failed to re-initialize fresh local database after wipe.');
  }

  const state = deviceManager ? deviceManager.getState() : { isEnrolled: false, status: 'UNENROLLED' };
  if (mainWindow && !mainWindow.isDestroyed()) {
    applyDeviceModeToWindow(mainWindow, state.deviceRole || null);
    mainWindow.webContents.send('device:statusChanged', state);
  }
  return { success: true, ...state, redirectTo: '/device/enrollment' };
}, logger);

// 6c. Device Enrollment & Mode Management Handlers
registerSecureIpcHandler(ipcMain, 'device:getStatus', () => {
  if (isDatabaseLocked) {
    initEncryptedDatabase();
  }
  if (isDatabaseLocked) {
    return {
      isEnrolled: false,
      status: 'DATABASE_LOCKED',
      deviceRole: null,
      deviceId: null,
      humanDeviceId: null,
      publicKeyFingerprint: null,
      scannerSerial: null,
      assignedLocation: null,
      updateRequired: false,
      minVersion: null,
      appVersion: app.getVersion(),
      error: databaseLockReason || 'Encrypted database is locked. Secure storage unwrap failed.',
    };
  }
  if (!deviceManager) throw new Error('Device manager not initialized');
  return deviceManager.getState();
}, logger);

registerSecureIpcHandler(ipcMain, 'device:enroll', async (_, data) => {
  if (!deviceManager) throw new Error('Device manager not initialized');
  const liveSerial =
    scannerState.connected && typeof scannerState.serialNumber === 'string' && scannerState.serialNumber.trim()
      ? scannerState.serialNumber.trim()
      : null;
  const requestedSerial =
    typeof data?.scannerSerial === 'string' && data.scannerSerial.trim()
      ? data.scannerSerial.trim()
      : null;
  const effectiveSerial =
    (requestedSerial && requestedSerial !== NO_SCANNER_SENTINEL ? requestedSerial : null) ||
    liveSerial ||
    NO_SCANNER_SENTINEL;
  const hasRealScanner =
    effectiveSerial !== NO_SCANNER_SENTINEL &&
    effectiveSerial !== 'ZK-UNKNOWN' &&
    effectiveSerial !== 'UNVERIFIED-SCANNER' &&
    effectiveSerial !== 'ZK-4500-DESKTOP-01';
  const result = await deviceManager.enrollDevice({
    apiBaseUrl: API_BASE_URL,
    enrollmentCode: data.enrollmentCode,
    scannerSerial: hasRealScanner ? effectiveSerial : NO_SCANNER_SENTINEL,
    scannerModel: hasRealScanner && scannerState.connected ? scannerState.model : undefined,
  });
  return result;
}, logger);

registerSecureIpcHandler(ipcMain, 'device:pollStatus', async () => {
  if (!deviceManager) throw new Error('Device manager not initialized');
  const prevState = deviceManager.getState();
  const result = await deviceManager.pollStatus(API_BASE_URL);
  if (result.status === 'ACTIVE') {
    if (mainWindow && !mainWindow.isDestroyed()) {
      applyDeviceModeToWindow(mainWindow, result.deviceRole);
    }
    if (prevState.status !== 'ACTIVE') {
      await executeDeviceHeartbeat({ triggerPoll: false });
      if (syncService) {
        syncService.runFullCycle().catch(() => { });
      }
    }
  }
  return result;
}, logger);

registerSecureIpcHandler(ipcMain, 'device:resetRegistration', async () => {
  if (!deviceManager) throw new Error('Device manager not initialized');
  if (syncService && typeof syncService.stop === 'function') {
    syncService.stop();
  }
  const result = await deviceManager.resetRegistration();
  if (mainWindow && !mainWindow.isDestroyed()) {
    applyDeviceModeToWindow(mainWindow, null);
    mainWindow.webContents.send('device:statusChanged', result);
  }
  return result;
}, logger);

registerSecureIpcHandler(ipcMain, 'device:reportUnknown', async (_, data) => {
  if (!deviceManager) throw new Error('Device manager not initialized');
  if (!data || data.code !== 'DEVICE_NOT_FOUND') {
    return deviceManager.getState();
  }
  const nextState = deviceManager.markDeviceUnknown(
    data.message || 'This device is not recognised on the server. Reset device registration to re-enrol.',
  );
  if (syncService && typeof syncService.stop === 'function') {
    syncService.stop();
  }
  return nextState;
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

registerSecureIpcHandler(ipcMain, 'device:signEvent', (_, payload) => {
  if (!deviceKeyManager || !deviceManager) throw new Error('Device key manager not initialized');
  const state = deviceManager.getState();
  if (!state.deviceId) throw new Error('Device is not enrolled');
  if (state.status === 'DEVICE_UNKNOWN') {
    throw new Error('DEVICE_UNKNOWN: This device is not recognised on the server.');
  }
  const canonicalPayload = {
    ...payload,
    deviceId: state.deviceId,
  };
  const signature = deviceKeyManager.sign(canonicalJson(canonicalPayload));
  const liveSerial =
    scannerState.connected &&
    typeof scannerState.serialNumber === 'string' &&
    scannerState.serialNumber.trim() &&
    scannerState.serialNumber.trim() !== NO_SCANNER_SENTINEL
      ? scannerState.serialNumber.trim()
      : null;
  return {
    signature,
    deviceId: state.deviceId,
    scannerSerial: liveSerial,
  };
}, logger);

registerSecureIpcHandler(ipcMain, 'kiosk:enter', async () => {
  if (!deviceManager) throw new Error('Device manager not initialized');
  const state = deviceManager.getState();
  if (state.status !== 'ACTIVE' || state.deviceRole !== 'GATE_TERMINAL') {
    throw new Error('Kiosk mode requires an active Gate Terminal device.');
  }
  if (state.hasExitCode === false) {
    throw new Error('Exit code not configured. Contact your Super Administrator to set a Gate Exit Code before entering kiosk mode.');
  }
  if (tokenManager && typeof tokenManager.clearTokens === 'function') {
    try { tokenManager.clearTokens(); } catch { }
  }
  if (typeof deviceManager.setKioskActive === 'function') {
    deviceManager.setKioskActive(true);
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    applyDeviceModeToWindow(mainWindow, 'GATE_TERMINAL');
  }
  logger.info('Kiosk mode activated');
  return { success: true, kioskActive: true };
}, logger);

registerSecureIpcHandler(ipcMain, 'kiosk:exit', async (_, data) => {
  if (!deviceManager) throw new Error('Device manager not initialized');
  const res = typeof deviceManager.verifyKioskExitCode === 'function'
    ? await deviceManager.verifyKioskExitCode(data.adminPin)
    : { valid: await deviceManager.verifyAdminPin(data.adminPin) };
  if (!res?.valid) {
    throw new Error(res?.reason || 'Invalid exit code');
  }

  // Stop any active gate capture & unload scoped templates from memory
  if (scannerPort && typeof scannerPort.cancelCapture === 'function') {
    try { await scannerPort.cancelCapture(); } catch { }
  }
  if (templateCacheManager && typeof templateCacheManager.unloadScopedRoster === 'function') {
    try { await templateCacheManager.unloadScopedRoster(); } catch { }
  }

  // End any signed-in session in main process
  if (tokenManager && typeof tokenManager.clearTokens === 'function') {
    try { tokenManager.clearTokens(); } catch { }
  }

  // Leave kiosk mode and update unlocked state so startup/role guard does not bounce back to /gate
  if (typeof deviceManager.setKioskActive === 'function') {
    deviceManager.setKioskActive(false);
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    applyDeviceModeToWindow(mainWindow, null);
  }

  logger.info('Kiosk mode exited via authorized Gate Exit Code');
  return { success: true, kioskActive: false, redirectTo: '/login' };
}, logger);

registerSecureIpcHandler(ipcMain, 'gate:clock', async (_, data) => {
  if (isDatabaseLocked) {
    throw new Error('DatabaseLockedError: Encrypted local database is locked');
  }
  if (!gateWorkflow) {
    throw new Error('Gate workflow engine is not initialized');
  }
  const rawPayload = data.payload || data || {};
  const liveSerial =
    scannerState.connected &&
    typeof scannerState.serialNumber === 'string' &&
    scannerState.serialNumber.trim() &&
    scannerState.serialNumber.trim() !== NO_SCANNER_SENTINEL
      ? scannerState.serialNumber.trim()
      : undefined;
  const gateReq =
    rawPayload.scannerSerial || !liveSerial
      ? rawPayload
      : { ...rawPayload, scannerSerial: liveSerial };
  return await gateWorkflow.processGateScan(gateReq);
}, logger);

registerSecureIpcHandler(ipcMain, 'gate:getTerminalState', () => {
  if (isDatabaseLocked) {
    return {
      mode: 'GATE_TERMINAL',
      status: 'DATABASE_LOCKED',
      location: null,
      scannerConnected: scannerState.connected,
      leaseRemainingMs: 0,
      leaseExpired: true,
      pendingEventsCount: 0,
    };
  }
  if (!deviceManager) throw new Error('Device manager not initialized');
  const state = deviceManager.getState();
  const lease = gateWorkflow ? gateWorkflow.checkLeaseStatus() : { isExpired: false, remainingMs: 0 };
  let pendingCount = 0;
  let gatePolicy = null;
  if (encDb) {
    try {
      const diag = outboxRepo.getOutboxDiagnostics(encDb.getRawDb());
      pendingCount = (diag.pending || 0) + (diag.sending || 0);
      const snapRow = encDb
        .getRawDb()
        .prepare("SELECT data FROM scoped_reference_data WHERE collection_name = 'gate_snapshot' AND item_id = 'current' LIMIT 1")
        .get();
      if (snapRow?.data) gatePolicy = JSON.parse(snapRow.data);
    } catch { }
  }
  return {
    mode: state.deviceRole || 'GATE_TERMINAL',
    status: state.status,
    location: state.assignedLocation,
    scannerConnected: scannerState.connected,
    leaseRemainingMs: lease.remainingMs,
    leaseExpired: lease.isExpired,
    pendingEventsCount: pendingCount,
    hasExitCode: Boolean(state.hasExitCode),
    exitCodeVersion: Number(state.exitCodeVersion ?? 0),
    exitCodeLockedUntil: state.exitCodeLockedUntil || null,
    isOnline: getBackendOnlineStatus(),
    gatePolicy,
  };
}, logger);

registerSecureIpcHandler(ipcMain, 'clipboard:writeText', async (_, text) => {
  clipboard.writeText(text);
  return { success: true };
}, logger);

registerSecureIpcHandler(ipcMain, 'print:document', async (event, payload = {}) => {
  let senderWindow = mainWindow;
  try {
    if (event?.sender && typeof BrowserWindow.fromWebContents === 'function') {
      senderWindow = BrowserWindow.fromWebContents(event.sender) || mainWindow;
    }
  } catch {
    senderWindow = mainWindow;
  }

  const printTarget = async (targetContents) => {
    return new Promise((resolve) => {
      try {
        targetContents.print({ silent: false, printBackground: true }, (success, failureReason) => {
          const reason = failureReason ? String(failureReason) : undefined;
          const cancelled =
            !success && (!reason || reason.toLowerCase() === 'cancelled' || /cancel/i.test(reason));
          resolve({
            success: Boolean(success),
            cancelled,
            reason,
          });
        });
      } catch (err) {
        resolve({
          success: false,
          cancelled: false,
          reason: err?.message || 'Failed to invoke print dialog',
        });
      }
    });
  };

  if (!payload || (!payload.html && !payload.pdfBase64)) {
    if (!senderWindow || senderWindow.isDestroyed()) {
      return { success: false, cancelled: false, reason: 'No active window available to print' };
    }
    return await printTarget(senderWindow.webContents);
  }

  let printWin = null;
  let tempPdfPath = null;
  try {
    printWin = new BrowserWindow({
      show: false,
      title: payload.title || 'BCAMS Print',
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        plugins: Boolean(payload.pdfBase64),
      },
    });

    await new Promise((resolve, reject) => {
      printWin.webContents.once('did-finish-load', () => resolve());
      printWin.webContents.once('did-fail-load', (_, _code, desc) =>
        reject(new Error(desc || 'Failed to load print content'))
      );

      if (payload.pdfBase64) {
        tempPdfPath = path.join(os.tmpdir(), `bcams-print-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.pdf`);
        fs.writeFileSync(tempPdfPath, Buffer.from(payload.pdfBase64, 'base64'));
        printWin.loadFile(tempPdfPath).catch(reject);
      } else {
        const htmlUrl = `data:text/html;charset=utf-8,${encodeURIComponent(payload.html)}`;
        printWin.loadURL(htmlUrl).catch(reject);
      }
    });

    if (payload.pdfBase64) {
      await new Promise((r) => setTimeout(r, 150));
    }

    return await printTarget(printWin.webContents);
  } catch (err) {
    logger?.warn?.(`Print document error: ${err?.message || err}`);
    return {
      success: false,
      cancelled: false,
      reason: err?.message || 'Failed to prepare print document',
    };
  } finally {
    if (printWin && !printWin.isDestroyed()) {
      printWin.destroy();
    }
    if (tempPdfPath && fs.existsSync(tempPdfPath)) {
      try { fs.unlinkSync(tempPdfPath); } catch {}
    }
  }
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

  // Least-Privilege Permission Handler: allow geolocation and sanitized clipboard for trusted internal app origin
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    const url = webContents.getURL();
    if ((permission === 'geolocation' || permission === 'clipboard-sanitized-write') && isNavigationAllowed(url)) {
      return callback(true);
    }
    logger.warn(`Permission request denied: '${permission}' by origin: ${url}`);
    return callback(false);
  });

  session.defaultSession.setPermissionCheckHandler((webContents, permission) => {
    const url = webContents ? webContents.getURL() : '';
    return (permission === 'geolocation' || permission === 'clipboard-sanitized-write') && isNavigationAllowed(url);
  });

  // Initialize Encrypted SQLite Database in Main Process
  initEncryptedDatabase();

  createWindow();

  connectivityMonitor = new BackendConnectivityMonitor({
    getApiBaseUrl: () => API_BASE_URL,
    logger,
    onStatusChanged: (online) => {
      isNetworkOnline = online;
      if (online) {
        executeDeviceHeartbeat({ triggerPoll: true }).catch(() => { });
        if (syncService) {
          syncService
            .handleReconnect()
            .then((cycleRes) => {
              if (cycleRes?.pushRes?.acknowledgedCount > 0 || cycleRes?.push?.acknowledgedCount > 0) {
                return executeDeviceHeartbeat({ triggerPoll: false });
              }
            })
            .catch(() => { });
        }
      }
    },
  });
  connectivityMonitor.start();

  // Send an immediate heartbeat & sync on app startup if device is active and reachable
  setImmediate(() => {
    executeDeviceHeartbeat({ triggerPoll: true }).catch(() => { });
    if (syncService && getBackendOnlineStatus()) {
      syncService.runFullCycle().catch(() => { });
    }
  });

  // Start continuous heartbeat & sync cycle scheduler
  if (heartbeatInterval) clearInterval(heartbeatInterval);
  heartbeatInterval = setInterval(async () => {
    await executeDeviceHeartbeat({ triggerPoll: true });
    if (syncService && getBackendOnlineStatus()) {
      try {
        const cycleRes = await syncService.runFullCycle();
        if (cycleRes?.pushRes?.acknowledgedCount > 0 || cycleRes?.push?.acknowledgedCount > 0) {
          await executeDeviceHeartbeat({ triggerPoll: false });
        }
      } catch (err) {
        logger.warn(`Background sync cycle notice: ${err.message}`);
      }
    }
  }, HEARTBEAT_INTERVAL_MS);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('will-quit', () => {
  if (syncService && typeof syncService.stop === 'function') {
    syncService.stop();
  }
  if (connectivityMonitor) {
    connectivityMonitor.stop();
    connectivityMonitor = null;
  }
  if (heartbeatInterval) {
    clearInterval(heartbeatInterval);
    heartbeatInterval = null;
  }
  if (encDb) {
    try {
      encDb.close();
      logger.info('Encrypted SQLite database closed cleanly');
    } catch { }
  }
  if (tempSmokeUserDataDir && fs.existsSync(tempSmokeUserDataDir)) {
    try {
      fs.rmSync(tempSmokeUserDataDir, { recursive: true, force: true });
    } catch { }
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
