/**
 * BCAMS Simulated Scanner Adapter (Test & Development Only)
 * 
 * Implements the full ScannerPort abstraction with high-fidelity simulation
 * of ZKTeco hardware lifecycle, capturing, 3-presentation enrollment,
 * in-memory 1:N matching, hot-plug, and mid-capture disconnect handling.
 * 
 * STRICT REQUIREMENT: Exists only in test and development builds.
 * EXCLUDED from production bundles (proven by production bundle scanner).
 * 
 * Satisfies Locked Decisions L14, Requirement 3.
 */

class SimulatedAdapter {
  constructor(initialConfig = {}) {
    let isPackaged = false;
    try {
      const electron = require('electron');
      isPackaged = Boolean(electron && electron.app && electron.app.isPackaged);
    } catch {
      isPackaged = false;
    }

    const isTestRunner =
      process.env.NODE_ENV === 'test' ||
      process.env.VITEST === 'true' ||
      typeof process.env.VITEST_WORKER_ID === 'string';

    if (isPackaged || process.env.NODE_ENV === 'production') {
      throw new Error('SECURITY VIOLATION: SimulatedAdapter is strictly prohibited in packaged and production builds.');
    }
    if (!isTestRunner && process.env.BCAMS_DEV_SIMULATOR !== '1') {
      throw new Error('SECURITY VIOLATION: SimulatedAdapter requires explicit BCAMS_DEV_SIMULATOR=1 in non-production development.');
    }

    this.connected = false;
    this.transport = initialConfig.transport || 'usb';
    this.model = 'ZKTeco SLK20R (Simulated)';
    this.serialNumber = initialConfig.serialNumber || 'ZK-SIM-9500-01';
    this.firmwareVersion = 'v10.0.1-sim';
    this.qualityThreshold = initialConfig.qualityThreshold || 50;
    this.matchThreshold = initialConfig.matchThreshold || 50;
    this.isCapturing = false;
    this.hardwareStatus = 'ready';
    this.listeners = new Set();

    // In-memory decrypted template cache (Map<templateId, { personId, minutiaeBuffer }>)
    this.inMemoryTemplates = new Map();

    // Test hooks
    this.nextCaptureOverride = null;
    this.midCaptureDisconnectActive = false;
    this.captureDelayMs = 50; // Fast for tests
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
      model: this.model,
      serialNumber: this.serialNumber,
      firmwareVersion: this.firmwareVersion,
      qualityThreshold: this.qualityThreshold,
      matchThreshold: this.matchThreshold,
      isCapturing: this.isCapturing,
      hardwareStatus: this.connected ? 'ready' : 'disconnected',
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
    if (config.transport) {
      this.transport = config.transport;
    }
    this.emitStatus();
  }

  async connect(transport) {
    if (transport) {
      this.transport = transport;
    }
    this.connected = true;
    this.hardwareStatus = 'ready';
    this.emitStatus();
    return true;
  }

  async disconnect() {
    this.connected = false;
    this.isCapturing = false;
    this.hardwareStatus = 'disconnected';
    this.emitStatus();
    return true;
  }

