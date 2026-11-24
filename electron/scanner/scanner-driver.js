/**
 * BCAMS Unified Scanner Driver Interface Base
 * 
 * Defines standard error codes, constants, and the abstract ScannerDriver base class.
 */

const SCANNER_ERROR_CODES = {
  SUCCESS: 0,
  INIT_FAILED: -1,
  NO_DEVICE: -2,
  ALREADY_OPEN: -3,
  NOT_OPEN: -4,
  CAPTURE_TIMEOUT: -5,
  LOW_QUALITY: -8,
  DISCONNECTED: -23,
  SDK_NOT_LOADED: -24,
  DRIVER_BLOCKED: -99,
};

class BaseScannerDriver {
  constructor(name = 'BaseDriver') {
    this.name = name;
    this.listeners = new Set();
  }

  emitStatus(status) {
    for (const listener of this.listeners) {
      try {
        listener(status);
      } catch {}
    }
  }

  onStatusChange(listener) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}

module.exports = {
  SCANNER_ERROR_CODES,
  BaseScannerDriver,
};

