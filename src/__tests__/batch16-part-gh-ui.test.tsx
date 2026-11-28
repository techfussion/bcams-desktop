// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup, fireEvent, act } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { http, HttpResponse } from 'msw';
import { server } from './setup';
import { api } from '../api';
import { useDeviceStore } from '../stores/device-store';
import { useAuthStore } from '../stores/auth-store';
import { useSyncStore } from '../stores/sync-store';
import { GateAttendancePage } from '../pages/gate';
import { DeviceEnrollmentPage } from '../pages/device/enrollment';
import { LoginPage } from '../pages/auth/login';
import { App } from '../App';

function setupMockDesktop(overrides: Record<string, any> = {}) {
  const mockDesktop = {
    auth: {
      getAccessToken: vi.fn().mockResolvedValue('test-access-token'),
      refreshToken: vi.fn().mockResolvedValue('test-refreshed-token'),
      clearTokens: vi.fn().mockResolvedValue(undefined),
      hasSession: vi.fn().mockResolvedValue(true),
      ...overrides.auth,
    },
    scanner: {
      getStatus: vi.fn().mockResolvedValue({ connected: true, serial: 'ZK-TEST-001' }),
      ...overrides.scanner,
    },
    device: {
      getStatus: vi.fn().mockResolvedValue({ isEnrolled: true, status: 'ACTIVE' }),
      pollStatus: vi.fn().mockResolvedValue({ isEnrolled: true, status: 'ACTIVE' }),
      resetRegistration: vi.fn().mockResolvedValue({ success: true }),
      reportUnknown: vi.fn().mockResolvedValue({ status: 'DEVICE_UNKNOWN' }),
      onStatusChanged: vi.fn().mockReturnValue(() => {}),
      onUpdateRequired: vi.fn().mockReturnValue(() => {}),
      ...overrides.device,
    },
    gate: {
      getTerminalState: vi.fn().mockResolvedValue({ leaseExpired: false, leaseRemainingMs: 500000000, pendingEventsCount: 0 }),
      clock: vi.fn().mockResolvedValue({ success: true }),
      ...overrides.gate,
    },
    kiosk: {
      enter: vi.fn().mockResolvedValue({ success: true }),
      exit: vi.fn().mockResolvedValue({ success: true }),
      ...overrides.kiosk,
    },
    db: {
      getOutboxStatus: vi.fn().mockResolvedValue({ pending: 0, sending: 0, rejected: 0 }),
      wipeAndReset: vi.fn().mockResolvedValue({ success: true }),
      ...overrides.db,
    },
  };
  Object.defineProperty(window, 'bcamsDesktop', {
    value: mockDesktop,
    writable: true,
    configurable: true,
  });
  return mockDesktop;
}

function LocationProbe() {
  const loc = useLocation();
  return <div data-testid="current-route">{loc.pathname}</div>;
}

