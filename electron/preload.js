/**
 * BCAMS Desktop — Preload Script (Controlled IPC Bridge)
 * 
 * Exposes a narrow, typed API to the renderer via contextBridge.
 * Strict security boundary:
 * - contextIsolation = true
 * - sandbox = true
 * - No generic ipcRenderer.invoke / send passthrough
 * - All exposed methods invoke strictly allowlisted channels
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('bcamsDesktop', {
  // App & System
  getVersion: () => ipcRenderer.invoke('app:getVersion'),
  getPlatform: () => ipcRenderer.invoke('app:getPlatform'),
  getSystemTime: () => ipcRenderer.invoke('app:getSystemTime'),

  // Window Controls
  minimize: () => ipcRenderer.invoke('window:minimize'),
  maximize: () => ipcRenderer.invoke('window:maximize'),
  close: () => ipcRenderer.invoke('window:close'),

  // Scanner Hardware
  getScannerStatus: () => ipcRenderer.invoke('scanner:getStatus'),
  connectScanner: (transport) => ipcRenderer.invoke('scanner:connect', transport),
  disconnectScanner: () => ipcRenderer.invoke('scanner:disconnect'),
  setScannerTransport: (transport) => ipcRenderer.invoke('scanner:setTransport', transport),
  startScannerCapture: (options) => ipcRenderer.invoke('scanner:startCapture', options),
  cancelScannerCapture: () => ipcRenderer.invoke('scanner:cancelCapture'),

  // Scanner Port Hardware Abstraction (C2.6 / L14)
  scanner: {
    getStatus: () => ipcRenderer.invoke('scanner:getStatus'),
    connect: (transport) => ipcRenderer.invoke('scanner:connect', transport),
    disconnect: () => ipcRenderer.invoke('scanner:disconnect'),
    setTransport: (transport) => ipcRenderer.invoke('scanner:setTransport', transport),
    capture: (options) => ipcRenderer.invoke('scanner:startCapture', options),
    cancelCapture: () => ipcRenderer.invoke('scanner:cancelCapture'),
    enroll: (options) => ipcRenderer.invoke('scanner:enroll', options),
    loadTemplates: (templatesOrPersonIds, scopeDescription) =>
      ipcRenderer.invoke('scanner:loadTemplates', { personIds: templatesOrPersonIds, scopeDescription }),
    identify: (probeMinutiae, threshold) =>
      ipcRenderer.invoke('scanner:identify', { probeMinutiae, threshold }),
    clear: () => ipcRenderer.invoke('scanner:clear'),
    configure: (config) => ipcRenderer.invoke('scanner:configure', config),
    onStatusChange: (callback) => {
      const listener = (_, status) => callback(status);
      ipcRenderer.on('scanner:statusChanged', listener);
      return () => ipcRenderer.removeListener('scanner:statusChanged', listener);
    },
  },

  // Device Telemetry
  getDeviceInfo: () => ipcRenderer.invoke('device:getInfo'),

  // Secure Storage (safeStorage)
  isStorageAvailable: () => ipcRenderer.invoke('storage:isAvailable'),
  encryptString: (plaintext) => ipcRenderer.invoke('storage:encryptString', plaintext),
  decryptString: (ciphertextHex) => ipcRenderer.invoke('storage:decryptString', ciphertextHex),

  // Authentication & Deep-Link Payload (C2.4)
  getDeepLinkPayload: () => ipcRenderer.invoke('auth:getDeepLinkPayload'),

  // Authentication & Token Management in Main Process (C2.4 / L7 / L8)
  auth: {
    getDeepLinkPayload: () => ipcRenderer.invoke('auth:getDeepLinkPayload'),
    storeTokens: (accessToken, refreshToken) => ipcRenderer.invoke('auth:storeTokens', accessToken, refreshToken),
    getAccessToken: () => ipcRenderer.invoke('auth:getAccessToken'),
    refreshToken: () => ipcRenderer.invoke('auth:refreshToken'),
    clearTokens: () => ipcRenderer.invoke('auth:clearTokens'),
    hasSession: () => ipcRenderer.invoke('auth:hasSession'),
    onSessionExpired: (callback) => {
      const listener = () => callback();
      ipcRenderer.on('auth:sessionExpired', listener);
      return () => ipcRenderer.removeListener('auth:sessionExpired', listener);
    },
  },

  // Local Data & Repositories (C2.3) — Typed IPC endpoints, zero raw SQL
  db: {
    getOutboxStatus: () => ipcRenderer.invoke('db:getOutboxStatus'),
    getReferenceData: (collection, itemId) => ipcRenderer.invoke('db:getReferenceData', collection, itemId),
    verifyOfflineCredentials: (username, password) => ipcRenderer.invoke('db:verifyOfflineCredentials', username, password),
    getDiagnostics: (limit) => ipcRenderer.invoke('db:getDiagnostics', limit),
    exportUnsyncedEvents: (passkey, exportPath) => ipcRenderer.invoke('db:exportUnsyncedEvents', passkey, exportPath),
  },

  // Device Identity, Mode & Enrollment (C2.5 / Locked Decisions L3, L4)
  device: {
    getStatus: () => ipcRenderer.invoke('device:getStatus'),
    enroll: (enrollmentCode, scannerSerial) => ipcRenderer.invoke('device:enroll', enrollmentCode, scannerSerial),
    pollStatus: () => ipcRenderer.invoke('device:pollStatus'),
    signRequest: (method, path, body, timestamp, nonce) =>
      ipcRenderer.invoke('device:signRequest', method, path, body, timestamp, nonce),
    wipe: () => ipcRenderer.invoke('device:wipe'),
    onStatusChanged: (callback) => {
      const listener = (_, state) => callback(state);
      ipcRenderer.on('device:statusChanged', listener);
      return () => ipcRenderer.removeListener('device:statusChanged', listener);
    },
    onUpdateRequired: (callback) => {
      const listener = (_, info) => callback(info);
      ipcRenderer.on('device:updateRequired', listener);
      return () => ipcRenderer.removeListener('device:updateRequired', listener);
    },
  },

  // Gate Terminal Kiosk (C2.5 / Locked Decision L4)
  kiosk: {
    exit: (adminPin) => ipcRenderer.invoke('kiosk:exit', adminPin),
  },

  // Gate Operations (C2.5)
  gate: {
    clock: (payload) => ipcRenderer.invoke('gate:clock', payload),
    getTerminalState: () => ipcRenderer.invoke('gate:getTerminalState'),
  },
});
