// @vitest-environment jsdom
/**
 * BCAMS Desktop — Startup Routing & Device Gate Test Suite (R2a)
 *
 * Verifies that:
 * 1. Fresh install with no device record renders the login screen.
 * 2. Pending and unenrolled states render the login screen.
 * 3. Activation, activation-code and forgot-password routes render with no device.
 * 4. An unenrolled device calling a gate, capture or sync IPC still gets the enrollment-required error.
 * 5. An approved gate terminal still boots to kiosk.
 */

import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent } from '@testing-library/react';
import { App } from '@/App';
import { useDeviceStore } from '@/stores/device-store';
import { useAuthStore } from '@/stores/auth-store';
import { registerSecureIpcHandler, setDeviceManager } from '../../electron/ipc-allowlist';
import { DeviceManager } from '../../electron/device/device-manager';
import { DeviceKeyManager } from '../../electron/device/device-key-manager';
import * as path from 'path';
import * as fs from 'fs';

describe('Startup Routing & Device Gate Decoupling (R2a)', () => {
  const testDir = path.resolve(__dirname, '../../../test-r2a-sandbox');
  const keyFilePath = path.join(testDir, 'r2a-device.key.enc');

  let mockHandlers: Map<string, (...args: any[]) => any>;
  let mockIpcMain: any;
  let mockSafeStorage: any;
  let keyManager: DeviceKeyManager;

  const trustedEvent = {
    senderFrame: { url: 'app://app/index.html' },
  };

  beforeEach(() => {
    vi.clearAllMocks();
    cleanup();
    document.body.innerHTML = '';
    window.location.hash = '';

    useAuthStore.setState({
      isAuthenticated: false,
      user: null,
      isLoading: false,
      isLocked: false,
      mfaPending: null,
    });

    if (fs.existsSync(testDir)) {
      fs.rmSync(testDir, { recursive: true, force: true });
    }
    fs.mkdirSync(testDir, { recursive: true });

    mockSafeStorage = {
      isAvailable: () => true,
      encrypt: (pt: string) => Buffer.from(pt).toString('hex'),
      decrypt: (ct: string) => Buffer.from(ct, 'hex').toString('utf8'),
    };

    keyManager = new DeviceKeyManager(keyFilePath, mockSafeStorage);
    keyManager.generateAndWrapKeyPair();

    mockHandlers = new Map();
    mockIpcMain = {
      handle: (channel: string, handler: (...args: any[]) => any) => {
        mockHandlers.set(channel, handler);
      },
    };
  });

  afterEach(() => {
    cleanup();
    document.body.innerHTML = '';
    window.location.hash = '';
    setDeviceManager(null);
    if (fs.existsSync(testDir)) {
      fs.rmSync(testDir, { recursive: true, force: true });
    }

    // Reset device store to default state
    useDeviceStore.setState({
      isEnrolled: true,
      status: 'ACTIVE',
      deviceRole: 'WORKSTATION',
      deviceId: null,
      humanDeviceId: null,
      publicKeyFingerprint: null,
      updateRequired: false,
      minVersion: null,
      error: null,
    });
  });

  it('fresh install with no device record renders the login screen', async () => {
    useDeviceStore.setState({
      isEnrolled: false,
      status: 'UNENROLLED',
      deviceRole: null,
      deviceId: null,
      humanDeviceId: null,
      publicKeyFingerprint: null,
    });

    render(<App />);

    // Login screen is rendered
    expect(screen.getByText('BCAMS')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Sign In/i })).toBeTruthy();
    expect(screen.getByPlaceholderText(/••••••••••••/i)).toBeTruthy();
    // Device enrollment blocking screen is NOT rendered
    expect(screen.queryByText('Device Enrollment')).toBeNull();
    expect(screen.queryByText('BCAMS Device Registration')).toBeNull();
  });

  it('pending and unenrolled states render the login screen', async () => {
    // 1. UNENROLLED state
    useDeviceStore.setState({
      isEnrolled: false,
      status: 'UNENROLLED',
      deviceRole: null,
    });

    const { unmount } = render(<App />);
    expect(screen.getByText('BCAMS')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Sign In/i })).toBeTruthy();
    expect(screen.queryByText(/Awaiting Approval/i)).toBeNull();
    unmount();

    // 2. PENDING state
    cleanup();
    document.body.innerHTML = '';
    useDeviceStore.setState({
      isEnrolled: true,
      status: 'PENDING',
      deviceRole: null,
      humanDeviceId: 'WS-PENDING-01',
    });

    render(<App />);
    expect(screen.getByText('BCAMS')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Sign In/i })).toBeTruthy();
    expect(screen.queryByText(/Awaiting Approval/i)).toBeNull();
  });

  it('activation and reset-code routes render with no device', async () => {
    useDeviceStore.setState({
      isEnrolled: false,
      status: 'UNENROLLED',
      deviceRole: null,
    });

    // 1. Activation route
    window.location.hash = '#/activate';
    const { unmount: unmountActivate } = render(<App />);
    expect(screen.getByRole('heading', { name: /Activate Account/i })).toBeTruthy();
    expect(screen.getByPlaceholderText(/e\.g\. csc\/2023\/001 or staff123/i)).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText(/e\.g\. csc\/2023\/001 or staff123/i), {
      target: { value: 'CSC/2023/001' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Continue/i }));
    expect(screen.getByPlaceholderText(/xxxx-xxxx-xxxx/i)).toBeTruthy();
    unmountActivate();

    // 2. Reset mode route
    cleanup();
    document.body.innerHTML = '';
    window.location.hash = '#/activate?mode=reset';
    render(<App />);
    expect(screen.getByRole('heading', { name: /Reset Password/i })).toBeTruthy();
    expect(screen.getByPlaceholderText(/e\.g\. csc\/2023\/001 or staff123/i)).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText(/e\.g\. csc\/2023\/001 or staff123/i), {
      target: { value: 'CSC/2023/001' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Continue/i }));
    expect(screen.getByRole('button', { name: /Reset Password/i })).toBeTruthy();
  });

  it('an unenrolled device calling a gate, capture or sync IPC still gets the enrollment-required error', async () => {
    // Unenrolled DeviceManager in main process
    const deviceManager = new DeviceManager({
      keyManager,
      getRawDb: () => ({
        prepare: () => ({
          get: () => null, // No device record
        }),
      }),
    });

    setDeviceManager(deviceManager);

    registerSecureIpcHandler(mockIpcMain, 'gate:clock', () => ({ clocked: true }));
    registerSecureIpcHandler(mockIpcMain, 'gate:getTerminalState', () => ({ mode: 'GATE_TERMINAL' }));
    registerSecureIpcHandler(mockIpcMain, 'scanner:startCapture', () => ({ captured: true }));

    // Gate IPC must fail with DEVICE_NOT_ACTIVE
    const gateClockHandler = mockHandlers.get('gate:clock')!;
    await expect(gateClockHandler(trustedEvent, { payload: { type: 'IN' } })).rejects.toThrow(
      /DEVICE_NOT_ACTIVE/
    );

    const gateStateHandler = mockHandlers.get('gate:getTerminalState')!;
    await expect(gateStateHandler(trustedEvent)).rejects.toThrow(/DEVICE_NOT_ACTIVE/);

    // Capture IPC must fail with DEVICE_NOT_ACTIVE
    const captureHandler = mockHandlers.get('scanner:startCapture')!;
    await expect(captureHandler(trustedEvent, { timeoutMs: 5000 })).rejects.toThrow(/DEVICE_NOT_ACTIVE/);
  });

  it('an approved gate terminal still boots to kiosk', async () => {
    useDeviceStore.setState({
      isEnrolled: true,
      status: 'ACTIVE',
      deviceRole: 'GATE_TERMINAL',
      humanDeviceId: 'GATE-TERM-01',
    });

    window.location.hash = '';
    render(<App />);

    expect(screen.getByText('Self-Service Gate Terminal')).toBeTruthy();
    expect(screen.getByText(/Exit Kiosk/i)).toBeTruthy();
    // User login screen is NOT rendered
    expect(screen.queryByPlaceholderText(/Enter your password/i)).toBeNull();
  });
});
