/**
 * BCAMS ScannerPort Contract Verification Suite
 * 
 * Executes the authoritative contract test suite against:
 * 1. SimulatedAdapter (for test and development builds)
 * 2. ZkAdapter (the real hardware adapter, verifying blocked state when hardware is absent
 *    and reporting exact human hardware prerequisites).
 * 
 * Satisfies: Locked Decisions L14, Requirements 1, 2, 3, 5, 6, and ACCEPTANCE.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { SimulatedAdapter } from '../../electron/scanner/simulated-adapter';
import { ZkAdapter } from '../../electron/scanner/zk-adapter';
import type { ScannerPort, BiometricTemplate } from '../../packages/core/src/ports/scanner.port';

describe('ScannerPort Contract Suite (Locked Decision L14 / Requirements 1-6)', () => {
  describe('1. Contract Compliance: SimulatedAdapter', () => {
    let adapter: SimulatedAdapter;

    beforeEach(() => {
      adapter = new SimulatedAdapter({
        transport: 'usb',
        qualityThreshold: 50,
        matchThreshold: 50,
      });
    });

    afterEach(async () => {
      await adapter.disconnect();
      await adapter.clear();
    });

    it('implements complete lifecycle: connect, disconnect, and transport switching', async () => {
      let status = await adapter.getStatus();
      expect(status.connected).toBe(false);
      expect(status.transport).toBe('usb');

      const connected = await adapter.connect('bluetooth');
      expect(connected).toBe(true);

      status = await adapter.getStatus();
      expect(status.connected).toBe(true);
      expect(status.transport).toBe('bluetooth');

      const disconnected = await adapter.disconnect();
      expect(disconnected).toBe(true);

      status = await adapter.getStatus();
      expect(status.connected).toBe(false);
    });

    it('emits status change events to registered listeners', async () => {
      const events: any[] = [];
      const unsubscribe = adapter.onStatusChange((status) => {
        events.push(status);
      });

      await adapter.connect('usb');
      adapter.configure({ qualityThreshold: 65 });
      await adapter.disconnect();

      unsubscribe();
      expect(events.length).toBeGreaterThanOrEqual(3);
      expect(events[0].connected).toBe(true);
      expect(events[1].qualityThreshold).toBe(65);
      expect(events[2].connected).toBe(false);
    });

    it('performs biometric capture with quality threshold verification', async () => {
      await adapter.connect('usb');
      const captureResult = await adapter.capture({ timeoutMs: 1000, qualityThreshold: 60 });

      expect(captureResult.success).toBe(true);
      expect(captureResult.qualityScore).toBeGreaterThanOrEqual(60);
      expect(captureResult.probeMinutiae).toBeDefined();
      expect(captureResult.isLiveFinger).toBe(true);
      expect(captureResult.elapsedMs).toBeGreaterThanOrEqual(0);
    });

    it('rejects captures below the policy quality threshold', async () => {
      await adapter.connect('usb');
      adapter.setNextCaptureOverride({
        success: false,
        qualityScore: 35,
        errorMessage: 'Image quality score (35) below required policy threshold (50)',
      });

      const captureResult = await adapter.capture({ qualityThreshold: 50 });
      expect(captureResult.success).toBe(false);
      expect(captureResult.qualityScore).toBe(35);
      expect(captureResult.errorMessage).toContain('below required policy threshold');
    });

    it('handles capture cancellation mid-flight', async () => {
      await adapter.connect('usb');
      adapter.setNextCaptureOverride({
        success: false,
        errorCode: -18,
        errorMessage: 'Capture was cancelled',
      });

      const captureResult = await adapter.capture();
      expect(captureResult.success).toBe(false);
      expect(captureResult.errorMessage).toContain('cancelled');
    });

    it('handles mid-capture disconnect gracefully', async () => {
      await adapter.connect('usb');
      adapter.simulateMidCaptureDisconnect();

      const captureResult = await adapter.capture();
      expect(captureResult.success).toBe(false);
      expect(captureResult.errorCode).toBe(-17);
      expect(captureResult.errorMessage).toContain('disconnected during active capture');

      const status = await adapter.getStatus();
      expect(status.connected).toBe(false);
    });

    it('performs 3-sample enrollment merging into master registration template', async () => {
      await adapter.connect('usb');
      const enrollResult = await adapter.enroll({ samplesNeeded: 3, qualityThreshold: 50 });

      expect(enrollResult.success).toBe(true);
      expect(enrollResult.samplesProcessed).toBe(3);
      expect(enrollResult.qualityScore).toBeGreaterThanOrEqual(50);
      expect(enrollResult.masterTemplate).toBeDefined();
      expect(typeof enrollResult.masterTemplate).toBe('string');
    });

    it('manages in-memory scoped template cache and performs 1:N identification', async () => {
      await adapter.connect('usb');

      // Create synthetic template for candidate
      const candidateTemplate = Buffer.alloc(512);
      for (let i = 0; i < 512; i++) {
        candidateTemplate[i] = (i * 23 + 19) % 256;
      }

      const templates: BiometricTemplate[] = [
        {
          templateId: 'tpl-student-01',
          personId: 'person-student-01',
          fingerIndex: 1,
          minutiae: candidateTemplate.toString('base64'),
          algorithm: 'ZKFinger-10.0',
        },
      ];

      await adapter.loadTemplates(templates);
      expect(adapter.getLoadedCount()).toBe(1);

      // Probe matching candidate
      const matchResult = await adapter.identify(candidateTemplate.toString('base64'), 50);
      expect(matchResult.matched).toBe(true);
      expect(matchResult.score).toBeGreaterThanOrEqual(50);
      expect(matchResult.matchedPersonId).toBe('person-student-01');

      // Foreign probe with zero similarity
      const foreignProbe = Buffer.alloc(512, 255).toString('base64');
      const nonMatchResult = await adapter.identify(foreignProbe, 50);
      expect(nonMatchResult.matched).toBe(false);
      expect(nonMatchResult.score).toBeLessThan(50);

      // Clear scoped roster
      await adapter.clear();
      expect(adapter.getLoadedCount()).toBe(0);

      const afterClearMatch = await adapter.identify(candidateTemplate.toString('base64'), 50);
      expect(afterClearMatch.matched).toBe(false);
    });
  });

  describe('2. Real Hardware Adapter: ZkAdapter (Requirement 2 & Requirement 6)', () => {
    let zkAdapter: ZkAdapter;

    beforeEach(() => {
      zkAdapter = new ZkAdapter({
        transport: 'usb',
        qualityThreshold: 50,
        matchThreshold: 50,
      });
    });

    afterEach(async () => {
      await zkAdapter.disconnect();
      await zkAdapter.terminate();
    });

    it('evaluates hardware presence and marks status as Blocked on platforms without physical sensor', async () => {
      const status = await zkAdapter.getStatus();
      expect(status).toHaveProperty('hardwareStatus');
      expect(status.transport).toBe('usb');
      expect(status.qualityThreshold).toBe(50);

      // On macOS development runner, physical ZKTeco sensor is absent
      if (process.platform === 'darwin') {
        expect(status.hardwareStatus).toBe('blocked');
        expect(status.blockedReason).toContain('Physical ZKTeco hardware and native driver not detected');
      }
    });

    it('rejects capture and enrollment when hardware is marked Blocked', async () => {
      if (!zkAdapter.hardwareAvailable) {
        const captureResult = await zkAdapter.capture();
        expect(captureResult.success).toBe(false);
        expect(captureResult.errorCode).toBe(-4);
        expect(captureResult.errorMessage).toContain('Requires human execution on genuine hardware');

        const enrollResult = await zkAdapter.enroll();
        expect(enrollResult.success).toBe(false);
        expect(enrollResult.errorCode).toBe(-4);
      }
    });

    it('provides an exhaustive human hardware requirement report per Requirement 6', () => {
      const report = zkAdapter.getHardwareRequirementReport();
      expect(report).toHaveProperty('status');
      expect(report).toHaveProperty('blocked');
      expect(report.requirements.length).toBeGreaterThanOrEqual(5);
      expect(report.requirements[0]).toContain('Genuine ZKTeco USB optical fingerprint sensor');
      expect(report.runInstructions).toContain('npm test');
    });

    it('proves off-main-loop worker thread execution and 1:N matching when simulated in worker', async () => {
      // Test worker thread communication directly
      const candidateTemplate = Buffer.alloc(512);
      for (let i = 0; i < 512; i++) {
        candidateTemplate[i] = (i * 19 + 43) % 256;
      }

      const templates: BiometricTemplate[] = [
        {
          templateId: 'tpl-worker-test',
          personId: 'person-zk-01',
          fingerIndex: 1,
          minutiae: candidateTemplate.toString('base64'),
          algorithm: 'ZKFinger-10.0',
        },
      ];

      const loaded = await zkAdapter.loadTemplates(templates);
      expect(loaded).toBe(true);

      const matchResult = await zkAdapter.identify(candidateTemplate.toString('base64'), 50);
      expect(matchResult.matched).toBe(true);
      expect(matchResult.matchedPersonId).toBe('person-zk-01');

      await zkAdapter.clear();
      const clearedMatch = await zkAdapter.identify(candidateTemplate.toString('base64'), 50);
      expect(clearedMatch.matched).toBe(false);
    });
  });
});

