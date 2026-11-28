/**
 * BCAMS Desktop — Security Configuration & Policies
 * 
 * Centralized security constants, webPreferences, CSP policies, Electron fuses,
 * IPC validation schemas, asset path resolution, and navigation guards.
 */
const path = require('path');
const crypto = require('crypto');

const { DEFAULT_DEV_API_ORIGIN } = require('./config/api-origin.constants');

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

function getWebPreferences({ isPackaged = true } = {}) {
  return {
    ...WEB_PREFERENCES,
    devTools: !isPackaged,
  };
}

/**
 * Builds dynamic Content Security Policy string.
 * Connect-src derives from configuration (BCAMS_API_URL / VITE_API_URL / DEFAULT_DEV_API_ORIGIN).
 * Dev origins (localhost:3000, localhost:5173, ws://) are permitted ONLY when !isPackaged.
 * Hardcoded localhost:8000 and placeholder hosts are strictly excluded from production.
 * 
 * @param {object} options
 * @param {boolean} [options.isPackaged=true]
 * @param {string} [options.apiUrl='']
 * @returns {string} CSP policy directive string
 */
function getCspPolicy({ isPackaged = true, apiUrl = '' } = {}) {
  const connectOrigins = ["'self'"];

  if (!isPackaged) {
    connectOrigins.push('http://localhost:5173', 'ws://localhost:5173');
  }

  const effectiveApiUrl = apiUrl || (isPackaged ? process.env.BCAMS_API_URL : (process.env.BCAMS_API_URL || process.env.VITE_API_URL || DEFAULT_DEV_API_ORIGIN));
  if (effectiveApiUrl && typeof effectiveApiUrl === 'string') {
    try {
      const parsed = new URL(effectiveApiUrl);
      if (parsed.protocol === 'https:' || (!isPackaged && parsed.protocol === 'http:')) {
        const httpOrigin = `${parsed.protocol}//${parsed.host}`;
        const wsProto = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
        const wsOrigin = `${wsProto}//${parsed.host}`;

        if (!connectOrigins.includes(httpOrigin)) {
          connectOrigins.push(httpOrigin);
        }
        if (!connectOrigins.includes(wsOrigin)) {
          connectOrigins.push(wsOrigin);
        }
      }
    } catch { }
  }

  return [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    `connect-src ${connectOrigins.join(' ')}`,
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ') + ';';
}

// Authoritative default CSP policy export
const CSP_POLICY = getCspPolicy({ isPackaged: false, apiUrl: DEFAULT_DEV_API_ORIGIN });

/**
 * Authoritative Electron Production Fuses definition.
 * Consumed by both tests and scripts/set-fuses.js (afterPack hook).
 */
const AUTHORITATIVE_FUSES = {
  runAsNode: false,
  enableCookieEncryption: true,
  enableNodeOptionsEnvironmentVariable: false,
  enableNodeCliInspectArguments: false,
  enableEmbeddedAsarIntegrityValidation: true,
  onlyLoadAppFromAsar: true,
  grantFileProtocolExtraPrivileges: false,
};

const ELECTRON_FUSES_CONFIG = AUTHORITATIVE_FUSES;

/**
 * Authoritative IPC Allowlist.
 * Notice: storage:isAvailable, storage:encryptString, and storage:decryptString
 * are strictly REMOVED. SafeStorageWrapper is main-process-only.
 */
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
  'auth:getDeepLinkPayload',
  'auth:storeTokens',
  'auth:setAccessToken',
  'auth:getAccessToken',
  'auth:refreshToken',
  'auth:clearTokens',
  'auth:hasSession',
  'auth:sessionUnlock',
  'auth:getLeaseStatus',
  'db:getOutboxStatus',
  'db:getReferenceData',
  'db:verifyOfflineCredentials',
  'db:getDiagnostics',
  'db:exportUnsyncedEvents',
  'db:wipeAndReset',
  'device:getStatus',
  'device:enroll',
  'device:pollStatus',
  'device:resetRegistration',
  'device:reportUnknown',
  'device:signRequest',
  'device:signEvent',
  'kiosk:enter',
  'kiosk:exit',
  'gate:clock',
  'gate:getTerminalState',
  'clipboard:writeText',
  'print:document',
]);

/**
 * Three explicit channel classes:
 * - PUBLIC: no session, no device
 * - USER: valid user session, no device
 * - DEVICE_CAPABILITY: active enrolled device of the right type
 */
