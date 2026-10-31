/**
 * BCAMS Desktop — Security Configuration & Policies
 * 
 * Centralized security constants, webPreferences, CSP policies, Electron fuses,
 * IPC validation schemas, and navigation guards.
 * 
 * Satisfies: SR-031, SR-032, SR-036, Locked Decision L7.
 */
const path = require('path');
const crypto = require('crypto');

const APP_CUSTOM_SCHEME = 'app';

const TRUSTED_APP_ORIGINS = new Set([
  'app://app',
  'http://localhost:5173',
]);

const ALLOWED_EXTERNAL_DOMAINS = new Set([
  'bcams.institution.edu',
  'help.bcams.institution.edu',
  'support.institution.edu',
]);

const WEB_PREFERENCES = {
  preload: path.join(__dirname, 'preload.js'),
  contextIsolation: true,
  nodeIntegration: false,
  sandbox: true,
  webSecurity: true,
  allowRunningInsecureContent: false,
};

const CSP_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self' http://localhost:8000 https://api.bcams.institution.edu",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ') + ';';

const ELECTRON_FUSES_CONFIG = {
  runAsNode: false,
  enableNodeOptionsEnvironmentVariable: false,
  enableNodeCliInspectArguments: false,
  enableEmbeddedAsarIntegrityValidation: true,
  onlyLoadAppFromAsar: true,
  enableCookieEncryption: true,
};

const ALLOWED_IPC_CHANNELS = new Set([
  'app:getVersion',
  'app:getPlatform',
  'app:getSystemTime',
  'window:minimize',
  'window:maximize',
  'window:close',
  'scanner:getStatus',
  'scanner:connect',
  'scanner:disconnect',
  'scanner:setTransport',
  'scanner:startCapture',
  'scanner:cancelCapture',
  'scanner:enroll',
  'scanner:loadTemplates',
  'scanner:identify',
  'scanner:clear',
  'scanner:configure',
  'device:getInfo',
  'storage:isAvailable',
  'storage:encryptString',
  'storage:decryptString',
  'auth:getDeepLinkPayload',
  'auth:storeTokens',
  'auth:getAccessToken',
  'auth:refreshToken',
  'auth:clearTokens',
  'auth:hasSession',
  'db:getOutboxStatus',
  'db:getReferenceData',
  'db:verifyOfflineCredentials',
  'db:getDiagnostics',
  'db:exportUnsyncedEvents',
  'device:getStatus',
  'device:enroll',
  'device:pollStatus',
  'device:signRequest',
  'device:wipe',
  'kiosk:exit',
  'gate:clock',
  'gate:getTerminalState',
]);

const VALID_TRANSPORTS = new Set(['usb', 'bluetooth', 'none']);

