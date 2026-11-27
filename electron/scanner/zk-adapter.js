/**
 * BCAMS ZKTeco Scanner Adapter (Hardware Adapter)
 * 
 * Manages native ZKTeco scanner hardware (ZK9500, SLK20R, Live20R) over USB and Bluetooth.
 * Offloads all blocking native calls to a Node.js Worker Thread off the main event loop.
 * 
 * Satisfies:
 * - Locked Decision L14 (ZKTeco scanner behind port with generalized transports)
 * - Requirement 2 (Worker thread offload, hot-plug, mid-capture disconnect, timeouts, transport selection)
 * - Requirement 6 (If physical hardware is missing, mark Blocked and report human requirements)
 */

const { Worker } = require('worker_threads');
const path = require('path');
const fs = require('fs');

class ZkAdapter {
  constructor(options = {}) {
    this.workerPath = options.workerPath || path.join(__dirname, 'zk-worker.js');
    this.logger = options.logger || console;
    this.transport = options.transport || 'usb';
    this.qualityThreshold = options.qualityThreshold || 50; // Policy minimum per Rule R-016
    this.matchThreshold = options.matchThreshold || 50;
    this.timeoutMs = options.timeoutMs || 5000;
    this.serialNumber = options.serialNumber || null;
    this.model = 'ZKTeco SLK20R / ZK9500';
    this.firmwareVersion = 'v10.0-zkfinger';

    this.connected = false;
    this.isCapturing = false;
    this.listeners = new Set();
    this.worker = null;
    this.pendingRequests = new Map();
    this.requestIdCounter = 1;

    // Detect hardware & native library availability per Requirement 6 & C0.5 Spike Findings
    this.hardwareAvailable = this.checkHardwareAvailability();
    this.hardwareStatus = this.hardwareAvailable ? 'ready' : 'blocked';
    this.blockedReason = this.hardwareAvailable
      ? undefined
      : `Physical ZKTeco hardware and native driver not detected on host platform (${process.platform}). Requires human execution on genuine hardware with ZKTeco optical sensor connected.`;
  }

  /**
   * Evaluates native ZKTeco library, Node FFI binding, and USB peripheral availability.
   * No silent env bypass (BCAMS_FORCE_ZK_HARDWARE) is permitted; all hardware calls
   * remain unverified until genuine ZKTeco hardware + ZKFinger SDK native binding exist.
   */
  checkHardwareAvailability() {
    this.sdkLoaded = false;
    this.unverifiedUntilHardware = true;

    // No native Node FFI binding (koffi / ffi-napi / ZKFinger N-API addon) is bundled yet.
    const hasNativeBinding = false;
    if (!hasNativeBinding) {
      return false;
    }

    // macOS has no official ZKTeco optical scanner drivers
    if (process.platform === 'darwin') {
      return false;
    }

    // On Windows, check for vendor driver DLLs in System32 or driver store
    if (process.platform === 'win32') {
      const system32 = process.env.SystemRoot ? path.join(process.env.SystemRoot, 'System32') : 'C:\\Windows\\System32';
      return fs.existsSync(path.join(system32, 'libzkfp.dll')) ||
             fs.existsSync(path.join(system32, 'zkfpm.dll')) ||
             fs.existsSync(path.join(system32, 'zkfp.dll'));
    }

    // On Linux, check for libzkfp shared object
    if (process.platform === 'linux') {
      return fs.existsSync('/usr/lib/libzkfp.so') ||
             fs.existsSync('/usr/local/lib/libzkfp.so') ||
             fs.existsSync('/lib/x86_64-linux-gnu/libzkfp.so');
    }

    return false;
  }

  ensureWorker() {
    if (this.worker) return this.worker;

    this.worker = new Worker(this.workerPath);
    this.worker.on('message', (message) => {
      const { id, success, errorCode, errorMessage, ...rest } = message;
      if (id && this.pendingRequests.has(id)) {
        const { resolve } = this.pendingRequests.get(id);
        this.pendingRequests.delete(id);
        if (success) {
          resolve(rest);
        } else {
          resolve({
            success: false,
            errorCode: errorCode || -17,
            errorMessage: errorMessage || 'Worker command failed',
            ...rest,
          });
        }
      }
    });

    this.worker.on('error', (err) => {
      this.logger.error(`ZkAdapter worker thread encountered error: ${err.message}`);
      this.connected = false;
      this.isCapturing = false;
      this.hardwareStatus = 'error';
      this.emitStatus();
    });

    this.worker.on('exit', (code) => {
      if (code !== 0) {
        this.logger.warn(`ZkAdapter worker thread exited with code ${code}`);
      }
      this.worker = null;
      this.connected = false;
      this.isCapturing = false;
      this.emitStatus();
    });

    return this.worker;
  }

  sendWorkerCommand(type, payload = {}) {
    return new Promise((resolve, reject) => {
      try {
        const worker = this.ensureWorker();
        const id = this.requestIdCounter++;
        this.pendingRequests.set(id, { resolve, reject });
        worker.postMessage({ id, type, payload });
      } catch (err) {
        reject(err);
      }
    });
  }