const CHANNEL_CLASSES = Object.freeze({
  PUBLIC: 'public',
  USER: 'user',
  DEVICE_CAPABILITY: 'device-capability',
});

const IPC_CHANNEL_CLASSES = Object.freeze({
  // Public channels (no session, no device required)
  'app:getVersion': CHANNEL_CLASSES.PUBLIC,
  'app:getPlatform': CHANNEL_CLASSES.PUBLIC,
  'app:getSystemTime': CHANNEL_CLASSES.PUBLIC,
  'window:minimize': CHANNEL_CLASSES.PUBLIC,
  'window:maximize': CHANNEL_CLASSES.PUBLIC,
  'window:close': CHANNEL_CLASSES.PUBLIC,
  'device:getInfo': CHANNEL_CLASSES.PUBLIC,
  'device:getStatus': CHANNEL_CLASSES.PUBLIC,
  'device:enroll': CHANNEL_CLASSES.PUBLIC,
  'device:pollStatus': CHANNEL_CLASSES.PUBLIC,
  'device:resetRegistration': CHANNEL_CLASSES.PUBLIC,
  'device:reportUnknown': CHANNEL_CLASSES.PUBLIC,
  'db:wipeAndReset': CHANNEL_CLASSES.PUBLIC,
  'auth:getDeepLinkPayload': CHANNEL_CLASSES.PUBLIC,
  'auth:storeTokens': CHANNEL_CLASSES.PUBLIC,
  'auth:getAccessToken': CHANNEL_CLASSES.PUBLIC,
  'auth:hasSession': CHANNEL_CLASSES.PUBLIC,
  'auth:getLeaseStatus': CHANNEL_CLASSES.PUBLIC,
  'clipboard:writeText': CHANNEL_CLASSES.PUBLIC,
  'print:document': CHANNEL_CLASSES.PUBLIC,

  // User channels (valid user session, no device required)
  'auth:setAccessToken': CHANNEL_CLASSES.USER,
  'auth:refreshToken': CHANNEL_CLASSES.USER,
  'auth:clearTokens': CHANNEL_CLASSES.USER,
  'auth:sessionUnlock': CHANNEL_CLASSES.USER,
  'db:getReferenceData': CHANNEL_CLASSES.USER,
  'db:verifyOfflineCredentials': CHANNEL_CLASSES.USER,
  'db:getDiagnostics': CHANNEL_CLASSES.USER,
  'db:exportUnsyncedEvents': CHANNEL_CLASSES.USER,

  // Device-capability channels (active enrolled device of the right type)
  'device:signRequest': CHANNEL_CLASSES.DEVICE_CAPABILITY,
  'device:signEvent': CHANNEL_CLASSES.DEVICE_CAPABILITY,
  'scanner:getStatus': CHANNEL_CLASSES.DEVICE_CAPABILITY,
  'scanner:connect': CHANNEL_CLASSES.DEVICE_CAPABILITY,
  'scanner:disconnect': CHANNEL_CLASSES.DEVICE_CAPABILITY,
  'scanner:setTransport': CHANNEL_CLASSES.DEVICE_CAPABILITY,
  'scanner:startCapture': CHANNEL_CLASSES.DEVICE_CAPABILITY,
  'scanner:cancelCapture': CHANNEL_CLASSES.DEVICE_CAPABILITY,
  'scanner:enroll': CHANNEL_CLASSES.DEVICE_CAPABILITY,
  'scanner:loadTemplates': CHANNEL_CLASSES.DEVICE_CAPABILITY,
  'scanner:identify': CHANNEL_CLASSES.DEVICE_CAPABILITY,
  'scanner:clear': CHANNEL_CLASSES.DEVICE_CAPABILITY,
  'scanner:configure': CHANNEL_CLASSES.DEVICE_CAPABILITY,
  'gate:clock': CHANNEL_CLASSES.DEVICE_CAPABILITY,
  'gate:getTerminalState': CHANNEL_CLASSES.DEVICE_CAPABILITY,
  'kiosk:enter': CHANNEL_CLASSES.DEVICE_CAPABILITY,
  'kiosk:exit': CHANNEL_CLASSES.DEVICE_CAPABILITY,
  'db:getOutboxStatus': CHANNEL_CLASSES.DEVICE_CAPABILITY,
});

/**
 * Returns the declared channel class for a given channel name, or null.
 * @param {string} channel
 * @returns {string|null}
 */
function getChannelClass(channel) {
  return IPC_CHANNEL_CLASSES[channel] || null;
}