const IPC_SCHEMAS = {
  'scanner:connect': {
    validate: (args) => {
      const transport = args && args[0] !== undefined ? args[0] : 'usb';
      if (typeof transport !== 'string' || !VALID_TRANSPORTS.has(transport)) {
        return { valid: false, error: 'Invalid transport for scanner:connect. Must be usb, bluetooth, or none.' };
      }
      return { valid: true, data: { transport } };
    },
  },
  'scanner:setTransport': {
    validate: (args) => {
      const transport = args && args[0];
      if (typeof transport !== 'string' || !VALID_TRANSPORTS.has(transport)) {
        return { valid: false, error: 'Invalid transport for scanner:setTransport. Must be usb, bluetooth, or none.' };
      }
      return { valid: true, data: { transport } };
    },
  },
  'scanner:startCapture': {
    validate: (args) => {
      const opts = args && args[0] ? args[0] : {};
      if (typeof opts !== 'object') {
        return { valid: false, error: 'Invalid options for scanner:startCapture' };
      }
      return { valid: true, data: opts };
    },
  },
  'scanner:enroll': {
    validate: (args) => {
      const opts = args && args[0] ? args[0] : {};
      if (typeof opts !== 'object') {
        return { valid: false, error: 'Invalid options for scanner:enroll' };
      }
      return { valid: true, data: opts };
    },
  },
  'scanner:loadTemplates': {
    validate: (args) => {
      const payload = args && args[0] ? args[0] : {};
      if (typeof payload !== 'object') {
        return { valid: false, error: 'Invalid payload for scanner:loadTemplates: must be object or array' };
      }
      return { valid: true, data: payload };
    },
  },
  'scanner:identify': {
    validate: (args) => {
      let probeMinutiae = '';
      let threshold;
      if (args && typeof args[0] === 'object' && args[0] !== null) {
        probeMinutiae = args[0].probeMinutiae;
        threshold = args[0].threshold;
      } else if (args && typeof args[0] === 'string') {
        probeMinutiae = args[0];
        threshold = typeof args[1] === 'number' ? args[1] : undefined;
      }
      if (!probeMinutiae || typeof probeMinutiae !== 'string') {
        return { valid: false, error: 'Invalid probeMinutiae for scanner:identify: must be non-empty string' };
      }
      return { valid: true, data: { probeMinutiae, threshold } };
    },
  },
  'scanner:clear': {
    validate: () => ({ valid: true, data: {} }),
  },
  'scanner:configure': {
    validate: (args) => {
      const config = args && args[0] ? args[0] : {};
      if (typeof config !== 'object') {
        return { valid: false, error: 'Invalid config for scanner:configure: must be object' };
      }
      return { valid: true, data: config };
    },
  },
  'storage:encryptString': {
    validate: (args) => {
      const plaintext = args && args[0];
      if (typeof plaintext !== 'string' || plaintext.length === 0) {
        return { valid: false, error: 'Invalid plaintext: must be non-empty string.' };
      }
      return { valid: true, data: { plaintext } };
    },
  },
  'storage:decryptString': {
    validate: (args) => {
      const ciphertextHex = args && args[0];
      if (typeof ciphertextHex !== 'string' || ciphertextHex.length === 0 || !/^[0-9a-fA-F]+$/.test(ciphertextHex) || ciphertextHex.length % 2 !== 0) {
        return { valid: false, error: 'Invalid ciphertextHex: must be non-empty even-length hexadecimal string.' };
      }
      return { valid: true, data: { ciphertextHex } };
    },
  },
  'auth:storeTokens': {
    validate: (args) => {
      const accessToken = args && args[0];
      const refreshToken = args && args[1];
      if (typeof accessToken !== 'string' || accessToken.length === 0) {
        return { valid: false, error: 'Invalid accessToken: must be non-empty string.' };
      }
      if (typeof refreshToken !== 'string' || refreshToken.length === 0) {
        return { valid: false, error: 'Invalid refreshToken: must be non-empty string.' };
      }
      return { valid: true, data: { accessToken, refreshToken } };
    },
  },
  'db:getReferenceData': {
    validate: (args) => {
      const collection = args && args[0];
      if (typeof collection !== 'string' || collection.length === 0 || collection.length > 50) {
        return { valid: false, error: 'Invalid collection: must be non-empty string under 50 chars.' };
      }
      const itemId = args[1] !== undefined ? String(args[1]) : undefined;
      return { valid: true, data: { collection, itemId } };
    },
  },
  'db:verifyOfflineCredentials': {
    validate: (args) => {
      const username = args && args[0];
      const password = args && args[1];
      if (typeof username !== 'string' || username.length === 0 || username.length > 100) {
        return { valid: false, error: 'Invalid username: must be 1-100 characters.' };
      }
      if (typeof password !== 'string' || password.length === 0 || password.length > 256) {
        return { valid: false, error: 'Invalid password: must be 1-256 characters.' };
      }
      return { valid: true, data: { username, password } };
    },
  },
  'db:getDiagnostics': {
    validate: (args) => {
      const limit = args && args[0] !== undefined ? Number(args[0]) : 50;
      if (isNaN(limit) || limit < 1 || limit > 500) {
        return { valid: false, error: 'Invalid limit: must be integer between 1 and 500.' };
      }
      return { valid: true, data: { limit } };
    },
  },
  'db:exportUnsyncedEvents': {
    validate: (args) => {
      const passkey = args && args[0];
      if (typeof passkey !== 'string' || passkey.length < 8 || passkey.length > 256) {
        return { valid: false, error: 'Invalid passkey: must be string between 8 and 256 characters.' };
      }
      const exportPath = args && args[1] !== undefined ? String(args[1]) : undefined;
      return { valid: true, data: { passkey, exportPath } };
    },
  },
  'device:enroll': {
    validate: (args) => {
      const enrollmentCode = args && args[0];
      if (typeof enrollmentCode !== 'string' || enrollmentCode.trim().length === 0) {
        return { valid: false, error: 'Invalid enrollmentCode: must be non-empty string.' };
      }
      const scannerSerial = args[1] !== undefined ? String(args[1]) : undefined;
      return { valid: true, data: { enrollmentCode, scannerSerial } };
    },
  },
  'device:signRequest': {
    validate: (args) => {
      const method = args && args[0];
      const pathUrl = args && args[1];
      if (typeof method !== 'string' || typeof pathUrl !== 'string') {
        return { valid: false, error: 'Invalid method or path for device:signRequest.' };
      }
      const body = args[2];
      const timestamp = args[3] !== undefined ? String(args[3]) : new Date().toISOString();
      const nonce = args[4] !== undefined ? String(args[4]) : crypto.randomBytes(16).toString('hex');
      return { valid: true, data: { method, path: pathUrl, body, timestamp, nonce } };
    },
  },
  'kiosk:exit': {
    validate: (args) => {
      const adminPin = args && args[0];
      if (typeof adminPin !== 'string' || adminPin.trim().length === 0) {
        return { valid: false, error: 'Invalid adminPin: must be non-empty string.' };
      }
      return { valid: true, data: { adminPin } };
    },
  },
  'gate:clock': {
    validate: (args) => {
      const payload = args && args[0];
      if (!payload || typeof payload !== 'object') {
        return { valid: false, error: 'Invalid payload for gate:clock: must be object.' };
      }
      return { valid: true, data: { payload } };
    },
  },
};

