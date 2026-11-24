import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// Require the driver implementations
const { BaseScannerDriver, SCANNER_ERROR_CODES } = require('../../electron/scanner/scanner-driver');
const { SimulatorDriver } = require('../../electron/scanner/simulator-driver');
const { ZkFingerDriver } = require('../../electron/scanner/zkfinger-driver');

describe('ScannerDriver Architecture & Implementations (Batch 5 Part D)', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    vi.resetModules();
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  describe('SimulatorDriver Guard & Lifecycle', () => {
    it('throws security error if process.env.BCAMS_DEV_SIMULATOR !== "1"', () => {
      delete process.env.BCAMS_DEV_SIMULATOR;
      expect(() => new SimulatorDriver()).toThrow(/SECURITY VIOLATION.*BCAMS_DEV_SIMULATOR=1/);
    });

    it('throws security error in production mode even if BCAMS_DEV_SIMULATOR=1', () => {
      process.env.BCAMS_DEV_SIMULATOR = '1';
      process.env.NODE_ENV = 'production';
      expect(() => new SimulatorDriver()).toThrow(/SECURITY VIOLATION.*prohibited in production/);
    });

    it('instantiates and operates when BCAMS_DEV_SIMULATOR="1" in development/test', async () => {
      process.env.BCAMS_DEV_SIMULATOR = '1';
      process.env.NODE_ENV = 'test';

      const driver = new SimulatorDriver();
      expect(driver.name).toBe('SimulatorDriver');

      const initResult = await driver.init();
      expect(initResult).toBe(true);

      const devices = await driver.listDevices();
      expect(devices).toHaveLength(1);
      expect(devices[0].model).toContain('ZKTeco');

      const openResult = await driver.open(0);
      expect(openResult).toBe(true);

      const status = driver.getStatus();
      expect(status.connected).toBe(true);
      expect(status.hardwareStatus).toBe('ready');

      await driver.close();
      expect(driver.getStatus().connected).toBe(false);
      await driver.terminate();
    });

    it('handles capture quality threshold check', async () => {
      process.env.BCAMS_DEV_SIMULATOR = '1';
      const driver = new SimulatorDriver();
      await driver.open(0);

      // Default capture (quality 88 >= 50)
      const capPass = await driver.capture({ qualityThreshold: 50 });
      expect(capPass.success).toBe(true);
      expect(capPass.qualityScore).toBeGreaterThanOrEqual(50);
      expect(capPass.probeMinutiae).toBeDefined();

      // High threshold capture (simulate rejection if threshold is set higher than sample quality)
      const capFail = await driver.capture({ qualityThreshold: 95 });
      expect(capFail.success).toBe(false);
      expect(capFail.errorCode).toBe(SCANNER_ERROR_CODES.LOW_QUALITY);
      expect(capFail.errorMessage).toContain('below threshold');

      await driver.close();
    });

    it('merges 3 samples into registration template (genRegTemplate)', async () => {
      process.env.BCAMS_DEV_SIMULATOR = '1';
      const driver = new SimulatorDriver();
      await driver.open(0);

      const s1 = await driver.capture();
      const s2 = await driver.capture();
      const s3 = await driver.capture();

      expect(s1.success).toBe(true);
      expect(s2.success).toBe(true);
      expect(s3.success).toBe(true);

      const regResult = await driver.genRegTemplate(s1.probeMinutiae, s2.probeMinutiae, s3.probeMinutiae);
      expect(regResult.success).toBe(true);
      expect(regResult.samplesProcessed).toBe(3);
      expect(regResult.masterTemplate).toBeDefined();
      expect(regResult.qualityScore).toBeGreaterThanOrEqual(50);

      await driver.close();
    });

    it('rejects genRegTemplate if fewer than 3 samples are provided', async () => {
      process.env.BCAMS_DEV_SIMULATOR = '1';
      const driver = new SimulatorDriver();
      const regResult = await driver.genRegTemplate('sample1', 'sample2', null as any);
      expect(regResult.success).toBe(false);
      expect(regResult.errorMessage).toContain('Three valid fingerprint samples are required');
    });

    it('performs 1:1 match and detects duplicate fingers', async () => {
      process.env.BCAMS_DEV_SIMULATOR = '1';
      const driver = new SimulatorDriver();
      await driver.open(0);

      const sampleA = await driver.capture();
      const sampleB = await driver.capture();

      // Probe against candidate from same source
      const matchSame = await driver.match(sampleA.probeMinutiae, sampleB.probeMinutiae);
      expect(matchSame.matched).toBe(true);
      expect(matchSame.score).toBeGreaterThanOrEqual(50);

      // Probe against completely different buffer
      const differentBuf = Buffer.alloc(512, 0x00);
      const matchDiff = await driver.match(sampleA.probeMinutiae, differentBuf.toString('base64'));
      expect(matchDiff.matched).toBe(false);
      expect(matchDiff.score).toBeLessThan(50);

      await driver.close();
    });

    it('returns error when capturing while disconnected', async () => {
      process.env.BCAMS_DEV_SIMULATOR = '1';
      const driver = new SimulatorDriver();
      const cap = await driver.capture();
      expect(cap.success).toBe(false);
      expect(cap.errorCode).toBe(SCANNER_ERROR_CODES.NOT_OPEN);
    });
  });

  describe('ZkFingerDriver (Real Hardware Target)', () => {
    it('reports blocked and unverified on non-Windows platforms without physical hardware', async () => {
      delete process.env.BCAMS_FORCE_ZK_HARDWARE;
      const driver = new ZkFingerDriver();

      if (process.platform !== 'win32') {
        const status = driver.getStatus();
        expect(status.hardwareStatus).toBe('blocked');
        expect(status.blockedReason).toContain('Unverified until hardware attached');

        const initResult = await driver.init();
        expect(initResult).toBe(false);

        const openResult = await driver.open(0);
        expect(openResult).toBe(false);

        const captureResult = await driver.capture();
        expect(captureResult.success).toBe(false);
        expect(captureResult.errorCode).toBe(SCANNER_ERROR_CODES.DRIVER_BLOCKED);
        expect(captureResult.errorMessage).toContain('Unverified until hardware attached');
      }
    });

    it('handles simulated hardware mode when BCAMS_FORCE_ZK_HARDWARE=1 is set for testing logic', async () => {
      process.env.BCAMS_FORCE_ZK_HARDWARE = '1';
      const driver = new ZkFingerDriver();

      expect(driver.getStatus().hardwareStatus).toBe('disconnected');

      const initResult = await driver.init();
      expect(initResult).toBe(true);

      const openResult = await driver.open(0);
      expect(openResult).toBe(true);
      expect(driver.getStatus().hardwareStatus).toBe('ready');

      const cap = await driver.capture({ qualityThreshold: 50 });
      expect(cap.success).toBe(true);
      expect(cap.qualityScore).toBeGreaterThanOrEqual(50);

      const reg = await driver.genRegTemplate(cap.probeMinutiae, cap.probeMinutiae, cap.probeMinutiae);
      expect(reg.success).toBe(true);
      expect(reg.samplesProcessed).toBe(3);

      const matchResult = await driver.match(cap.probeMinutiae, reg.masterTemplate);
      expect(matchResult.matched).toBe(true);

      await driver.close();
      expect(driver.getStatus().connected).toBe(false);
    });
  });

  describe('Status Listeners & Event Emission', () => {
    it('notifies status change subscribers', async () => {
      process.env.BCAMS_DEV_SIMULATOR = '1';
      const driver = new SimulatorDriver();

      const statuses: any[] = [];
      const unsubscribe = driver.onStatusChange((s: any) => statuses.push(s));

      await driver.open(0);
      await driver.close();
      unsubscribe();

      expect(statuses.length).toBeGreaterThanOrEqual(2);
      expect(statuses[0].connected).toBe(true);
      expect(statuses[statuses.length - 1].connected).toBe(false);
    });
  });
});