  emitStatus() {
    const status = this.getStatusSync();
    for (const listener of this.listeners) {
      try {
        listener(status);
      } catch {}
    }
  }

  getStatusSync() {
    return {
      connected: this.connected,
      transport: this.transport,
      model: this.connected ? this.model : null,
      serialNumber: this.connected ? this.serialNumber : null,
      firmwareVersion: this.firmwareVersion,
      qualityThreshold: this.qualityThreshold,
      matchThreshold: this.matchThreshold,
      isCapturing: this.isCapturing,
      hardwareStatus: this.hardwareStatus,
      blockedReason: this.blockedReason,
    };
  }

  async getStatus() {
    return this.getStatusSync();
  }

  onStatusChange(listener) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  configure(config = {}) {
    if (config.qualityThreshold !== undefined) {
      this.qualityThreshold = Math.max(0, Math.min(100, config.qualityThreshold));
    }
    if (config.matchThreshold !== undefined) {
      this.matchThreshold = Math.max(0, Math.min(100, config.matchThreshold));
    }
    if (config.timeoutMs !== undefined) {
      this.timeoutMs = Math.max(1000, config.timeoutMs);
    }
    if (config.transport) {
      this.transport = config.transport;
    }

    if (this.worker) {
      this.sendWorkerCommand('CONFIGURE', {
        qualityThreshold: this.qualityThreshold,
        matchThreshold: this.matchThreshold,
        transport: this.transport,
      }).catch(() => {});
    }

    this.emitStatus();
  }

  async connect(transport) {
    if (transport) {
      this.transport = transport;
    }

    // If hardware is missing, mark Blocked per Requirement 6
    if (!this.hardwareAvailable) {
      this.connected = false;
      this.hardwareStatus = 'blocked';
      this.emitStatus();
      this.logger.warn(`ZkAdapter.connect() blocked: ${this.blockedReason}`);
      return false;
    }

    try {
      this.ensureWorker();
      await this.sendWorkerCommand('INIT');
      await this.sendWorkerCommand('SET_TRANSPORT', { transport: this.transport });
      const devInfo = await this.sendWorkerCommand('OPEN_DEVICE', { serialNumber: this.serialNumber });

      if (devInfo.opened) {
        this.connected = true;
        this.hardwareStatus = 'ready';
        this.model = devInfo.model || this.model;
        this.serialNumber = devInfo.serialNumber || this.serialNumber;
        this.emitStatus();
        return true;
      }
      return false;
    } catch (err) {
      this.logger.error(`ZkAdapter failed to connect to hardware: ${err.message}`);
      this.connected = false;
      this.hardwareStatus = 'error';
      this.emitStatus();
      return false;
    }
  }

  async disconnect() {
    if (this.worker && this.connected) {
      try {
        await this.sendWorkerCommand('CLOSE_DEVICE');
      } catch {}
    }
    this.connected = false;
    this.isCapturing = false;
    this.hardwareStatus = this.hardwareAvailable ? 'disconnected' : 'blocked';
    this.emitStatus();
    return true;
  }

  async capture(options = {}) {
    if (!this.hardwareAvailable) {
      return {
        success: false,
        qualityScore: 0,
        elapsedMs: 0,
        errorCode: -4,
        outcome: 'SCANNER_UNAVAILABLE',
        hardwareStatus: 'blocked',
        errorMessage: this.blockedReason,
        type: 'error',
      };
    }

    if (!this.connected) {
      return {
        success: false,
        qualityScore: 0,
        elapsedMs: 0,
        errorCode: -23,
        outcome: 'SCANNER_DISCONNECTED',
        errorMessage: 'ZKTeco scanner is disconnected. Please connect the sensor.',
        type: 'error',
      };
    }

    if (this.isCapturing) {
      return {
        success: false,
        qualityScore: 0,
        elapsedMs: 0,
        errorCode: -12,
        outcome: 'CAPTURE_FAILED',
        errorMessage: 'Capture already in progress',
        type: 'error',
      };
    }

    this.isCapturing = true;
    this.emitStatus();

    try {
      const timeoutMs = options.timeoutMs || this.timeoutMs;
      const qualityThreshold = options.qualityThreshold !== undefined ? options.qualityThreshold : this.qualityThreshold;

      const result = await this.sendWorkerCommand('CAPTURE', {
        timeoutMs,
        qualityThreshold,
        requireLiveFinger: options.requireLiveFinger !== false,
      });

      this.isCapturing = false;
      this.emitStatus();

      const mappedOutcome = result.success
        ? 'CAPTURED'
        : result.errorCode === -4
          ? 'SCANNER_UNAVAILABLE'
          : result.errorCode === -23
            ? 'SCANNER_DISCONNECTED'
            : result.errorCode === -18
              ? 'CAPTURE_CANCELLED'
              : 'CAPTURE_FAILED';

      return {
        success: !!result.success,
        qualityScore: result.qualityScore || 0,
        probeMinutiae: result.probeMinutiae,
        isLiveFinger: !!result.isLiveFinger,
        elapsedMs: result.elapsedMs || 0,
        errorCode: result.errorCode,
        errorMessage: result.errorMessage,
        outcome: mappedOutcome,
        type: result.success ? 'success' : 'error',
        timestamp: new Date().toISOString(),
        sensorModel: this.model,
      };
    } catch (err) {
      this.isCapturing = false;
      this.emitStatus();
      return {
        success: false,
        qualityScore: 0,
        elapsedMs: 0,
        errorCode: -17,
        outcome: 'CAPTURE_FAILED',
        errorMessage: err.message || 'Capture failed unexpectedly',
        type: 'error',
      };
    }
  }

