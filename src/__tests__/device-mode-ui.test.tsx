// @vitest-environment jsdom
/**
 * BCAMS Desktop — Device Mode & Enrollment UI Test Suite (C2.5 / Locked Decisions L3, L4)
 *
 * Verifies that:
 * - Unenrolled or Pending device renders DeviceEnrollmentPage
 * - GATE_TERMINAL mode renders GateAttendancePage directly with no user login required
 * - WORKSTATION mode blocks /gate navigation and routes to workstation shell
 * - Suspended banner renders when device is SUSPENDED
 * - Update required modal renders when minVersion requirement is triggered
 */

import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import { App } from '@/App';
import { useDeviceStore } from '@/stores/device-store';
import { useAuthStore } from '@/stores/auth-store';

describe('Device Mode & UI Trust Boundary Verification (C2.5 / L3, L4)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    cleanup();
    document.body.innerHTML = '';
    useAuthStore.setState({
      isAuthenticated: false,
      user: null,
      isLoading: false,
    });
  });

  afterEach(() => {
    cleanup();
    document.body.innerHTML = '';
    // Reset to default active workstation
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

  it('renders DeviceEnrollmentPage when device is UNENROLLED', async () => {
    useDeviceStore.setState({
      isEnrolled: false,
      status: 'UNENROLLED',
      deviceRole: null,
    });

    render(<App />);

    expect(screen.getByText('BCAMS Device Registration')).toBeTruthy();
    expect(screen.getByPlaceholderText('XXXX-XXXX-XX')).toBeTruthy();
    expect(screen.getByText('Enroll & Bind Device')).toBeTruthy();
  });

  it('renders pending approval screen with fingerprint when status is PENDING', async () => {
    useDeviceStore.setState({
      isEnrolled: true,
      status: 'PENDING',
      deviceRole: null,
      humanDeviceId: 'WS-E2E-99',
      publicKeyFingerprint: '0b68-caa7-5a88-af39',
      scannerSerial: 'ZK-4500-LIVE',
    });

    render(<App />);

    expect(screen.getByText('Awaiting Administrator Approval')).toBeTruthy();
    expect(screen.getByText('WS-E2E-99')).toBeTruthy();
    expect(screen.getByText('0b68-caa7-5a88-af39')).toBeTruthy();
    expect(screen.getByText('Check Approval Status Now')).toBeTruthy();
  });

  it('renders Gate Terminal directly in GATE_TERMINAL mode without user login screen', async () => {
    useDeviceStore.setState({
      isEnrolled: true,
      status: 'ACTIVE',
      deviceRole: 'GATE_TERMINAL',
      humanDeviceId: 'GATE-01',
    });

    window.location.hash = '#/gate';
    render(<App />);

    expect(screen.getByText('Self-Service Gate Terminal')).toBeTruthy();
    expect(screen.getByText(/Exit Kiosk/i)).toBeTruthy();
    // User login screen is NOT rendered
    expect(screen.queryByPlaceholderText(/Enter your password/i)).toBeNull();
  });

  it('redirects /gate to dashboard or login in WORKSTATION mode', async () => {
    useDeviceStore.setState({
      isEnrolled: true,
      status: 'ACTIVE',
      deviceRole: 'WORKSTATION',
    });

    window.location.hash = '#/gate';
    render(<App />);

    // Since workstation mode prohibits gate turnstile, /gate redirects and shows LoginPage (unauthenticated)
    await waitFor(() => {
      expect(screen.getByText('BCAMS')).toBeTruthy();
      expect(screen.queryByText('Self-Service Gate Terminal')).toBeNull();
    });
  });

  it('renders DeviceSuspendedBanner when status is SUSPENDED', async () => {
    useDeviceStore.setState({
      isEnrolled: true,
      status: 'SUSPENDED',
      deviceRole: 'WORKSTATION',
      humanDeviceId: 'WS-TEST-01',
    });

    window.location.hash = '#/login';
    render(<App />);

    expect(screen.getByText('Device Suspended')).toBeTruthy();
    expect(screen.getByText(/administrative suspension/i)).toBeTruthy();
  });

  it('renders UpdateRequiredModal when updateRequired is flagged', async () => {
    useDeviceStore.setState({
      isEnrolled: true,
      status: 'ACTIVE',
      deviceRole: 'WORKSTATION',
      updateRequired: true,
      minVersion: '2.0.0',
      appVersion: '1.0.0',
    });

    window.location.hash = '#/login';
    render(<App />);

    expect(screen.getByText('Software Update Required')).toBeTruthy();
    expect(screen.getByText('2.0.0')).toBeTruthy();
  });
});
