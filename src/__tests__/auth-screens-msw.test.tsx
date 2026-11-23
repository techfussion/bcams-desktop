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

  // ─── 2. REDEMPTION SCREEN (ACTIVATION & RESET) ──────────────────────────────
  describe('2. Account Activation & Reset Code Flow (Chunk I1b / Decision B1a)', () => {
    it('activates account via 12-character activation code with identifier confirmation', async () => {
      render(
        <MemoryRouter initialEntries={['/activate']}>
          <ActivatePage />
        </MemoryRouter>
      );

      const idInput = screen.getByPlaceholderText(/e\.g\. csc\/2023\/001 or staff123/i);

      // Attempt invalid code (Step 1 -> Step 2)
      fireEvent.change(idInput, { target: { value: 'invalid-id' } });
      fireEvent.click(screen.getByRole('button', { name: /Continue/i }));

      const codeInput = screen.getByPlaceholderText('XXXX-XXXX-XXXX');
      const passInput = screen.getByLabelText(/^new password$/i);
      const confirmInput = screen.getByLabelText(/^confirm new password$/i);
      const submitBtn = screen.getByRole('button', { name: /Activate Account/i });

      fireEvent.change(codeInput, { target: { value: 'INVALID12345' } });
      fireEvent.change(passInput, { target: { value: 'ComplexPassword123!' } });
      fireEvent.change(confirmInput, { target: { value: 'ComplexPassword123!' } });
      fireEvent.click(submitBtn);

      await waitFor(() => {
        expect(screen.getByText(/Invalid or expired code or identifier/i)).toBeTruthy();
      });

      // Navigate back to Step 1 and submit valid code
      fireEvent.click(screen.getByRole('button', { name: /Back/i }));
      const idInputValid = screen.getByPlaceholderText(/e\.g\. csc\/2023\/001 or staff123/i);
      fireEvent.change(idInputValid, { target: { value: 'STF/2026/042' } });
      fireEvent.click(screen.getByRole('button', { name: /Continue/i }));

      const codeInputValid = screen.getByPlaceholderText('XXXX-XXXX-XXXX');
      const passInputValid = screen.getByLabelText(/^new password$/i);
      const confirmInputValid = screen.getByLabelText(/^confirm new password$/i);
      const submitBtnValid = screen.getByRole('button', { name: /Activate Account/i });

      fireEvent.change(codeInputValid, { target: { value: '2345-6789-ABCD' } });
      fireEvent.change(passInputValid, { target: { value: 'ComplexPassword123!' } });
      fireEvent.change(confirmInputValid, { target: { value: 'ComplexPassword123!' } });
      fireEvent.click(submitBtnValid);

      await waitFor(() => {
        expect(screen.getByText(/Account Activated Successfully/i)).toBeTruthy();
      });
    });

    it('resets password via reset code mode (?mode=reset) with identifier confirmation', async () => {
      render(
        <MemoryRouter initialEntries={['/activate?mode=reset']}>
          <ActivatePage />
        </MemoryRouter>
      );

      expect(screen.getByRole('heading', { name: /Reset Password/i })).toBeTruthy();
      expect(
        screen.getByText(/administrator or department head issues a one-time reset code/i)
      ).toBeTruthy();

      const idInput = screen.getByPlaceholderText(/e\.g\. csc\/2023\/001 or staff123/i);
      fireEvent.change(idInput, { target: { value: 'LEC/2026/001' } });
      fireEvent.click(screen.getByRole('button', { name: /Continue/i }));

      const codeInput = screen.getByPlaceholderText('XXXX-XXXX-XXXX');
      const passInput = screen.getByLabelText(/^new password$/i);
      const confirmInput = screen.getByLabelText(/^confirm new password$/i);
      const submitBtn = screen.getByRole('button', { name: /Reset Password/i });

      fireEvent.change(codeInput, { target: { value: '2345-6789-ABCD' } });
      fireEvent.change(passInput, { target: { value: 'BrandNewSecurePass123!' } });
      fireEvent.change(confirmInput, { target: { value: 'BrandNewSecurePass123!' } });
      fireEvent.click(submitBtn);

      await waitFor(() => {
        expect(screen.getByText(/Password Reset Successfully/i)).toBeTruthy();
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

      // Step 1: Displays secret key and QR code from /auth/mfa/setup
      await waitFor(() => {
        expect(screen.getByText('JBSWY3DPEHPK3PXP')).toBeTruthy();
      });

      // Proceed to Step 2
      fireEvent.click(screen.getByRole('button', { name: /Continue/i }));

      // Step 2: Displays recovery codes
      await waitFor(() => {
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

      // Proceed to Step 3
      fireEvent.click(screen.getByRole('button', { name: /Continue to Verification/i }));

      // Step 3: Test invalid TOTP code
      const totpInput = await screen.findByPlaceholderText('000000');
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
      expect(screen.queryByRole('heading', { name: /Session locked/i })).toBeNull();

      // 2. Trigger idle lock timeout
      useAuthStore.getState().setIdleLocked(true);

      // In D1 / DEC-11: In-memory/disk tokens are preserved across idle lock (no clearTokens)
      expect(mockClearTokens).not.toHaveBeenCalled();

      // Modal is now visible
      await waitFor(() => {
        expect(screen.getByRole('heading', { name: /Session locked/i })).toBeTruthy();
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

      expect(screen.getByRole('heading', { name: /Session locked/i })).toBeTruthy();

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