  async cancelCapture() {
    if (!this.isCapturing) return false;
    if (this.worker) {
      try {
        await this.sendWorkerCommand('CANCEL_CAPTURE');
      } catch {}
    }
    this.isCapturing = false;
    this.emitStatus();
    return true;
  }

  async enroll(options = {}) {
    if (!this.hardwareAvailable) {
      return {
        success: false,
        samplesProcessed: 0,
        qualityScore: 0,
        errorCode: -4,
        errorMessage: this.blockedReason,
      };
    }

    if (!this.connected) {
      return {
        success: false,
        samplesProcessed: 0,
        qualityScore: 0,
        errorCode: -23,
        errorMessage: 'ZKTeco scanner is disconnected',
      };
    }

    try {
      const result = await this.sendWorkerCommand('ENROLL', {
        samplesNeeded: options.samplesNeeded || 3,
        qualityThreshold: options.qualityThreshold || this.qualityThreshold,
      });

      return {
        success: !!result.success,
        masterTemplate: result.masterTemplate,
        samplesProcessed: result.samplesProcessed || 3,
        qualityScore: result.qualityScore || 0,
        errorCode: result.errorCode,
        errorMessage: result.errorMessage,
      };
    } catch (err) {
      return {
        success: false,
        samplesProcessed: 0,
        qualityScore: 0,
        errorCode: -17,
        errorMessage: err.message,
      };
    }
  }

  async loadTemplates(templates = []) {
    if (!this.worker) {
      this.ensureWorker();
    }
    const result = await this.sendWorkerCommand('LOAD_TEMPLATES', { templates });
    return result.loadedCount !== undefined;
  }

  async identify(probeMinutiae, threshold = this.matchThreshold) {
    if (!this.worker) {
      this.ensureWorker();
    }
    const result = await this.sendWorkerCommand('IDENTIFY', {
      probeMinutiae,
      threshold,
    });
    return {
      matched: !!result.matched,
      score: result.score || 0,
      matchedPersonId: result.matchedPersonId,
      matchedTemplateId: result.matchedTemplateId,
      elapsedMs: result.elapsedMs || 0,
    };
  }

  async clear() {
    if (this.worker) {
      try {
        await this.sendWorkerCommand('CLEAR_TEMPLATES');
      } catch {}
    }
  }

  /**
   * Hot-plug handler: triggers graceful termination if USB disconnect occurs mid-capture.
   */
  handleDeviceDisconnected() {
    if (this.isCapturing) {
      this.cancelCapture();
    }
    this.connected = false;
    this.hardwareStatus = 'disconnected';
    this.emitStatus();
  }

  /**
   * Generates a formal human hardware readiness requirement report per Requirement 6.
   */
  getHardwareRequirementReport() {
    return {
      status: this.hardwareStatus,
      blocked: !this.hardwareAvailable,
      sdkLoaded: false,
      unverifiedUntilHardware: true,
      platform: process.platform,
      arch: process.arch,
      referencedSdkCalls: [
        'ZKFPM_Init',
        'ZKFPM_Terminate',
        'ZKFPM_GetDeviceCount',
        'ZKFPM_OpenDevice',
        'ZKFPM_CloseDevice',
        'ZKFPM_AcquireFingerprint',
        'ZKFPM_GenRegFpTemplate',
        'ZKFPM_DBMatch',
        'ZKFPM_Identify',
      ],
      requirements: [
        '1. Genuine ZKTeco USB optical fingerprint sensor (ZK9500, SLK20R, or Live20R).',
        '2. Dedicated Windows 10/11 x64 or Linux (Debian/Ubuntu x86_64) test workstation.',
        '3. On Windows: ZKTeco USB driver installed (zkusb.sys) and ZKFinger 10.0 64-bit DLLs (libzkfp.dll) + native Node FFI binding installed.',
        '4. On Linux: libusb-1.0-0 installed, udev rule installed for non-root USB access (ATTRS{idVendor}=="1b55|2b0e", MODE="0666"), and libzkfp.so placed in /usr/lib.',
        '5. Human operator to perform physical finger touches, 3-sample enrollments, and live presentation tests.',
      ],
      runInstructions: 'Install native ZKFinger SDK binding and genuine sensor, then run `npm test src/__tests__/scanner-port-contract.test.ts` on hardware (unverified until hardware).',
    };
  }

  async terminate() {
    if (this.worker) {
      try {
        await this.sendWorkerCommand('TERMINATE');
      } catch {}
      this.worker = null;
    }
  }
}

module.exports = {
  ZkAdapter,
};