describe('Batch 16 Part G & H — Device Unknown UI, Routing, Strict Gate & Session Refusal', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    cleanup();
    window.location.hash = '';
    useAuthStore.setState({
      user: null,
      isAuthenticated: false,
      isLocked: false,
    });
    useSyncStore.setState({
      connection: 'online',
      pendingEvents: 0,
      pendingItems: [],
      flaggedItems: [],
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('keeps Gate Terminal in kiosk mode with one plain alert when DEVICE_UNKNOWN, blocks clocking, and exits cleanly with PIN', async () => {
    const unknownDeviceState = {
      isEnrolled: true,
      hasFetchedStatus: true,
      status: 'DEVICE_UNKNOWN' as const,
      deviceRole: 'GATE_TERMINAL' as const,
      deviceId: 'gate-unk-1',
      deviceName: 'Main Gate',
      unsyncedEventsCount: 2,
      registrationIssue: { code: 'DEVICE_NOT_FOUND', message: 'Device gate-unk-1 not found' },
      hasExitCode: true,
      kioskActive: true,
    };
    useDeviceStore.setState(unknownDeviceState);

    const gateClockSpy = vi.fn().mockRejectedValue(new Error('DEVICE_UNKNOWN'));
    const exitKioskSpy = vi.fn().mockResolvedValue({ success: true });
    setupMockDesktop({
      device: {
        getStatus: vi.fn().mockResolvedValue(unknownDeviceState),
        pollStatus: vi.fn().mockResolvedValue(unknownDeviceState),
      },
      kiosk: {
        enter: vi.fn().mockResolvedValue({ success: true }),
        exit: exitKioskSpy,
      },
      gate: {
        clock: gateClockSpy,
      },
    });

    render(
      <MemoryRouter initialEntries={['/gate']}>
        <LocationProbe />
        <Routes>
          <Route path="/gate" element={<GateAttendancePage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/device/enrollment" element={<DeviceEnrollmentPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText(/This gate terminal is not registered on the server/i)).toBeTruthy();
    });

    const clockBtn = screen.getByRole('button', { name: /Scan fingerprint to clock in or out/i }) as HTMLButtonElement;
    expect(clockBtn.disabled).toBe(true);
    expect(gateClockSpy).not.toHaveBeenCalled();

    // Exit Kiosk cleanly using offline admin PIN
    fireEvent.click(screen.getByRole('button', { name: /Exit kiosk/i }));
    const pinInput = await screen.findByLabelText(/Exit code|PIN/i);
    fireEvent.change(pinInput, { target: { value: '654321' } });
    fireEvent.submit(pinInput.closest('form')!);

    await waitFor(() => {
      expect(exitKioskSpy).toHaveBeenCalledWith('654321');
      expect(screen.getByTestId('current-route').textContent).toBe('/login');
    });

    // Sign In page shows Gate Access which navigates DEVICE_UNKNOWN directly to /device/enrollment
    const gateAccessBtn = await screen.findByRole('button', { name: /Gate Access/i });
    await act(async () => {
      fireEvent.click(gateAccessBtn);
    });

    await waitFor(() => {
      expect(screen.getByTestId('current-route').textContent).toBe('/device/enrollment');
      expect(screen.getByText(/Device Not Recognised on Server/i)).toBeTruthy();
      expect(screen.getByText(/2 unsynced local events/i)).toBeTruthy();
    });
  });

  it('DeviceEnrollmentPage warns before reset on unsynced events and allows Back to Sign In for Workstations', async () => {
    const unknownWsState = {
      isEnrolled: true,
      hasFetchedStatus: true,
      status: 'DEVICE_UNKNOWN' as const,
      deviceRole: 'WORKSTATION' as const,
      deviceId: 'ws-unk-1',
      deviceName: 'Workstation A',
      unsyncedEventsCount: 3,
      registrationIssue: { code: 'DEVICE_NOT_FOUND', message: 'Device ws-unk-1 not found' },
      kioskActive: false,
    };

    const resetSpy = vi.fn().mockImplementation(async () => {
      useDeviceStore.setState({
        isEnrolled: false,
        status: 'UNENROLLED',
        unsyncedEventsCount: 3,
      });
      return {
        success: true,
        preservedUnsyncedCount: 3,
        state: { isEnrolled: false, status: 'UNENROLLED', unsyncedEventsCount: 3 },
      };
    });

    useDeviceStore.setState(unknownWsState);
    setupMockDesktop({
      device: {
        getStatus: vi.fn().mockResolvedValue(unknownWsState),
        resetRegistration: resetSpy,
      },
    });

    render(
      <MemoryRouter initialEntries={['/device/enrollment']}>
        <LocationProbe />
        <Routes>
          <Route path="/device/enrollment" element={<DeviceEnrollmentPage />} />
          <Route path="/login" element={<LoginPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText(/Device Not Recognised on Server/i)).toBeTruthy();
    expect(screen.getByText(/3 unsynced local events/i)).toBeTruthy();

    // First click opens inline confirmation warning; second click executes reset
    fireEvent.click(screen.getByRole('button', { name: /Reset Device Registration/i }));
    const confirmBtn = await screen.findByRole('button', { name: /Confirm Reset \(3 Unsynced Kept Locally\)/i });

    await act(async () => {
      fireEvent.click(confirmBtn);
    });

    await waitFor(() => {
      expect(resetSpy).toHaveBeenCalledTimes(1);
    });

    // Back to Sign In remains clickable
    const backBtn = screen.getByRole('button', { name: /Back to Sign In/i });
    fireEvent.click(backBtn);
    await waitFor(() => {
      expect(screen.getByTestId('current-route').textContent).toBe('/login');
    });
  });

  it('Session Capturer Workstation routes to /device/enrollment when DEVICE_UNKNOWN', async () => {
    const unknownWs = {
      isEnrolled: true,
      hasFetchedStatus: true,
      status: 'DEVICE_UNKNOWN' as const,
      deviceRole: 'WORKSTATION' as const,
      deviceId: 'ws-unk-2',
      deviceName: 'Workstation Capturer',
      unsyncedEventsCount: 0,
      registrationIssue: { code: 'DEVICE_NOT_FOUND', message: 'Device ws-unk-2 not found' },
      hasExitCode: false,
      kioskActive: false,
    };
    const capUser = {
      id: 'cap-1',
      email: 'cap@bcams.edu',
      fullName: 'Student Capturer',
      role: 'student' as const,
      captureCapability: 'session_capture' as const,
      isSuperAdmin: false,
      isHOD: false,
    };

    setupMockDesktop({
      device: {
        getStatus: vi.fn().mockResolvedValue(unknownWs),
      },
    });
    server.use(
      http.get('*/auth/me', () => HttpResponse.json(capUser)),
    );

    useDeviceStore.setState(unknownWs);
    useAuthStore.setState({
      user: capUser as any,
      isAuthenticated: true,
      isLocked: false,
    });
    window.location.hash = '#/attendance/capture';

    render(<App />);

    await waitFor(() => {
      expect(screen.getByText(/Device Not Recognised on Server/i)).toBeTruthy();
    });
  });

  it('ApiClient only calls reportUnknown on confirmed code === DEVICE_NOT_FOUND, never on generic 404 or 502', async () => {
    const reportUnknownSpy = vi.fn().mockResolvedValue({ status: 'DEVICE_UNKNOWN' });
    setupMockDesktop({
      device: {
        reportUnknown: reportUnknownSpy,
      },
    });

    server.use(
      http.get('*/courses/generic-missing', () =>
        HttpResponse.json({ statusCode: 404, error: 'Not Found', message: 'Cannot GET /courses/generic-missing' }, { status: 404 }),
      ),
      http.get('*/courses/proxy-502', () =>
        new HttpResponse('<html><body>Bad Gateway</body></html>', { status: 502, headers: { 'Content-Type': 'text/html' } }),
      ),
      http.get('*/courses/confirmed-unknown', () =>
        HttpResponse.json({ statusCode: 401, error: 'Unauthorized', code: 'DEVICE_NOT_FOUND', message: 'Device missing' }, { status: 401 }),
      ),
    );

    await expect((api as any).request('/courses/generic-missing')).rejects.toThrow();
    expect(reportUnknownSpy).not.toHaveBeenCalled();

    await expect((api as any).request('/courses/proxy-502')).rejects.toThrow();
    expect(reportUnknownSpy).not.toHaveBeenCalled();

    await expect((api as any).request('/courses/confirmed-unknown')).rejects.toThrow();
    expect(reportUnknownSpy).toHaveBeenCalledWith({
      code: 'DEVICE_NOT_FOUND',
      message: 'Device missing',
    });
  });
});
