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

  // Scanner Port Hardware Abstraction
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

  // Authentication & Deep-Link Payload 
  getDeepLinkPayload: () => ipcRenderer.invoke('auth:getDeepLinkPayload'),

  // Authentication & Token Management in Main Process
  auth: {
    getDeepLinkPayload: () => ipcRenderer.invoke('auth:getDeepLinkPayload'),
    storeTokens: (accessToken, refreshToken) => ipcRenderer.invoke('auth:storeTokens', accessToken, refreshToken),
    setAccessToken: (accessToken) => ipcRenderer.invoke('auth:setAccessToken', accessToken),
    getAccessToken: () => ipcRenderer.invoke('auth:getAccessToken'),
    refreshToken: () => ipcRenderer.invoke('auth:refreshToken'),
    clearTokens: () => ipcRenderer.invoke('auth:clearTokens'),
    hasSession: () => ipcRenderer.invoke('auth:hasSession'),
    sessionUnlock: (password) => ipcRenderer.invoke('auth:sessionUnlock', password),
    getLeaseStatus: () => ipcRenderer.invoke('auth:getLeaseStatus'),
    onSessionExpired: (callback) => {
      const listener = (_, data) => callback(data);
      ipcRenderer.on('auth:sessionExpired', listener);
      return () => ipcRenderer.removeListener('auth:sessionExpired', listener);
    },
  },

  // Local Data & Repositories
  db: {
    getOutboxStatus: () => ipcRenderer.invoke('db:getOutboxStatus'),
    getReferenceData: (collection, itemId) => ipcRenderer.invoke('db:getReferenceData', collection, itemId),
    verifyOfflineCredentials: (username, password) => ipcRenderer.invoke('db:verifyOfflineCredentials', username, password),
    getDiagnostics: (limit) => ipcRenderer.invoke('db:getDiagnostics', limit),
    exportUnsyncedEvents: (passkey, exportPath) => ipcRenderer.invoke('db:exportUnsyncedEvents', passkey, exportPath),
    wipeAndReset: (confirmation) => ipcRenderer.invoke('db:wipeAndReset', { confirmation }),
  },

  // Device Identity, Mode & Enrollment
  device: {
    getStatus: () => ipcRenderer.invoke('device:getStatus'),
    enroll: (enrollmentCode, scannerSerial) => ipcRenderer.invoke('device:enroll', enrollmentCode, scannerSerial),
    pollStatus: () => ipcRenderer.invoke('device:pollStatus'),
    resetRegistration: () => ipcRenderer.invoke('device:resetRegistration'),
    reportUnknown: (payload) => ipcRenderer.invoke('device:reportUnknown', payload),
    signRequest: (method, path, body, timestamp, nonce) =>
      ipcRenderer.invoke('device:signRequest', method, path, body, timestamp, nonce),
    signEvent: (payload) => ipcRenderer.invoke('device:signEvent', payload),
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

  // Gate Terminal Kiosk
  kiosk: {
    exit: (adminPin) => ipcRenderer.invoke('kiosk:exit', adminPin),
    enter: () => ipcRenderer.invoke('kiosk:enter'),
  },

  // Gate Operations
  gate: {
    clock: (payload) => ipcRenderer.invoke('gate:clock', payload),
    getTerminalState: () => ipcRenderer.invoke('gate:getTerminalState'),
  },

  // Clipboard Bridge
  clipboard: {
    writeText: (text) => ipcRenderer.invoke('clipboard:writeText', text),
  },

  // Print Bridge
  print: {
    document: (payload) => ipcRenderer.invoke('print:document', payload),
  },
});
