// @vitest-environment jsdom
/**
 * BCAMS Desktop — MSW-Based Authentication UI Test Suite (C2.R3 / Item 17)
 *
 * Verifies all authentication UI flows against Mock Service Worker (MSW):
 * 1. Login screen: valid credentials, rejection of arbitrary credentials, absence of auto-login
 * 2. Activation screen: deep link token, manual invitation token, 12-char activation code with identifier
 * 3. Forgot password screen: email reset dispatch and confirmation
 * 4. Reset password screen: token confirmation and password update
 * 5. MFA enrollment & verification modal: QR secret setup, recovery codes copy, TOTP verification
 * 6. Step-Up modal: administrative re-authentication and step-up token receipt
 * 7. Idle lock: token purge, modal display, password re-auth unlock, and logout
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { useAuthStore } from '../stores/auth-store';

// Pages & Components
import { LoginPage } from '../pages/auth/login';
import { ActivatePage } from '../pages/auth/activate';
import { ForgotPasswordPage } from '../pages/auth/forgot-password';
import { ResetPasswordPage } from '../pages/auth/reset-password';
import { MfaEnrollmentModal } from '../components/auth/mfa-enrollment-modal';
import { StepUpModal } from '../components/auth/step-up-modal';
import { IdleLockModal } from '../components/auth/idle-lock-modal';

describe('MSW Authentication UI Flow Suite (Item 17 / L7 / L8)', () => {
  let mockStoreTokens: ReturnType<typeof vi.fn>;
  let mockClearTokens: ReturnType<typeof vi.fn>;
  let mockGetDeepLinkPayload: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    cleanup();
    mockStoreTokens = vi.fn().mockResolvedValue({ success: true });
    mockClearTokens = vi.fn().mockResolvedValue({ success: true });
    mockGetDeepLinkPayload = vi.fn().mockResolvedValue(null);

    (globalThis as any).window.bcamsDesktop = {
      auth: {
        storeTokens: mockStoreTokens,
        clearTokens: mockClearTokens,
        getAccessToken: vi.fn().mockResolvedValue('test-access-token'),
        refreshToken: vi.fn().mockResolvedValue({ accessToken: 'new-token' }),
        getDeepLinkPayload: mockGetDeepLinkPayload,
        onSessionExpired: vi.fn(() => () => {}),
      },
      device: {
        signRequest: vi.fn().mockResolvedValue(null),
      },
    };

    // Clipboard mock
    Object.assign(navigator, {
      clipboard: {
        writeText: vi.fn().mockResolvedValue(undefined),
      },
    });

    useAuthStore.setState({
      user: null,
      isAuthenticated: false,
      isLoading: false,
      isLocked: false,
      mfaPending: null,
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  // ─── 1. LOGIN SCREEN ────────────────────────────────────────────────────────
  describe('1. Login Screen & Credential Validation', () => {
    it('proves auto-login on mount is absent and arbitrary credentials are rejected', async () => {
      render(
        <MemoryRouter initialEntries={['/login']}>
          <LoginPage />
        </MemoryRouter>
      );

      // 1. Initial state is unauthenticated: auto-login did NOT occur
      expect(useAuthStore.getState().isAuthenticated).toBe(false);
      expect(useAuthStore.getState().user).toBeNull();

      // 2. Submit arbitrary / invalid credentials
      const usernameInput = screen.getByLabelText(/Email Address or Staff ID/i);
      const passwordInput = screen.getByLabelText(/^Password$/i);
      const submitBtn = screen.getByRole('button', { name: /Sign In/i });

      fireEvent.change(usernameInput, { target: { value: 'invalid' } });
      fireEvent.change(passwordInput, { target: { value: 'wrongpassword' } });
      fireEvent.click(submitBtn);

      // 3. Error alert is shown; store remains unauthenticated
      await waitFor(() => {
        expect(screen.getByText(/Invalid credentials/i)).toBeTruthy();
      });
      expect(useAuthStore.getState().isAuthenticated).toBe(false);
      expect(mockStoreTokens).not.toHaveBeenCalled();
    });

    it('authenticates successfully with valid credentials and stores tokens in main process', async () => {
      render(
        <MemoryRouter initialEntries={['/login']}>
          <LoginPage />
        </MemoryRouter>
      );

      const usernameInput = screen.getByLabelText(/Email Address or Staff ID/i);
      const passwordInput = screen.getByLabelText(/^Password$/i);
      const submitBtn = screen.getByRole('button', { name: /Sign In/i });

      fireEvent.change(usernameInput, { target: { value: 'admin@institution.edu' } });
      fireEvent.change(passwordInput, { target: { value: 'AdminPass123!' } });
      fireEvent.click(submitBtn);

      await waitFor(() => {
        expect(useAuthStore.getState().isAuthenticated).toBe(true);
      });

      // IPC storeTokens called with access and refresh tokens
      expect(mockStoreTokens).toHaveBeenCalledWith('test-jwt-access-token', 'test-jwt-refresh-token');
      expect(useAuthStore.getState().user?.email).toContain('admin@institution.edu');
    });
  });

  // ─── 2. ACTIVATION SCREEN ───────────────────────────────────────────────────
  describe('2. Account Activation Paths', () => {
    it('activates account via deep-link pre-populated token', async () => {
      mockGetDeepLinkPayload.mockResolvedValue({
        action: 'activate',
        token: 'deep-link-secret-token-123',
      });

      render(
        <MemoryRouter initialEntries={['/activate']}>
          <ActivatePage />
        </MemoryRouter>
      );

      // Deep link payload automatically populates the token field
      await waitFor(() => {
        const tokenInput = screen.getByPlaceholderText('Paste 64-character token from invitation') as HTMLInputElement;
        expect(tokenInput.value).toBe('deep-link-secret-token-123');
      });

      const passInputs = screen.getAllByPlaceholderText('••••••••••••');
      const submitBtn = screen.getByRole('button', { name: /Activate Account/i });

      fireEvent.change(passInputs[0], { target: { value: 'ComplexPassword123!' } });
      fireEvent.change(passInputs[1], { target: { value: 'ComplexPassword123!' } });
      fireEvent.click(submitBtn);

      await waitFor(() => {
        expect(screen.getByText(/Account successfully activated/i)).toBeTruthy();
      });
    });

    it('activates account via manual invitation token entry and rejects invalid token', async () => {
      render(
        <MemoryRouter initialEntries={['/activate']}>
          <ActivatePage />
        </MemoryRouter>
      );

      const tokenInput = screen.getByPlaceholderText('Paste 64-character token from invitation');
      const passInputs = screen.getAllByPlaceholderText('••••••••••••');
      const submitBtn = screen.getByRole('button', { name: /Activate Account/i });

      // Attempt with invalid token
      fireEvent.change(tokenInput, { target: { value: 'invalid-token' } });
      fireEvent.change(passInputs[0], { target: { value: 'ComplexPassword123!' } });
      fireEvent.change(passInputs[1], { target: { value: 'ComplexPassword123!' } });
      fireEvent.click(submitBtn);

      await waitFor(() => {
        expect(screen.getByText(/Invalid or expired invitation token/i)).toBeTruthy();
      });

      // Submit with valid invitation token
      fireEvent.change(tokenInput, { target: { value: 'valid-invitation-token' } });
      fireEvent.click(submitBtn);

      await waitFor(() => {
        expect(screen.getByText(/Account successfully activated/i)).toBeTruthy();
      });
    });

    it('activates account via 12-character activation code with identifier confirmation', async () => {
      render(
        <MemoryRouter initialEntries={['/activate']}>
          <ActivatePage />
        </MemoryRouter>
      );

      // Switch to Activation Code tab (Radix triggers on pointerDown/click)
      const codeTab = screen.getByRole('tab', { name: /Activation Code/i });
      fireEvent.pointerDown(codeTab);
      fireEvent.click(codeTab);

      const idInput = await screen.findByPlaceholderText('e.g. CSC/2021/001 or STF-102');
      const codeInput = screen.getByPlaceholderText('XXXX-XXXX-XXXX');
      const passInputs = screen.getAllByPlaceholderText('••••••••••••');
      const submitBtn = screen.getByRole('button', { name: /Activate Account/i });

      // Attempt invalid code length (e.g. 5 chars)
      fireEvent.change(idInput, { target: { value: 'STF/2026/042' } });
      fireEvent.change(codeInput, { target: { value: 'SHORT' } });
      fireEvent.change(passInputs[0], { target: { value: 'ComplexPassword123!' } });
      fireEvent.change(passInputs[1], { target: { value: 'ComplexPassword123!' } });
      fireEvent.click(submitBtn);

      await waitFor(() => {
        expect(screen.getByText(/Invalid 12-character activation code/i)).toBeTruthy();
      });

      // Submit valid 12-character code
      fireEvent.change(codeInput, { target: { value: 'ABCD-1234-EFGH' } });
      fireEvent.click(submitBtn);

      await waitFor(() => {
        expect(screen.getByText(/Account successfully activated/i)).toBeTruthy();
      });
    });
  });

  // ─── 3. FORGOT PASSWORD SCREEN ──────────────────────────────────────────────
  describe('3. Forgot Password Screen', () => {
    it('dispatches reset request via institutional email', async () => {
      render(
        <MemoryRouter initialEntries={['/forgot-password']}>
          <ForgotPasswordPage />
        </MemoryRouter>
      );

      const emailInput = screen.getByPlaceholderText('user@institution.edu');
      const submitBtn = screen.getByRole('button', { name: /Send Reset Link/i });

      fireEvent.change(emailInput, { target: { value: 'lecturer@institution.edu' } });
      fireEvent.click(submitBtn);

      await waitFor(() => {
        expect(screen.getByText(/Check Your Email/i)).toBeTruthy();
        expect(screen.getByText(/If an active account exists/i)).toBeTruthy();
      });
    });
  });

  // ─── 4. RESET PASSWORD SCREEN ───────────────────────────────────────────────
  describe('4. Reset Password Screen', () => {
    it('resets password with token from deep-link or manual entry', async () => {
      mockGetDeepLinkPayload.mockResolvedValue({
        action: 'reset-password',
        token: 'valid-reset-token',
      });

      render(
        <MemoryRouter initialEntries={['/reset-password']}>
          <ResetPasswordPage />
        </MemoryRouter>
      );

      await waitFor(() => {
        const tokenInput = screen.getByPlaceholderText('Paste reset token from email') as HTMLInputElement;
        expect(tokenInput.value).toBe('valid-reset-token');
      });

      const passInputs = screen.getAllByPlaceholderText('••••••••••••');
      const submitBtn = screen.getByRole('button', { name: /Reset Password/i });

      fireEvent.change(passInputs[0], { target: { value: 'BrandNewSecurePass123!' } });
      fireEvent.change(passInputs[1], { target: { value: 'BrandNewSecurePass123!' } });
      fireEvent.click(submitBtn);

      await waitFor(() => {
        expect(screen.getByText(/Password reset successfully/i)).toBeTruthy();
      });
    });

    it('rejects invalid reset token with error message', async () => {
      render(
        <MemoryRouter initialEntries={['/reset-password']}>
          <ResetPasswordPage />
        </MemoryRouter>
      );

      const tokenInput = screen.getByPlaceholderText('Paste reset token from email');
      const passInputs = screen.getAllByPlaceholderText('••••••••••••');
      const submitBtn = screen.getByRole('button', { name: /Reset Password/i });

      fireEvent.change(tokenInput, { target: { value: 'invalid' } });
      fireEvent.change(passInputs[0], { target: { value: 'BrandNewSecurePass123!' } });
      fireEvent.change(passInputs[1], { target: { value: 'BrandNewSecurePass123!' } });
      fireEvent.click(submitBtn);

      await waitFor(() => {
        expect(screen.getByText(/Invalid or expired reset token/i)).toBeTruthy();
      });
    });
  });

  // ─── 5. MFA ENROLLMENT & VERIFICATION MODAL ─────────────────────────────────
  describe('5. MFA Enrollment & Verification Modal', () => {
    it('renders setup secret, copies recovery codes, and verifies TOTP code', async () => {
      const onCompleted = vi.fn();

      render(
        <MfaEnrollmentModal
          isOpen={true}
          onCompleted={onCompleted}
        />
      );

      // Displays secret key and recovery codes from /auth/mfa/setup
      await waitFor(() => {
        expect(screen.getByText('JBSWY3DPEHPK3PXP')).toBeTruthy();
        expect(screen.getByText('REC-001')).toBeTruthy();
        expect(screen.getByText('REC-010')).toBeTruthy();
      });

      // Copy recovery codes to clipboard
      const copyBtn = screen.getByRole('button', { name: /Copy Codes/i });
      fireEvent.click(copyBtn);
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(expect.stringContaining('REC-001\nREC-002'));

      // Check the acknowledgement checkbox
      const ackCheckbox = screen.getByLabelText(/I have saved/i);
      fireEvent.click(ackCheckbox);

      // Test invalid TOTP code
      const totpInput = screen.getByPlaceholderText('000000');
      const verifyBtn = screen.getByRole('button', { name: /Verify & Enable MFA/i });

      fireEvent.change(totpInput, { target: { value: '999999' } });
      fireEvent.click(verifyBtn);

      await waitFor(() => {
        expect(screen.getByText(/Invalid 6-digit TOTP code/i)).toBeTruthy();
      });
      expect(onCompleted).not.toHaveBeenCalled();

      // Submit valid TOTP code
      fireEvent.change(totpInput, { target: { value: '123456' } });
      fireEvent.click(verifyBtn);

      await waitFor(() => {
        expect(onCompleted).toHaveBeenCalledTimes(1);
      });
    });
  });

  // ─── 6. STEP-UP MODAL ───────────────────────────────────────────────────────
  describe('6. Step-Up Authentication Modal', () => {
    it('prompts for password and returns server step-up JWT token', async () => {
      const onSuccess = vi.fn();

      render(
        <StepUpModal
          isOpen={true}
          actionTitle="Export Sensitive Ledger"
          onSuccess={onSuccess}
          onCancel={vi.fn()}
        />
      );

      expect(screen.getByText(/Step-Up Re-Authentication/i)).toBeTruthy();
      expect(screen.getByText('Export Sensitive Ledger')).toBeTruthy();

      const passInput = screen.getByPlaceholderText('••••••••••••');
      const submitBtn = screen.getByRole('button', { name: /Confirm & Proceed/i });

      fireEvent.change(passInput, { target: { value: 'AdminPass123!' } });
      fireEvent.click(submitBtn);

      await waitFor(() => {
        expect(onSuccess).toHaveBeenCalledWith('step-up-tok-xyz');
      });
    });
  });

  // ─── 7. IDLE LOCK MODAL ─────────────────────────────────────────────────────
  describe('7. Idle Lock & Session Re-authentication', () => {
    it('clears in-memory token on lock, displays lock modal, and unlocks with re-auth', async () => {
      // 1. Establish authenticated active session
      useAuthStore.setState({
        user: {
          id: 'usr-admin-1',
          username: 'superadmin',
          email: 'admin@institution.edu',
          role: 'super_admin',
          fullName: 'System Administrator',
        },
        isAuthenticated: true,
        isLoading: false,
        isLocked: false,
      });

      render(
        <MemoryRouter>
          <IdleLockModal />
        </MemoryRouter>
      );

      // Initially unlocked: modal is not rendered
      expect(screen.queryByText(/Session Locked/i)).toBeNull();

      // 2. Trigger idle lock timeout
      useAuthStore.getState().setIdleLocked(true);

      // In-memory token was purged via clearTokens IPC
      expect(mockClearTokens).toHaveBeenCalled();

      // Modal is now visible
      await waitFor(() => {
        expect(screen.getByText(/Session Locked/i)).toBeTruthy();
        expect(screen.getByText('superadmin')).toBeTruthy();
      });

      // 3. Test failed unlock attempt (empty password)
      const passInput = screen.getByPlaceholderText('••••••••••••');
      const unlockBtn = screen.getByRole('button', { name: /Unlock Session/i });

      fireEvent.change(passInput, { target: { value: '' } });
      fireEvent.click(unlockBtn);
      await waitFor(() => {
        expect(screen.getByText(/Please enter your password to unlock/i)).toBeTruthy();
      });
      expect(useAuthStore.getState().isLocked).toBe(true);

      // 4. Valid unlock re-authenticates with server and restores tokens
      fireEvent.change(passInput, { target: { value: 'AdminPass123!' } });
      fireEvent.click(unlockBtn);

      await waitFor(() => {
        expect(useAuthStore.getState().isLocked).toBe(false);
      });

      // Token store was updated with new token
      expect(mockStoreTokens).toHaveBeenCalled();
    });

    it('allows user to sign out from the locked modal', async () => {
      useAuthStore.setState({
        user: {
          id: 'usr-admin-1',
          username: 'superadmin',
          email: 'admin@institution.edu',
          role: 'super_admin',
          fullName: 'System Administrator',
        },
        isAuthenticated: true,
        isLoading: false,
        isLocked: true,
      });

      render(
        <MemoryRouter>
          <IdleLockModal />
        </MemoryRouter>
      );

      expect(screen.getByText(/Session Locked/i)).toBeTruthy();

      const signOutBtn = screen.getByRole('button', { name: /Switch Account or Sign Out/i });
      fireEvent.click(signOutBtn);

      await waitFor(() => {
        expect(useAuthStore.getState().isAuthenticated).toBe(false);
        expect(useAuthStore.getState().user).toBeNull();
        expect(useAuthStore.getState().isLocked).toBe(false);
      });
    });
  });
});