/**
 * Asserts that all provided channels have an explicit class declaration.
 * Throws CHANNEL_CLASS_UNDEFINED if any channel lacks a class.
 * @param {Iterable<string>} [channels]
 */
function assertAllChannelsClassified(channels = ALLOWED_IPC_CHANNELS) {
  for (const ch of channels) {
    const cls = getChannelClass(ch);
    if (!cls || (cls !== CHANNEL_CLASSES.PUBLIC && cls !== CHANNEL_CLASSES.USER && cls !== CHANNEL_CLASSES.DEVICE_CAPABILITY)) {
      throw new Error(`CHANNEL_CLASS_UNDEFINED: Channel '${ch}' lacks an explicit channel security class.`);
    }
  }
}

const VALID_TRANSPORTS = new Set(['usb', 'bluetooth', 'none']);

/**
 * No-payload schema that strictly rejects extra arguments.
 */
const NO_PAYLOAD_SCHEMA = {
  validate: (args) => {
    if (args && args.length > 0 && args.some((arg) => arg !== undefined)) {
      return {
        valid: false,
        error: 'Channel expects no payload; extra arguments rejected.',
      };
    }
    return { valid: true, data: {} };
  },
};

const IPC_SCHEMAS = {
  // App & System (no payload)
  'app:getVersion': NO_PAYLOAD_SCHEMA,
  'app:getPlatform': NO_PAYLOAD_SCHEMA,
  'app:getSystemTime': NO_PAYLOAD_SCHEMA,

  // Window Controls (no payload)
  'window:minimize': NO_PAYLOAD_SCHEMA,
  'window:maximize': NO_PAYLOAD_SCHEMA,
  'window:close': NO_PAYLOAD_SCHEMA,

  // Scanner Hardware
  'scanner:getStatus': NO_PAYLOAD_SCHEMA,
  'scanner:disconnect': NO_PAYLOAD_SCHEMA,
  'scanner:cancelCapture': NO_PAYLOAD_SCHEMA,
  'scanner:clear': NO_PAYLOAD_SCHEMA,

  'scanner:connect': {
    validate: (args) => {
      const transport = args && args[0] !== undefined ? args[0] : 'usb';
      if (typeof transport !== 'string' || !VALID_TRANSPORTS.has(transport)) {
        return { valid: false, error: 'Invalid transport for scanner:connect. Must be usb, bluetooth, or none.' };
      }
      if (args && args.length > 1) {
        return { valid: false, error: 'Unexpected extra arguments for scanner:connect.' };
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
      if (args && args.length > 1) {
        return { valid: false, error: 'Unexpected extra arguments for scanner:setTransport.' };
      }
      return { valid: true, data: { transport } };
    },
  },
  'scanner:startCapture': {
    validate: (args) => {
      const opts = args && args[0] ? args[0] : {};
      if (typeof opts !== 'object' || opts === null || Array.isArray(opts)) {
        return { valid: false, error: 'Invalid options for scanner:startCapture' };
      }
      if (Object.prototype.hasOwnProperty.call(opts, 'studentPersonId')) {
        return { valid: false, error: 'Unauthorized field studentPersonId for scanner:startCapture.' };
      }
      if (args && args.length > 1) {
        return { valid: false, error: 'Unexpected extra arguments for scanner:startCapture.' };
      }
      return { valid: true, data: opts };
    },
  },
  'scanner:enroll': {
    validate: (args) => {
      const opts = args && args[0] ? args[0] : {};
      if (typeof opts !== 'object' || opts === null || Array.isArray(opts)) {
        return { valid: false, error: 'Invalid options for scanner:enroll' };
      }
      if (args && args.length > 1) {
        return { valid: false, error: 'Unexpected extra arguments for scanner:enroll.' };
      }
      return { valid: true, data: opts };
    },
  },
  'scanner:loadTemplates': {
    validate: (args) => {
      const payload = args && args[0] ? args[0] : {};
      if (typeof payload !== 'object' || payload === null) {
        return { valid: false, error: 'Invalid payload for scanner:loadTemplates: must be object or array' };
      }
      if (args && args.length > 1) {
        return { valid: false, error: 'Unexpected extra arguments for scanner:loadTemplates.' };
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
  'scanner:configure': {
    validate: (args) => {
      const config = args && args[0] ? args[0] : {};
      if (typeof config !== 'object' || config === null || Array.isArray(config)) {
        return { valid: false, error: 'Invalid config for scanner:configure: must be object' };
      }
      if (args && args.length > 1) {
        return { valid: false, error: 'Unexpected extra arguments for scanner:configure.' };
      }
      return { valid: true, data: config };
    },
  },

  // Device Telemetry (no payload)
  'device:getInfo': NO_PAYLOAD_SCHEMA,

  // Authentication & Session Management
  'auth:getDeepLinkPayload': NO_PAYLOAD_SCHEMA,
  'auth:getAccessToken': NO_PAYLOAD_SCHEMA,
  'auth:refreshToken': NO_PAYLOAD_SCHEMA,
  'auth:clearTokens': NO_PAYLOAD_SCHEMA,
  'auth:hasSession': NO_PAYLOAD_SCHEMA,
  'auth:getLeaseStatus': NO_PAYLOAD_SCHEMA,

  'auth:sessionUnlock': {
    validate: (args) => {
      const password = args && args[0];
      if (typeof password !== 'string' || password.length === 0) {
        return { valid: false, error: 'Password must be a non-empty string.' };
      }
      if (args && args.length > 1) {
        return { valid: false, error: 'Unexpected extra arguments for auth:sessionUnlock.' };
      }
      return { valid: true, data: { password } };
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
      if (args && args.length > 2) {
        return { valid: false, error: 'Unexpected extra arguments for auth:storeTokens.' };
      }
      return { valid: true, data: { accessToken, refreshToken } };
    },
  },

  'auth:setAccessToken': {
    validate: (args) => {
      const accessToken = args && args[0];
      if (typeof accessToken !== 'string' || accessToken.length === 0) {
        return { valid: false, error: 'Invalid accessToken: must be non-empty string.' };
      }
      if (args && args.length > 1) {
        return { valid: false, error: 'Unexpected extra arguments for auth:setAccessToken.' };
      }
      return { valid: true, data: { accessToken } };
    },
  },

  // Encrypted Database Repositories
  'db:getOutboxStatus': NO_PAYLOAD_SCHEMA,

  'db:getReferenceData': {
    validate: (args) => {
      const collection = args && args[0];
      if (typeof collection !== 'string' || collection.length === 0 || collection.length > 50) {
        return { valid: false, error: 'Invalid collection: must be non-empty string under 50 chars.' };
      }
      const itemId = args[1] !== undefined ? String(args[1]) : undefined;
      if (args && args.length > 2) {
        return { valid: false, error: 'Unexpected extra arguments for db:getReferenceData.' };
      }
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
      if (args && args.length > 2) {
        return { valid: false, error: 'Unexpected extra arguments for db:verifyOfflineCredentials.' };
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
      if (args && args.length > 1) {
        return { valid: false, error: 'Unexpected extra arguments for db:getDiagnostics.' };
      }
      return { valid: true, data: { limit } };
    },
  },
  'db:exportUnsyncedEvents': {
    validate: (args) => {
      let passkey;
      let stepUpToken;
      let adminPin;
      let exportPath;

      if (args && typeof args[0] === 'object' && args[0] !== null) {
        passkey = args[0].passkey;
        stepUpToken = args[0].stepUpToken;
        adminPin = args[0].adminPin;
        exportPath = args[0].exportPath;
        if (args.length > 1) {
          return { valid: false, error: 'Unexpected extra arguments for db:exportUnsyncedEvents.' };
        }
      } else {
        passkey = args && args[0];
        if (args && args[1] && typeof args[1] === 'object') {
          stepUpToken = args[1].stepUpToken;
          adminPin = args[1].adminPin;
          exportPath = args[1].exportPath;
          if (args.length > 2) {
            return { valid: false, error: 'Unexpected extra arguments for db:exportUnsyncedEvents.' };
          }
        } else if (args && args[1] !== undefined) {
          exportPath = String(args[1]);
          if (args && args[2] && typeof args[2] === 'object') {
            stepUpToken = args[2].stepUpToken;
            adminPin = args[2].adminPin;
            if (args.length > 3) {
              return { valid: false, error: 'Unexpected extra arguments for db:exportUnsyncedEvents.' };
            }
          } else if (args.length > 2) {
            return { valid: false, error: 'Unexpected extra arguments for db:exportUnsyncedEvents.' };
          }
        }
      }

      if (typeof passkey !== 'string' || passkey.length < 8 || passkey.length > 256) {
        return { valid: false, error: 'Invalid passkey: must be string between 8 and 256 characters.' };
      }
      return { valid: true, data: { passkey, exportPath, stepUpToken, adminPin } };
    },
  },

  // Device Identity & Mode Management
  'device:getStatus': NO_PAYLOAD_SCHEMA,
  'device:pollStatus': NO_PAYLOAD_SCHEMA,
  'device:resetRegistration': NO_PAYLOAD_SCHEMA,
  'db:wipeAndReset': {
    validate: (args) => {
      const payload = args && args[0];
      const confirmation = typeof payload === 'object' && payload !== null ? payload.confirmation : payload;
      if (confirmation !== 'RESET DATABASE') {
        return {
          valid: false,
          error: 'Explicit confirmation text "RESET DATABASE" is required to wipe and reset local database.',
        };
      }
      if (args && args.length > 1) {
        return { valid: false, error: 'Unexpected extra arguments for db:wipeAndReset.' };
      }
      return { valid: true, data: { confirmation } };
    },
  },

  'device:enroll': {
    validate: (args) => {
      const enrollmentCode = args && args[0];
      if (typeof enrollmentCode !== 'string' || enrollmentCode.trim().length === 0) {
        return { valid: false, error: 'Invalid enrollmentCode: must be non-empty string.' };
      }
      const scannerSerial = args[1] !== undefined ? String(args[1]) : undefined;
      if (args && args.length > 2) {
        return { valid: false, error: 'Unexpected extra arguments for device:enroll.' };
      }
      return { valid: true, data: { enrollmentCode, scannerSerial } };
    },
  },
  'device:reportUnknown': {
    validate: (args) => {
      const payload = args && args[0];
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        return { valid: false, error: 'Invalid payload for device:reportUnknown: must be object.' };
      }
      if (payload.code !== 'DEVICE_NOT_FOUND') {
        return { valid: false, error: 'Only confirmed DEVICE_NOT_FOUND errors may report device unknown state.' };
      }
      return {
        valid: true,
        data: {
          code: 'DEVICE_NOT_FOUND',
          message: typeof payload.message === 'string' ? payload.message : undefined,
        },
      };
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
  'device:signEvent': {
    validate: (args) => {
      const payload = args && args[0];
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        return { valid: false, error: 'Invalid event payload for device:signEvent: must be object.' };
      }
      if (!payload.eventId || !payload.eventType || !payload.probeHash) {
        return { valid: false, error: 'Missing required fields (eventId, eventType, probeHash) for device:signEvent.' };
      }
      if (args && args.length > 1) {
        return { valid: false, error: 'Unexpected extra arguments for device:signEvent.' };
      }
      return { valid: true, data: payload };
    },
  },

  // Kiosk & Gate
  'kiosk:enter': NO_PAYLOAD_SCHEMA,
  'kiosk:exit': {
    validate: (args) => {
      const adminPin = args && args[0];
      if (typeof adminPin !== 'string' || adminPin.trim().length === 0) {
        return { valid: false, error: 'Invalid adminPin: must be non-empty string.' };
      }
      if (args && args.length > 1) {
        return { valid: false, error: 'Unexpected extra arguments for kiosk:exit.' };
      }
      return { valid: true, data: { adminPin } };
    },
  },
  'gate:clock': {
    validate: (args) => {
      const payload = args && args[0];
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        return { valid: false, error: 'Invalid payload for gate:clock: must be object.' };
      }
      if (Object.prototype.hasOwnProperty.call(payload, 'personId')) {
        return { valid: false, error: 'Unauthorized field personId for gate:clock.' };
      }
      if (args && args.length > 1) {
        return { valid: false, error: 'Unexpected extra arguments for gate:clock.' };
      }
      return { valid: true, data: { payload } };
    },
  },
  'gate:getTerminalState': NO_PAYLOAD_SCHEMA,

  // Clipboard
  'clipboard:writeText': {
    validate: (args) => {
      const text = args && args[0];
      if (typeof text !== 'string') {
        return { valid: false, error: 'Invalid clipboard text: must be string.' };
      }
      if (text.length > 50000) {
        return { valid: false, error: 'Clipboard text exceeds maximum allowable size (50,000 characters).' };
      }
      return { valid: true, data: text };
    },
  },

  // Print
  'print:document': {
    validate: (args) => {
      if (!args || args.length === 0 || args[0] === undefined) {
        return { valid: true, data: {} };
      }
      const payload = args[0];
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        return { valid: false, error: 'Invalid payload for print:document: must be an object.' };
      }
      if (args.length > 1) {
        return { valid: false, error: 'Unexpected extra arguments for print:document.' };
      }
      if (payload.html !== undefined && typeof payload.html !== 'string') {
        return { valid: false, error: 'Invalid print html: must be string.' };
      }
      if (payload.pdfBase64 !== undefined && typeof payload.pdfBase64 !== 'string') {
        return { valid: false, error: 'Invalid print pdfBase64: must be string.' };
      }
      if (payload.title !== undefined && typeof payload.title !== 'string') {
        return { valid: false, error: 'Invalid print title: must be string.' };
      }
      if (
        (payload.html && payload.html.length > 10 * 1024 * 1024) ||
        (payload.pdfBase64 && payload.pdfBase64.length > 15 * 1024 * 1024)
      ) {
        return { valid: false, error: 'Print document exceeds maximum allowable size.' };
      }
      return { valid: true, data: payload };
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
  if (!schema || typeof schema.validate !== 'function') {
    return { valid: false, error: `Missing validation schema for registered channel: ${channel}` };
  }

  return schema.validate(args);
}

function isNavigationAllowed(url) {
  if (!url || typeof url !== 'string') return false;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'app:' && parsed.hostname === 'app') {
      return true;
    }
    if (parsed.protocol === 'http:' && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') && parsed.port === '5173') {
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
    // Disallow userinfo (e.g. https://attacker.com@legit.com or https://user:pass@bcams.institution.edu)
    if (parsed.username || parsed.password) {
      return false;
    }
    return ALLOWED_EXTERNAL_DOMAINS.has(parsed.hostname);
  } catch {
    return false;
  }
}

/**
 * Resolves an app:// resource URL to a normalized, verified filesystem path
 * within distDir, preventing directory traversal and non-app host execution.
 * 
 * @param {string} requestUrl
 * @param {string} distDir
 * @returns {string | null} Safe filesystem path or null if forbidden/invalid
 */
function resolveAppAssetPath(requestUrl, distDir) {
  if (!requestUrl || typeof requestUrl !== 'string') return null;
  if (!distDir || typeof distDir !== 'string') return null;

  // Immediate raw check for directory traversal tokens in the raw URL
  if (requestUrl.includes('..') || /%2e/i.test(requestUrl)) {
    return null;
  }

  try {
    const url = new URL(requestUrl);
    // Protocol and hostname check: must be app://app
    if (url.protocol !== 'app:' || url.hostname !== 'app') {
      return null;
    }

    // Double slash / absolute path attempts
    if (url.pathname.startsWith('//') || url.pathname.includes('//')) {
      return null;
    }

    let decodedPath = url.pathname;
    // Repeated decoding to eliminate nested/double percent encodings (%252e%252e -> %2e%2e -> ..)
    let prev = '';
    let iterations = 0;
    while (decodedPath !== prev && iterations < 5) {
      prev = decodedPath;
      decodedPath = decodeURIComponent(decodedPath);
      iterations++;
    }

    // Null byte injection check
    if (decodedPath.includes('\0')) return null;

    // Reject explicit .. or drive prefixes or colons
    if (decodedPath.includes('..') || /^\/?[a-zA-Z]:/.test(decodedPath) || decodedPath.includes(':')) {
      return null;
    }

    if (decodedPath === '/' || !decodedPath) {
      decodedPath = '/index.html';
    }

    const normalized = path.normalize(decodedPath).replace(/^[/\\]+/, '');
    const absoluteDist = path.resolve(distDir);
    const targetPath = path.resolve(absoluteDist, normalized);

    if (!targetPath.startsWith(absoluteDist + path.sep) && targetPath !== absoluteDist) {
      return null;
    }

    return targetPath;
  } catch {
    return null;
  }
}

module.exports = {
  APP_CUSTOM_SCHEME,
  TRUSTED_APP_ORIGINS,
  ALLOWED_EXTERNAL_DOMAINS,
  WEB_PREFERENCES,
  getWebPreferences,
  CSP_POLICY,
  getCspPolicy,
  AUTHORITATIVE_FUSES,
  ELECTRON_FUSES_CONFIG,
  ALLOWED_IPC_CHANNELS,
  CHANNEL_CLASSES,
  IPC_CHANNEL_CLASSES,
  getChannelClass,
  assertAllChannelsClassified,
  IPC_SCHEMAS,
  NO_PAYLOAD_SCHEMA,
  validateIpcSender,
  validateIpcPayload,
  isNavigationAllowed,
  shouldAllowWindowOpen,
  resolveAppAssetPath,
};
