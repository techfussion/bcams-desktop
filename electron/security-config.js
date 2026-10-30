/**
 * BCAMS Desktop — Security Configuration & Policies
 * 
 * Centralized security constants, webPreferences, CSP policies, Electron fuses,
 * IPC validation schemas, and navigation guards.
 * 
 * Satisfies: SR-031, SR-032, SR-036, Locked Decision L7.
 */
const path = require('path');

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
  'device:getInfo',
  'storage:isAvailable',
  'storage:encryptString',
  'storage:decryptString',
  'auth:getDeepLinkPayload',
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

