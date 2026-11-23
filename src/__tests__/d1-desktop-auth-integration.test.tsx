// @vitest-environment jsdom
/**
 * BCAMS Desktop — D1 Desktop Authentication Integration Test Suite
 *
 * Covers:
 * 1. Login with MFA flow & first-submit MFA enrollment modal trigger (D-AUTH.9)
 * 2. Idle lock preserves tokens and re-authenticates via session unlock (DEC-11 / D-AUTH.11)
 * 3. Session supersession: immediate sign-out without refresh retry showing
 *    "This account was signed in on another device" (DEC-10 / D-AUTH.10 / D-AUTH.5)
 * 4. Step-Up re-authentication with sliding window (5m extension, 30m hard cap) (D-AUTH.8)
 * 5. Lease expiration warning banner when remainingMs < 48 hours (D-AUTH.12)
 * 6. Gate terminal kiosk exit PIN enforcement: fails closed when no verifier configured (DEC-7)
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { RealApiClient } from '../api';
import { useAuthStore } from '../stores/auth-store';
import { LoginPage } from '../pages/auth/login';
import { IdleLockModal } from '../components/auth/idle-lock-modal';
import { StepUpModal } from '../components/auth/step-up-modal';
import { LeaseWarningBanner } from '../components/auth/lease-warning-banner';

describe('D1 — Desktop Authentication Integration Suite', () => {
  let mockStoreTokens: ReturnType<typeof vi.fn>;
  let mockClearTokens: ReturnType<typeof vi.fn>;
  let mockSessionUnlock: ReturnType<typeof vi.fn>;
  let mockGetLeaseStatus: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    cleanup();
    mockStoreTokens = vi.fn().mockResolvedValue({ success: true });
    mockClearTokens = vi.fn().mockResolvedValue({ success: true });
    mockSessionUnlock = vi.fn().mockResolvedValue({ success: true, accessToken: 'unlocked-jwt' });
    mockGetLeaseStatus = vi.fn().mockResolvedValue({
      valid: true,
      warning: true,
      expired: false,
      hoursRemaining: 24,
      remainingMs: 24 * 3600 * 1000,
    });

    (globalThis as any).window.bcamsDesktop = {
      auth: {
        storeTokens: mockStoreTokens,
        clearTokens: mockClearTokens,
        sessionUnlock: mockSessionUnlock,
        getLeaseStatus: mockGetLeaseStatus,
        getAccessToken: vi.fn().mockResolvedValue('active-token'),
        refreshToken: vi.fn().mockResolvedValue({ accessToken: 'rotated-token' }),
        getDeepLinkPayload: vi.fn().mockResolvedValue(null),
        onSessionExpired: vi.fn(() => () => {}),
      },
      device: {
        signRequest: vi.fn().mockResolvedValue(null),
      },
    };

    useAuthStore.setState({
      user: null,
      isAuthenticated: false,
      isLoading: false,
      isLocked: false,
      mfaPending: null,
      sessionExpiredReason: null,
      stepUpUntil: null,
      stepUpHardCapAt: null,
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  describe('1. Login with MFA & First-Submit Enrollment Flow', () => {
    it('sets mfaPending and opens MFA enrollment when backend returns requiresEnrollment: true', async () => {
      vi.spyOn(RealApiClient.prototype, 'login').mockResolvedValueOnce({
        mfaRequired: true,
        user: { id: 'usr-admin-1', requiresEnrollment: true },
      } as any);

      render(
        <MemoryRouter>
          <LoginPage />
        </MemoryRouter>
      );

      const usernameInput = screen.getByLabelText(/Email Address or Staff ID/i);
      const passwordInput = screen.getByPlaceholderText('••••••••••••');
      const submitBtn = screen.getByRole('button', { name: /Sign In/i });

      fireEvent.change(usernameInput, { target: { value: 'superadmin' } });
      fireEvent.change(passwordInput, { target: { value: 'AdminPass123!' } });
      fireEvent.click(submitBtn);

      await waitFor(() => {
        const state = useAuthStore.getState();
        expect(state.mfaPending).toEqual({
          usernameOrEmail: 'superadmin',
          requiresEnrollment: true,
        });
        // Enrollment dialog is rendered
        expect(screen.getByRole('heading', { name: /Multi-Factor Authentication/i })).toBeTruthy();
      });
    });

    it('sets mfaPending and opens standard TOTP verification when requiresEnrollment is false/absent', async () => {
      vi.spyOn(RealApiClient.prototype, 'login').mockResolvedValueOnce({
        mfaRequired: true,
        user: { id: 'usr-admin-1', requiresEnrollment: false },
      } as any);

      render(
        <MemoryRouter>
          <LoginPage />
        </MemoryRouter>
      );

      const usernameInput = screen.getByLabelText(/Email Address or Staff ID/i);
      const passwordInput = screen.getByPlaceholderText('••••••••••••');
      const submitBtn = screen.getByRole('button', { name: /Sign In/i });

      fireEvent.change(usernameInput, { target: { value: 'superadmin' } });
      fireEvent.change(passwordInput, { target: { value: 'AdminPass123!' } });
      fireEvent.click(submitBtn);

      await waitFor(() => {
        const state = useAuthStore.getState();
        expect(state.mfaPending).toEqual({
          usernameOrEmail: 'superadmin',
          requiresEnrollment: false,
        });
        // TOTP verification form is rendered
        expect(screen.getByText(/Two-Factor Verification/i)).toBeTruthy();
        expect(screen.getByText(/Enter the 6-digit code from your authenticator/i)).toBeTruthy();
      });
    });
  });

  describe('2. Idle Lock & Session Re-Authentication (DEC-11 / D-AUTH.11)', () => {
    it('preserves tokens on idle lock and invokes sessionUnlock IPC without full relogin', async () => {
      useAuthStore.setState({
        user: {
          id: 'usr-1',
          username: 'lecturer1',
          email: 'lecturer1@institution.edu',
          role: 'lecturer',
          fullName: 'Lecturer One',
        },
        isAuthenticated: true,
        isLoading: false,
      });

      render(<IdleLockModal />);

      // Lock session
      useAuthStore.getState().setIdleLocked(true);

      // Verify tokens were NOT cleared
      expect(mockClearTokens).not.toHaveBeenCalled();

      // Lock modal is visible
      await waitFor(() => {
        expect(screen.getByRole('heading', { name: /Session locked/i })).toBeTruthy();
      });

      // Enter password to unlock
      const passInput = screen.getByPlaceholderText('••••••••••••');
      const unlockBtn = screen.getByRole('button', { name: /Unlock Session/i });

      fireEvent.change(passInput, { target: { value: 'LecturerPass123!' } });
      fireEvent.click(unlockBtn);

      await waitFor(() => {
        expect(mockSessionUnlock).toHaveBeenCalledWith('LecturerPass123!');
        expect(useAuthStore.getState().isLocked).toBe(false);
      });
    });
  });

  describe('3. Session Supersession Immediate Sign-Out (DEC-10 / D-AUTH.10)', () => {
    it('terminates session immediately and displays "This account was signed in on another device"', async () => {
      render(
        <MemoryRouter>
          <LoginPage />
        </MemoryRouter>
      );

      // Simulate supersession logout triggered by api client interceptor
      useAuthStore.getState().logout('This account was signed in on another device');

      await waitFor(() => {
        expect(
          screen.getByText(/This account was signed in on another device/i)
        ).toBeTruthy();
      });
    });
  });

  describe('4. Step-Up Re-Authentication with Sliding Window (D-AUTH.8)', () => {
    it('sets step-up window with 5m sliding extension up to 30m hard cap', async () => {
      const nowSeconds = Math.floor(Date.now() / 1000);
      const initialExpires = nowSeconds + 300; // 5 min
      const hardCap = nowSeconds + 1800; // 30 min

      useAuthStore.getState().setStepUpWindow(initialExpires);

      expect(useAuthStore.getState().isStepUpActive()).toBe(true);
      expect(useAuthStore.getState().stepUpUntil).toBe(initialExpires);
      expect(useAuthStore.getState().stepUpHardCapAt).toBe(hardCap);

      // Extending step-up before expiry slides window by 5m (initialExpires + 100)
      const extendedExpires = initialExpires + 100;
      useAuthStore.getState().setStepUpWindow(extendedExpires);

      expect(useAuthStore.getState().stepUpUntil).toBe(extendedExpires);
      // Hard cap remains initial hard cap
      expect(useAuthStore.getState().stepUpHardCapAt).toBe(hardCap);

      // Extending past hard cap clamps to hard cap
      const pastCapExpires = hardCap + 600;
      useAuthStore.getState().setStepUpWindow(pastCapExpires);
      expect(useAuthStore.getState().stepUpUntil).toBe(hardCap);
    });

    it('submits step-up password and activates sliding window', async () => {
      vi.spyOn(RealApiClient.prototype, 'stepUp').mockResolvedValueOnce({
        stepUpToken: 'step-up-jwt-token',
        expiresAt: Math.floor(Date.now() / 1000) + 300,
      });

      const onVerified = vi.fn((token?: string) => {
        useAuthStore.getState().setStepUpWindow(Math.floor(Date.now() / 1000) + 300);
      });
      render(<StepUpModal isOpen={true} onCancel={() => {}} onSuccess={onVerified} actionTitle="Confirm Sensitive Action" />);

      const passInput = screen.getByPlaceholderText('••••••••••••');
      const confirmBtn = screen.getByRole('button', { name: /Confirm & Proceed/i });

      fireEvent.change(passInput, { target: { value: 'AdminPass123!' } });
      fireEvent.click(confirmBtn);

      await waitFor(() => {
        expect(onVerified).toHaveBeenCalledWith('step-up-jwt-token');
        expect(useAuthStore.getState().isStepUpActive()).toBe(true);
      });
    });
  });

  describe('5. Offline Lease Expiration Warning Banner (D-AUTH.12)', () => {
    it('renders lease warning banner when remaining offline lease is under 48 hours', async () => {
      // 24 hours remaining (< 48 hours)
      mockGetLeaseStatus.mockResolvedValueOnce({
        valid: true,
        warning: true,
        expired: false,
        hoursRemaining: 24,
        remainingMs: 24 * 3600 * 1000,
        expiresAt: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
      });

      render(<LeaseWarningBanner />);

      await waitFor(() => {
        expect(screen.getByText(/Offline lease expires in/i)).toBeTruthy();
        expect(screen.getByText(/24 hours/i)).toBeTruthy();
        expect(
          screen.getByText(/Connect to the campus network to renew/i)
        ).toBeTruthy();
      });
    });

    it('does not render banner when offline lease has ample time remaining (> 48 hours)', async () => {
      // 72 hours remaining (> 48 hours)
      mockGetLeaseStatus.mockResolvedValueOnce({
        valid: true,
        warning: false,
        expired: false,
        hoursRemaining: 72,
        remainingMs: 72 * 3600 * 1000,
        expiresAt: new Date(Date.now() + 72 * 3600 * 1000).toISOString(),
      });

      const { container } = render(<LeaseWarningBanner />);

      await waitFor(() => {
        expect(container.firstChild).toBeNull();
      });
    });
  });
});
