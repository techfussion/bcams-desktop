import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';

const { ZkAdapter } = require('../../electron/scanner/zk-adapter');
const { SimulatedAdapter } = require('../../electron/scanner/simulated-adapter');

describe('Unified Scanner Architecture & Hardware Isolation (Batch 7 Part A)', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    vi.resetModules();
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it('retires duplicate Batch 5 driver modules and stale scanner spike', () => {
    const repoRoot = path.resolve(__dirname, '../..');
    expect(fs.existsSync(path.join(repoRoot, 'electron/scanner/scanner-driver.js'))).toBe(false);
    expect(fs.existsSync(path.join(repoRoot, 'electron/scanner/zkfinger-driver.js'))).toBe(false);
    expect(fs.existsSync(path.join(repoRoot, 'electron/scanner/simulator-driver.js'))).toBe(false);
    expect(fs.existsSync(path.join(repoRoot, 'spikes/scanner-zk'))).toBe(false);
  });

  it('prohibits SimulatedAdapter in production mode and outside dev simulator flag', () => {
    process.env.NODE_ENV = 'production';
    process.env.BCAMS_DEV_SIMULATOR = '1';
    expect(() => new SimulatedAdapter()).toThrow(/SECURITY VIOLATION/);

    process.env.NODE_ENV = 'development';
    delete process.env.VITEST;
    delete process.env.VITEST_WORKER_ID;
    delete process.env.BCAMS_DEV_SIMULATOR;
    expect(() => new SimulatedAdapter()).toThrow(/SECURITY VIOLATION/);
  });

  it('prevents ZkAdapter hardware bypass via BCAMS_FORCE_ZK_HARDWARE and marks SDK unverified until hardware', async () => {
    process.env.BCAMS_FORCE_ZK_HARDWARE = '1';
    const adapter = new ZkAdapter({ transport: 'usb' });

    expect(adapter.hardwareAvailable).toBe(false);
    const status = await adapter.getStatus();
    expect(status.hardwareStatus).toBe('blocked');
    expect(status.connected).toBe(false);

    const captureRes = await adapter.capture();
    expect(captureRes.success).toBe(false);
    expect(captureRes.errorCode).toBe(-4);

    const enrollRes = await adapter.enroll();
    expect(enrollRes.success).toBe(false);
    expect(enrollRes.errorCode).toBe(-4);

    const report = adapter.getHardwareRequirementReport();
    expect(report.unverifiedUntilHardware).toBe(true);
    expect(report.sdkLoaded).toBe(false);
    expect(report.referencedSdkCalls).toContain('ZKFPM_AcquireFingerprint');

    await adapter.terminate();
  });

  it('refuses silent scanner ready/mock capture in Electron when native scanner connection fails', async () => {
    const originalWindow = (globalThis as any).window;
    (globalThis as any).window = {
      bcamsDesktop: {
        connectScanner: vi.fn().mockResolvedValue({ success: false }),
        getScannerStatus: vi.fn().mockResolvedValue({
          connected: false,
          transport: 'usb',
          model: 'ZKTeco Live20R / SLK20R',
          hardwareStatus: 'blocked',
        }),
        startScannerCapture: vi.fn().mockResolvedValue({
          type: 'error',
          message: 'Requires human execution on genuine hardware',
        }),
      },
    };

    try {
      const { HybridScannerService } = await import('@/services/scanner-service');
      const svc = new HybridScannerService();
      const connected = await svc.connect('usb');
      expect(connected).toBe(false);
      expect(svc.getState()).toBe('error');

      const cap = await svc.startCapture();
      expect(cap.type).toBe('error');
    } finally {
      (globalThis as any).window = originalWindow;
    }
  });
});