function validateIpcSender(senderUrl) {
  if (!senderUrl || typeof senderUrl !== 'string') return false;
  try {
    const parsed = new URL(senderUrl);
    const origin = `${parsed.protocol}//${parsed.host}`;
    return TRUSTED_APP_ORIGINS.has(origin);
  } catch {
    return false;
  }
}

function validateIpcPayload(channel, args = []) {
  if (!ALLOWED_IPC_CHANNELS.has(channel)) {
    return { valid: false, error: `Unauthorized IPC channel: ${channel}` };
  }

  const schema = IPC_SCHEMAS[channel];
  if (schema) {
    return schema.validate(args);
  }

  return { valid: true, data: {} };
}

function isNavigationAllowed(url) {
  if (!url || typeof url !== 'string') return false;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'app:' && parsed.hostname === 'app') {
      return true;
    }
    if (parsed.protocol === 'http:' && parsed.hostname === 'localhost' && parsed.port === '5173') {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function shouldAllowWindowOpen(url) {
  if (!url || typeof url !== 'string') return false;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') {
      return false;
    }
    return ALLOWED_EXTERNAL_DOMAINS.has(parsed.hostname);
  } catch {
    return false;
  }
}

module.exports = {
  APP_CUSTOM_SCHEME,
  TRUSTED_APP_ORIGINS,
  ALLOWED_EXTERNAL_DOMAINS,
  WEB_PREFERENCES,
  CSP_POLICY,
  ELECTRON_FUSES_CONFIG,
  ALLOWED_IPC_CHANNELS,
  IPC_SCHEMAS,
  validateIpcSender,
  validateIpcPayload,
  isNavigationAllowed,
  shouldAllowWindowOpen,
};

