/**
 * BCAMS Desktop — Secure IPC Dispatcher & Guard
 * 
 * Enforces channel allowlisting, sender origin verification, payload schema
 * validation, and redacted error handling for all Electron IPC handlers.
 * 
 * Satisfies: SR-032, SR-036, Locked Decision L7.
 */

const {
  ALLOWED_IPC_CHANNELS,
  validateIpcSender,
  validateIpcPayload,
  getChannelClass,
} = require('./security-config');
const { createRedactingLogger, redactSensitiveData } = require('./logger');

const defaultLogger = createRedactingLogger();

let globalDeviceManager = null;

/**
 * Registers the active DeviceManager instance for main process mode boundary enforcement.
 * @param {object} manager
 */
function setDeviceManager(manager) {
  globalDeviceManager = manager;
}

/**
 * Registers an IPC handle with comprehensive origin and schema verification.
 * 
 * @param {import('electron').IpcMain} ipcMain
 * @param {string} channel
 * @param {(event: import('electron').IpcMainInvokeEvent, validatedData: any) => Promise<any> | any} handler
 * @param {object} [logger]
 */
function registerSecureIpcHandler(ipcMain, channel, handler, logger = defaultLogger) {
  if (!ALLOWED_IPC_CHANNELS.has(channel)) {
    throw new Error(`Cannot register unallowlisted IPC channel: ${channel}`);
  }

  const channelClass = getChannelClass(channel);
  if (!channelClass) {
    throw new Error(`CHANNEL_CLASS_UNDEFINED: Channel '${channel}' lacks an explicit channel security class.`);
  }

  ipcMain.handle(channel, async (event, ...args) => {
    // 1. Sender Origin Verification
    const senderUrl = event.senderFrame?.url || (event.sender && event.sender.getURL ? event.sender.getURL() : '');
    if (!validateIpcSender(senderUrl)) {
      logger.warn(`IPC Access Denied on channel '${channel}' from untrusted origin: ${senderUrl}`);
      throw new Error(`Forbidden: untrusted sender frame origin`);
    }

    // 2. Payload Schema Validation
    const validation = validateIpcPayload(channel, args);
    if (!validation.valid) {
      logger.warn(`IPC Schema Violation on channel '${channel}': ${validation.error}`);
      throw new Error(`Bad Request: ${validation.error}`);
    }

    // 2b. Device Mode & Active Status Boundary Enforcement (Locked Decisions L3, L4)
    if (globalDeviceManager && typeof globalDeviceManager.assertChannelAllowed === 'function') {
      try {
        globalDeviceManager.assertChannelAllowed(channel);
      } catch (modeErr) {
        logger.warn(`IPC Mode Violation on channel '${channel}': ${modeErr.message}`);
        throw modeErr;
      }
    }

    // 3. Execution & Sanitized Error Logging
    try {
      return await handler(event, validation.data);
    } catch (err) {
      const rawMessage = err instanceof Error ? err.message : String(err);
      const sanitizedMessage = redactSensitiveData(rawMessage);
      logger.error(`IPC Execution Error on channel '${channel}': ${sanitizedMessage}`);
      const sanitizedErr = new Error(sanitizedMessage);
      if (err instanceof ReferenceError || err.name === 'ReferenceError' || /is not defined/.test(rawMessage)) {
        sanitizedErr.name = 'ReferenceError';
      }
      throw sanitizedErr;
    }
  });
}

module.exports = {
  registerSecureIpcHandler,
  setDeviceManager,
};

