// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { GateAttendancePage } from '../pages/gate';
import { scannerService } from '../services/scanner-service';

const { ZkAdapter } = require('../../electron/scanner/zk-adapter');
const { SimulatedAdapter } = require('../../electron/scanner/simulated-adapter');
const { TemplateCacheManager } = require('../../electron/scanner/template-cache-manager');
const { GateWorkflow } = require('../../electron/workflows/gate-workflow');
const { EncryptedDatabase } = require('../../electron/storage/encrypted-database');
const { DbKeyManager } = require('../../electron/storage/db-key-manager');
const { DeviceKeyManager } = require('../../electron/device/device-key-manager');
const { ElectronClockPort } = require('../../electron/core-adapters/electron-clock-port');
const { ElectronCryptoPort } = require('../../electron/core-adapters/electron-crypto-port');
const { ElectronKeyStorePort } = require('../../electron/core-adapters/electron-keystore-port');

describe('Batch 15 Part C — Distinct Kiosk Scanner Outcomes & No Fake Recognition', () => {
  const mockSafeStorage = {
    isAvailable: () => true,
    isEncryptionAvailable: () => true,
    encrypt: (v: any) => `enc-${typeof v === 'string' ? v : Buffer.from(v).toString('hex')}`,
    decrypt: (v: string) => v.replace(/^enc-/, ''),
    encryptString: (s: string) => Buffer.from(`enc-${s}`, 'utf8'),
    decryptString: (b: Buffer) => b.toString('utf8').replace(/^enc-/, ''),
  };

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
    delete (window as any).bcamsDesktop;
  });

  it('shows scanner unavailable message and never calls gate.clock when SDK/scanner is unavailable', async () => {
    const zk = new ZkAdapter({ transport: 'usb', logger: { log: () => {}, warn: () => {}, error: () => {} } });
    const hwStatus = await zk.getStatus();
    const clockSpy = vi.fn();

    (window as any).bcamsDesktop = {
      gate: {
        getTerminalState: vi.fn().mockResolvedValue({
          mode: 'GATE_TERMINAL',
          status: 'ACTIVE',
          hasExitCode: true,
          leaseExpired: false,
          leaseRemainingMs: 5 * 86400_000,
          pendingEventsCount: 0,
          isOnline: true,
        }),
        clock: clockSpy,
      },
      db: {
        getOutboxStatus: vi.fn().mockResolvedValue({ queueSize: 0, isOnline: true }),
      },
      scanner: {
        connect: vi.fn().mockImplementation(() => zk.connect('usb')),
        getStatus: vi.fn().mockImplementation(() => zk.getStatus()),
        capture: vi.fn().mockImplementation(() => zk.capture()),
        onStatusChange: vi.fn().mockReturnValue(() => {}),
      },
      connectScanner: vi.fn().mockImplementation(async () => ({ success: await zk.connect('usb') })),
      getScannerStatus: vi.fn().mockImplementation(() => zk.getStatus()),
      startScannerCapture: vi.fn().mockImplementation(() => zk.capture()),
    };

    render(
      <MemoryRouter>
        <GateAttendancePage />
      </MemoryRouter>,
    );

    const scanBtn = await screen.findByRole('button', { name: /Scan fingerprint to clock in or out/i });
    await waitFor(() => expect(screen.getByText(/Sensor/i)).toBeTruthy());

    fireEvent.click(scanBtn);

    await waitFor(() => {
      expect(screen.getByText('Scanner Unavailable')).toBeTruthy();
      expect(screen.getByText(hwStatus.blockedReason!)).toBeTruthy();
    });

    expect(screen.queryByText(/not recognised/i)).toBeNull();
    expect(screen.queryByText(/not recognized/i)).toBeNull();
    expect(clockSpy).not.toHaveBeenCalled();

    await zk.terminate();
  });

  it('keeps no-scanner-connected, capture-cancelled, capture-failed, person-not-enrolled, and finger-not-recognised distinct in GateWorkflow', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcams-b15-c-wf-'));
    try {
      const encDb = new EncryptedDatabase(
        path.join(tmpDir, 'gate.db'),
        new DbKeyManager(path.join(tmpDir, 'db.key'), mockSafeStorage as any),
      );
      encDb.open();
      const rawDb = encDb.getRawDb();
      const dkm = new DeviceKeyManager(path.join(tmpDir, 'dev.key'), mockSafeStorage as any);
      const keyInfo = dkm.generateAndWrapKeyPair();
      rawDb.prepare(`
        INSERT INTO device_identity (device_id, institution_id, public_key, enrolled_at, status, device_role, exit_code_hash, exit_code_salt, exit_code_version)
        VALUES ('gate-c-1', 'INST-01', ?, ?, 'ACTIVE', 'GATE_TERMINAL', 'hash', 'salt', 1)
      `).run(keyInfo.publicKey, new Date().toISOString());

      // 1. ZkAdapter unavailable -> SCANNER_UNAVAILABLE, 0 outbox rows
      const zk = new ZkAdapter({ logger: { log: () => {}, warn: () => {}, error: () => {} } });
      const gwBlocked = new GateWorkflow({
        encDb,
        clockPort: new ElectronClockPort(),
        cryptoPort: new ElectronCryptoPort(),
        keyStorePort: new ElectronKeyStorePort({ deviceKeyManager: dkm, getRawDb: () => rawDb }),
        templateCacheManager: new TemplateCacheManager({ getRawDb: () => rawDb, scannerPort: zk }),
      });
      const blockedRes = await gwBlocked.processGateScan({ probeMinutiae: 'real-probe', qualityScore: 90 });
      expect(blockedRes.status).toBe('SCANNER_UNAVAILABLE');
      await zk.terminate();

      // 2. SimulatedAdapter disconnected -> SCANNER_DISCONNECTED
      const sim = new SimulatedAdapter();
      const tcm = new TemplateCacheManager({ getRawDb: () => rawDb, scannerPort: sim, safeStorage: mockSafeStorage });
      const gwSim = new GateWorkflow({
        encDb,
        clockPort: new ElectronClockPort(),
        cryptoPort: new ElectronCryptoPort(),
        keyStorePort: new ElectronKeyStorePort({ deviceKeyManager: dkm, getRawDb: () => rawDb }),
        templateCacheManager: tcm,
      });
      const disconnRes = await gwSim.processGateScan({ probeMinutiae: 'real-probe', qualityScore: 90 });
      expect(disconnRes.status).toBe('SCANNER_DISCONNECTED');

      // 3. Connected with 0 enrolled templates -> NOT_ENROLLED
      await sim.connect('usb');
      const enrollRes = await sim.capture();
      expect(enrollRes.success).toBe(true);
      const notEnrolledRes = await gwSim.processGateScan({
        probeMinutiae: enrollRes.probeMinutiae,
        qualityScore: enrollRes.qualityScore,
      });
      expect(notEnrolledRes.status).toBe('NOT_ENROLLED');

      // 4. Enrolled template present, real non-matching capture -> NO_MATCH ("Finger not recognised")
      const enrolledMaster = Buffer.alloc(512, 9).toString('base64');
      await tcm.saveEnrolledTemplate({
        personId: 'staff-real-1',
        fingerIndex: 1,
        minutiae: enrolledMaster,
      });
      await tcm.loadScopedRoster(['staff-real-1'], 'Gate Roster');
      const mismatchedProbe = Buffer.alloc(512, 200).toString('base64');
      const noMatchRes = await gwSim.processGateScan({
        probeMinutiae: mismatchedProbe,
        qualityScore: 90,
      });
      expect(noMatchRes.status).toBe('NO_MATCH');
      expect(noMatchRes.message).toContain('Finger not recognised');

      // 5. Mid-capture cancel / disconnect produces capture failure (never NO_MATCH)
      sim.simulateMidCaptureDisconnect();
      const midDisconnectCap = await sim.capture();
      expect(midDisconnectCap.outcome).toBe('CAPTURE_FAILED');

      await sim.connect('usb');
      sim.setNextCaptureOverride({ success: false, errorCode: -18, errorMessage: 'Capture cancelled by operator' });
      const cancelCap = await sim.capture();
      expect(cancelCap.outcome).toBe('CAPTURE_CANCELLED');

      // Zero outbox rows written for any failure path
      const countRow = rawDb.prepare('SELECT COUNT(*) as cnt FROM outbox_events').get() as any;
      expect(countRow.cnt).toBe(0);
      encDb.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

