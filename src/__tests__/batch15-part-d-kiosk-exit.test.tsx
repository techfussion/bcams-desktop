// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { App } from '@/App';
import { GateAttendancePage } from '@/pages/gate';
import { useDeviceStore } from '@/stores/device-store';
import { useAuthStore } from '@/stores/auth-store';
import { registerSecureIpcHandler, setDeviceManager } from '../../electron/ipc-allowlist';
import { DeviceManager } from '../../electron/device/device-manager';
import { DeviceKeyManager } from '../../electron/device/device-key-manager';
import { EncryptedDatabase } from '../../electron/storage/encrypted-database';
import { DbKeyManager } from '../../electron/storage/db-key-manager';
import { hashOfflinePassword } from '../../electron/storage/credential-verifier';

describe('Batch 15 Part D — Kiosk Exit, Lockdown, Non-Active Sign-In Return & Re-Enter', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    cleanup();
    window.location.hash = '';
  });

  afterEach(() => {
    cleanup();
    setDeviceManager(null);
    delete (window as any).bcamsDesktop;
    useAuthStore.setState({
      isAuthenticated: false,
      user: null,
      isLoading: false,
      isLocked: false,
      mfaPending: null,
    });
    useDeviceStore.setState({
      isEnrolled: true,
      hasFetchedStatus: true,
      status: 'ACTIVE',
      deviceRole: 'WORKSTATION',
      deviceId: null,
      humanDeviceId: null,
      kioskActive: null as any,
    });
  });

  it('D2: exiting kiosk with valid code leaves kiosk, clears signed-in session, and stays on Sign In without bouncing back to /gate', async () => {
    const clearTokensSpy = vi.fn();
    let kioskActiveState = true;
    const listeners = new Set<(s: any) => void>();

    (window as any).bcamsDesktop = {
      auth: {
        clearTokens: clearTokensSpy,
        hasSession: vi.fn().mockResolvedValue(false),
        onSessionExpired: vi.fn().mockReturnValue(() => {}),
      },
      device: {
        getStatus: vi.fn().mockImplementation(async () => ({
          isEnrolled: true,
          status: 'ACTIVE',
          deviceRole: 'GATE_TERMINAL',
          deviceId: 'gate-d2-1',
          humanDeviceId: 'GT-D2-01',
          hasExitCode: true,
          kioskActive: kioskActiveState,
        })),
        onStatusChanged: vi.fn().mockImplementation((cb: any) => {
          listeners.add(cb);
          return () => listeners.delete(cb);
        }),
        onUpdateRequired: vi.fn().mockReturnValue(() => {}),
      },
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
      },
      db: {
        getOutboxStatus: vi.fn().mockResolvedValue({ queueSize: 0, isOnline: true }),
      },
      scanner: {
        connect: vi.fn().mockResolvedValue(false),
        getStatus: vi.fn().mockResolvedValue({ connected: false, hardwareStatus: 'blocked' }),
        onStatusChange: vi.fn().mockReturnValue(() => {}),
      },
      kiosk: {
        exit: vi.fn().mockImplementation(async (pin: string) => {
          if (pin !== '654321') {
            throw new Error('Invalid exit code');
          }
          kioskActiveState = false;
          for (const l of listeners) {
            l({
              isEnrolled: true,
              status: 'ACTIVE',
              deviceRole: 'GATE_TERMINAL',
              deviceId: 'gate-d2-1',
              humanDeviceId: 'GT-D2-01',
              hasExitCode: true,
              kioskActive: false,
            });
          }
          return { success: true, kioskActive: false };
        }),
      },
    };

    useAuthStore.setState({
      isAuthenticated: true,
      isLoading: false,
      user: {
        id: 'u-1',
        username: 'superadmin_dev',
        email: 'admin@institution.edu',
        fullName: 'Super Admin',
        role: 'super_admin',
        isSuperAdmin: true,
        isHOD: false,
      },
    });
    useDeviceStore.setState({
      isEnrolled: true,
      hasFetchedStatus: true,
      status: 'ACTIVE',
      deviceRole: 'GATE_TERMINAL',
      humanDeviceId: 'GT-D2-01',
      kioskActive: true as any,
    });

    render(<App />);

    expect(await screen.findByText('Staff gate terminal')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Exit kiosk/i }));
    const dialog = await screen.findByRole('dialog');
    const pinInput = within(dialog).getByPlaceholderText('••••••');
    fireEvent.change(pinInput, { target: { value: '654321' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /Exit kiosk/i }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Sign In/i })).toBeTruthy();
      expect(screen.queryByText('Staff gate terminal')).toBeNull();
    });

    expect(clearTokensSpy).toHaveBeenCalled();
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
    expect(useAuthStore.getState().user).toBeNull();
  });

  it('D4: non-active GateAttendancePage states (no exit code, revoked, error, exited/not-started, non-active lease-expired) offer Return to Sign In', async () => {
    const scenarios = [
      {
        name: 'no exit code configured',
        deviceStatus: 'ACTIVE' as const,
        kioskActive: false,
        getTerminalState: async () => ({ mode: 'GATE_TERMINAL', status: 'ACTIVE', hasExitCode: false, leaseExpired: false }),
      },
      {
        name: 'device revoked',
        deviceStatus: 'REVOKED' as const,
        kioskActive: false,
        getTerminalState: async () => ({ mode: 'GATE_TERMINAL', status: 'REVOKED', hasExitCode: true, leaseExpired: false }),
      },
      {
        name: 'terminal error',
        deviceStatus: 'ACTIVE' as const,
        kioskActive: false,
        getTerminalState: async () => {
          throw new Error('Local store read failed');
        },
      },
      {
        name: 'not yet started / kiosk paused with lease expired',
        deviceStatus: 'ACTIVE' as const,
        kioskActive: false,
        getTerminalState: async () => ({ mode: 'GATE_TERMINAL', status: 'ACTIVE', hasExitCode: true, leaseExpired: true }),
      },
    ];

    for (const sc of scenarios) {
      cleanup();
      useDeviceStore.setState({
        isEnrolled: sc.deviceStatus !== 'REVOKED',
        hasFetchedStatus: true,
        status: sc.deviceStatus as any,
        deviceRole: 'GATE_TERMINAL',
        kioskActive: sc.kioskActive as any,
      });

      (window as any).bcamsDesktop = {
        gate: { getTerminalState: vi.fn().mockImplementation(sc.getTerminalState) },
        db: { getOutboxStatus: vi.fn().mockResolvedValue({ queueSize: 0, isOnline: false }) },
        scanner: {
          connect: vi.fn().mockResolvedValue(false),
          getStatus: vi.fn().mockResolvedValue({ connected: false, hardwareStatus: 'blocked' }),
          onStatusChange: vi.fn().mockReturnValue(() => {}),
        },
      };

      render(
        <MemoryRouter initialEntries={['/gate']}>
          <Routes>
            <Route path="/gate" element={<GateAttendancePage />} />
            <Route path="/login" element={<div>Sign In Screen</div>} />
          </Routes>
        </MemoryRouter>,
      );

      const backBtn = await screen.findByRole('button', { name: /Return to Sign In/i });
      expect(backBtn, `Expected Return to Sign In in scenario: ${sc.name}`).toBeTruthy();
      fireEvent.click(backBtn);
      await waitFor(() => {
        expect(screen.getByText('Sign In Screen')).toBeTruthy();
      });
    }
  });

  it('D3 & D6: enforces wrong-code 5-attempt lockout offline and transitions IPC lockdown cleanly across exit and re-enter', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcams-b15-d-ipc-'));
    try {
      const mockSafeStorage = {
        isAvailable: () => true,
        isEncryptionAvailable: () => true,
        encrypt: (v: any) => `enc-${typeof v === 'string' ? v : Buffer.from(v).toString('hex')}`,
        decrypt: (v: string) => v.replace(/^enc-/, ''),
        encryptString: (s: string) => Buffer.from(`enc-${s}`, 'utf8'),
        decryptString: (b: Buffer) => b.toString('utf8').replace(/^enc-/, ''),
      };
      const encDb = new EncryptedDatabase(
        path.join(tmpDir, 'gate.db'),
        new DbKeyManager(path.join(tmpDir, 'db.key'), mockSafeStorage as any),
      );
      encDb.open();
      const rawDb = encDb.getRawDb();
      const dkm = new DeviceKeyManager(path.join(tmpDir, 'dev.key'), mockSafeStorage as any);
      const keyInfo = dkm.generateAndWrapKeyPair();
      const exitHash = await hashOfflinePassword('654321');
      rawDb.prepare(`
        INSERT INTO device_identity (device_id, institution_id, public_key, enrolled_at, status, device_role, exit_code_hash, exit_code_version)
        VALUES ('gate-lock-1', 'INST-01', ?, ?, 'ACTIVE', 'GATE_TERMINAL', ?, 1)
      `).run(keyInfo.publicKey, new Date().toISOString(), exitHash);

      const dm = new DeviceManager({ keyManager: dkm, getRawDb: () => rawDb });
      setDeviceManager(dm);

      const mockHandlers = new Map<string, (...args: any[]) => any>();
      const mockIpc = { handle: (ch: string, fn: any) => mockHandlers.set(ch, fn) } as any;
      registerSecureIpcHandler(mockIpc, 'auth:storeTokens', () => ({ stored: true }));
      registerSecureIpcHandler(mockIpc, 'kiosk:exit', async (_: any, data: any) => {
        const v = await dm.verifyKioskExitCode(data.adminPin);
        if (!v.valid) throw new Error(v.reason || 'Invalid exit code');
        dm.setKioskActive(false);
        return { success: true, kioskActive: false };
      });
      registerSecureIpcHandler(mockIpc, 'kiosk:enter', async () => {
        dm.setKioskActive(true);
        return { success: true, kioskActive: true };
      });

      const evt = { senderFrame: { url: 'app://app/index.html' } };

      // While kiosk active, auth:storeTokens is blocked
      await expect(mockHandlers.get('auth:storeTokens')!(evt, 'a', 'b')).rejects.toThrow(/DEVICE_MODE_VIOLATION/);

      // 4 wrong attempts rejected, 5th locks out
      for (let i = 1; i <= 4; i++) {
        await expect(mockHandlers.get('kiosk:exit')!(evt, '111111')).rejects.toThrow(/Invalid exit code/);
      }
      await expect(mockHandlers.get('kiosk:exit')!(evt, '111111')).rejects.toThrow(/locked for 15 minutes/i);
      await expect(mockHandlers.get('kiosk:exit')!(evt, '654321')).rejects.toThrow(/temporarily locked/i);

      // Clear lock to verify valid exit + session login allowed + re-enter restores lock
      rawDb.prepare('UPDATE device_identity SET exit_code_locked_until = NULL, exit_code_failed_attempts = 0').run();
      const exitRes = await mockHandlers.get('kiosk:exit')!(evt, '654321');
      expect(exitRes.success).toBe(true);
      await expect(mockHandlers.get('auth:storeTokens')!(evt, 'a', 'b')).resolves.toEqual({ stored: true });

      const reenterRes = await mockHandlers.get('kiosk:enter')!(evt);
      expect(reenterRes.success).toBe(true);
      await expect(mockHandlers.get('auth:storeTokens')!(evt, 'a', 'b')).rejects.toThrow(/DEVICE_MODE_VIOLATION/);

      encDb.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
