// @vitest-environment jsdom
import React from 'react';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { LoginPage } from '../pages/auth/login';
import { useDeviceStore } from '../stores/device-store';

describe('Login Page — Gate Access Button Routing Verification', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useDeviceStore.setState({
      deviceId: null,
      deviceRole: null,
      status: 'UNENROLLED',
      isEnrolled: false,
      publicKeyFingerprint: null,
      scannerSerial: null,
      assignedLocation: null,
      error: null,
      isLoading: false,
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('routes unenrolled device to /device/enrollment', async () => {
    useDeviceStore.setState({
      isEnrolled: false,
      status: 'UNENROLLED',
      fetchStatus: vi.fn().mockResolvedValue(undefined),
    });

    render(
      <MemoryRouter initialEntries={['/login']}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/device/enrollment" element={<div>Device Enrollment Screen</div>} />
          <Route path="/gate" element={<div>Gate Kiosk Screen</div>} />
        </Routes>
      </MemoryRouter>
    );

    const gateBtn = screen.getByRole('button', { name: /Gate Access/i });
    fireEvent.click(gateBtn);

    await waitFor(() => {
      expect(screen.getByText('Device Enrollment Screen')).toBeTruthy();
    });
  });

  it('routes pending device to /device/enrollment', async () => {
    useDeviceStore.setState({
      isEnrolled: true,
      status: 'PENDING',
      deviceRole: 'GATE_TERMINAL',
      fetchStatus: vi.fn().mockResolvedValue(undefined),
    });

    render(
      <MemoryRouter initialEntries={['/login']}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/device/enrollment" element={<div>Device Enrollment Screen</div>} />
          <Route path="/gate" element={<div>Gate Kiosk Screen</div>} />
        </Routes>
      </MemoryRouter>
    );

    const gateBtn = screen.getByRole('button', { name: /Gate Access/i });
    fireEvent.click(gateBtn);

    await waitFor(() => {
      expect(screen.getByText('Device Enrollment Screen')).toBeTruthy();
    });
  });

  it('blocks suspended device with clear error message', async () => {
    useDeviceStore.setState({
      isEnrolled: true,
      status: 'SUSPENDED',
      deviceRole: 'GATE_TERMINAL',
      fetchStatus: vi.fn().mockResolvedValue(undefined),
    });

    render(
      <MemoryRouter initialEntries={['/login']}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/gate" element={<div>Gate Kiosk Screen</div>} />
        </Routes>
      </MemoryRouter>
    );

    const gateBtn = screen.getByRole('button', { name: /Gate Access/i });
    fireEvent.click(gateBtn);

    await waitFor(() => {
      expect(screen.getByText(/Device is suspended\. Gate access is disabled until reinstated by an administrator\./i)).toBeTruthy();
      expect(screen.queryByText('Gate Kiosk Screen')).toBeNull();
    });
  });

  it('blocks revoked device with clear error message', async () => {
    useDeviceStore.setState({
      isEnrolled: true,
      status: 'REVOKED',
      deviceRole: 'GATE_TERMINAL',
      fetchStatus: vi.fn().mockResolvedValue(undefined),
    });

    render(
      <MemoryRouter initialEntries={['/login']}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/gate" element={<div>Gate Kiosk Screen</div>} />
        </Routes>
      </MemoryRouter>
    );

    const gateBtn = screen.getByRole('button', { name: /Gate Access/i });
    fireEvent.click(gateBtn);

    await waitFor(() => {
      expect(screen.getByText(/Device has been cryptographically revoked\. Gate access is permanently disabled\./i)).toBeTruthy();
      expect(screen.queryByText('Gate Kiosk Screen')).toBeNull();
    });
  });

  it('blocks active WORKSTATION and instructs that a Gate Terminal is required', async () => {
    useDeviceStore.setState({
      isEnrolled: true,
      status: 'ACTIVE',
      deviceRole: 'WORKSTATION',
      fetchStatus: vi.fn().mockResolvedValue(undefined),
    });

    render(
      <MemoryRouter initialEntries={['/login']}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/gate" element={<div>Gate Kiosk Screen</div>} />
        </Routes>
      </MemoryRouter>
    );

    const gateBtn = screen.getByRole('button', { name: /Gate Access/i });
    fireEvent.click(gateBtn);

    await waitFor(() => {
      expect(screen.getByText(/This device is registered as a Workstation\. Gate Access requires a Gate Terminal\./i)).toBeTruthy();
      expect(screen.queryByText('Gate Kiosk Screen')).toBeNull();
    });
  });

  it('navigates active GATE_TERMINAL to /gate kiosk successfully', async () => {
    useDeviceStore.setState({
      isEnrolled: true,
      status: 'ACTIVE',
      deviceRole: 'GATE_TERMINAL',
      fetchStatus: vi.fn().mockResolvedValue(undefined),
    });

    render(
      <MemoryRouter initialEntries={['/login']}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/gate" element={<div>Gate Kiosk Screen</div>} />
        </Routes>
      </MemoryRouter>
    );

    const gateBtn = screen.getByRole('button', { name: /Gate Access/i });
    fireEvent.click(gateBtn);

    await waitFor(() => {
      expect(screen.getByText('Gate Kiosk Screen')).toBeTruthy();
    });
  });
});