  async capture(options = {}) {
    if (!this.connected) {
      return {
        success: false,
        qualityScore: 0,
        elapsedMs: 0,
        errorCode: -23,
        outcome: 'SCANNER_DISCONNECTED',
        errorMessage: 'Scanner is disconnected. Connect via USB or Bluetooth.',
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

    const minQuality = options.qualityThreshold !== undefined ? options.qualityThreshold : this.qualityThreshold;
    const startTime = Date.now();
    void options.timeoutMs;

    // Check if test override specified
    if (this.nextCaptureOverride) {
      const override = this.nextCaptureOverride;
      this.nextCaptureOverride = null;
      this.isCapturing = false;
      this.emitStatus();
      return {
        success: override.success !== false,
        qualityScore: override.qualityScore || 85,
        probeMinutiae: override.probeMinutiae || Buffer.alloc(512, 42).toString('base64'),
        isLiveFinger: override.isLiveFinger !== false,
        elapsedMs: Date.now() - startTime,
        type: override.type || (override.success === false ? 'error' : 'success'),
        outcome:
          override.outcome ||
          (override.success === false
            ? override.errorCode === -18
              ? 'CAPTURE_CANCELLED'
              : 'CAPTURE_FAILED'
            : 'CAPTURED'),
        errorMessage: override.errorMessage,
        errorCode: override.errorCode,
      };
    }

    // Mid-capture disconnect test hook
    if (this.midCaptureDisconnectActive) {
      this.midCaptureDisconnectActive = false;
      this.connected = false;
      this.isCapturing = false;
      this.hardwareStatus = 'disconnected';
      this.emitStatus();
      return {
        success: false,
        qualityScore: 0,
        elapsedMs: Date.now() - startTime,
        errorCode: -17,
        outcome: 'CAPTURE_FAILED',
        errorMessage: 'Scanner was disconnected during active capture',
        type: 'error',
      };
    }

    await new Promise((resolve) => setTimeout(resolve, this.captureDelayMs));

    if (!this.isCapturing) {
      return {
        success: false,
        qualityScore: 0,
        elapsedMs: Date.now() - startTime,
        errorCode: -18,
        outcome: 'CAPTURE_CANCELLED',
        errorMessage: 'Capture was cancelled',
        type: 'error',
      };
    }

    this.isCapturing = false;
    this.emitStatus();

    // Generate synthetic 512-byte minutiae buffer
    const buf = Buffer.alloc(512);
    for (let i = 0; i < buf.length; i++) {
      buf[i] = (i * 23 + 19) % 256;
    }
    const qualityScore = 88;

    if (qualityScore < minQuality) {
      return {
        success: false,
        qualityScore,
        elapsedMs: Date.now() - startTime,
        errorCode: -8,
        errorMessage: `Captured quality (${qualityScore}) below required minimum (${minQuality})`,
        type: 'error',
      };
    }

    return {
      success: true,
      qualityScore,
      probeMinutiae: buf.toString('base64'),
      isLiveFinger: true,
      elapsedMs: Date.now() - startTime,
      type: 'success',
      timestamp: new Date().toISOString(),
      sensorModel: this.model,
    };
  }

  async cancelCapture() {
    if (this.isCapturing) {
      this.isCapturing = false;
      this.emitStatus();
      return true;
    }
    return false;
  }

  async enroll(options = {}) {
    if (!this.connected) {
      return {
        success: false,
        samplesProcessed: 0,
        qualityScore: 0,
        errorCode: -23,
        errorMessage: 'Scanner is disconnected',
      };
    }

    const samplesNeeded = options.samplesNeeded || 3;
    // Simulate 3 presentations merged into a 512-byte master template
    const masterBuf = Buffer.alloc(512);
    for (let i = 0; i < masterBuf.length; i++) {
      masterBuf[i] = (i * 31 + 7) % 256;
    }

    return {
      success: true,
      masterTemplate: masterBuf.toString('base64'),
      samplesProcessed: samplesNeeded,
      qualityScore: 92,
    };
  }

  async loadTemplates(templates = []) {
    this.inMemoryTemplates.clear();
    for (const t of templates) {
      if (!t.templateId || !t.minutiae) continue;
      this.inMemoryTemplates.set(t.templateId, {
        personId: t.personId,
        templateId: t.templateId,
        minutiae: t.minutiae,
        buffer: Buffer.from(t.minutiae, 'base64'),
      });
    }
    return true;
  }

  async identify(probeMinutiae, threshold = this.matchThreshold) {
    if (!probeMinutiae) {
      return {
        matched: false,
        score: 0,
        elapsedMs: 0,
      };
    }

    const startTime = Date.now();
    const probeBuf = Buffer.from(probeMinutiae, 'base64');
    let bestMatch = null;
    let highestScore = 0;

    for (const candidate of this.inMemoryTemplates.values()) {
      let matchingBytes = 0;
      const compareLen = Math.min(candidate.buffer.length, probeBuf.length);
      for (let i = 0; i < compareLen; i++) {
        if (candidate.buffer[i] === probeBuf[i]) {
          matchingBytes++;
        }
      }
      const score = Math.floor((matchingBytes / compareLen) * 100);
      if (score > highestScore) {
        highestScore = score;
        bestMatch = candidate;
      }
    }

    const matched = highestScore >= threshold;
    return {
      matched,
      score: highestScore,
      matchedPersonId: matched && bestMatch ? bestMatch.personId : undefined,
      matchedTemplateId: matched && bestMatch ? bestMatch.templateId : undefined,
      elapsedMs: Date.now() - startTime,
    };
  }

  async clear() {
    for (const entry of this.inMemoryTemplates.values()) {
      if (entry.buffer) {
        entry.buffer.fill(0);
      }
    }
    this.inMemoryTemplates.clear();
  }

  // --- Test & Diagnostic Simulation Hooks ---
  simulateDisconnect() {
    this.connected = false;
    this.isCapturing = false;
    this.hardwareStatus = 'disconnected';
    this.emitStatus();
  }

  simulateReconnect() {
    this.connected = true;
    this.hardwareStatus = 'ready';
    this.emitStatus();
  }

  simulateMidCaptureDisconnect() {
    this.midCaptureDisconnectActive = true;
  }

  setNextCaptureOverride(override) {
    this.nextCaptureOverride = override;
  }

  getLoadedCount() {
    return this.inMemoryTemplates.size;
  }
}

module.exports = {
  SimulatedAdapter,
};

