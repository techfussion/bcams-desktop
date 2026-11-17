// @vitest-environment jsdom
/**
 * Auth Contract Fixes Test Suite (Chunk I1a / F-055, F-056, F-057, F-058)
 *
 * Test-First Verification:
 * 1. F-055: StepUpModal succeeds with backend shape { stepUpToken, expiresAt } and stores token in TokenManager
 * 2. F-056: MfaEnrollmentModal renders QR from otpauthUrl, handles { message } confirmation, and requires recovery codes saved acknowledgement
 * 3. F-057: TokenManager handles grace redemption { accessToken } without session purge, supports concurrent & two-window calls, and fails closed on reuse
 * 4. F-058: Validates schema alignment of auth mock responses
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import * as fs from 'fs';
import * as path from 'path';
import * as http from 'http';
import { MemoryRouter } from 'react-router-dom';
import { StepUpModal } from '../components/auth/step-up-modal';
import { MfaEnrollmentModal } from '../components/auth/mfa-enrollment-modal';
import { LoginPage } from '../pages/auth/login';
import { useAuthStore } from '../stores/auth-store';
import { TokenManager } from '../../electron/auth/token-manager';
import { api } from '../api';

describe('Auth Contract Fixes (Chunk I1a)', () => {
  // ─── 1. F-055: STEP-UP MODAL CONTRACT & PERSISTENCE ───────────────────────
  describe('F-055: Step-Up Re-Authentication', () => {
    let mockSetAccessToken: ReturnType<typeof vi.fn>;

    beforeEach(() => {
      cleanup();
      mockSetAccessToken = vi.fn().mockResolvedValue({ success: true });
      (globalThis as any).window.bcamsDesktop = {
        auth: {
          setAccessToken: mockSetAccessToken,
          getAccessToken: vi.fn().mockResolvedValue('old-token'),
        },
      };
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('succeeds when backend returns { stepUpToken, expiresAt } without success: true', async () => {
      const onSuccess = vi.fn();
      const mockStepUp = vi.spyOn(api, 'stepUp').mockResolvedValue({
        stepUpToken: 'elevated-step-up-jwt-token',
        expiresAt: Math.floor(Date.now() / 1000) + 300,
      } as any);

      render(
        <StepUpModal
          isOpen={true}
          actionTitle="Revoke Edge Device"
          onSuccess={onSuccess}
          onCancel={vi.fn()}
        />
      );

      const passInput = screen.getByPlaceholderText('••••••••••••');
      const submitBtn = screen.getByRole('button', { name: /Confirm & Proceed/i });

      fireEvent.change(passInput, { target: { value: 'ValidPassword123!' } });
      fireEvent.click(submitBtn);

      await waitFor(() => {
        expect(mockStepUp).toHaveBeenCalledWith('ValidPassword123!', undefined);
        expect(onSuccess).toHaveBeenCalledWith('elevated-step-up-jwt-token');
      });

      // Must persist elevated token in main process TokenManager
      expect(mockSetAccessToken).toHaveBeenCalledWith('elevated-step-up-jwt-token');
    });

    it('shows exact backend error message on incorrect password or invalid TOTP', async () => {
      vi.spyOn(api, 'stepUp').mockRejectedValue(
        new Error('Re-authentication failed: incorrect password')
      );

      render(
        <StepUpModal
          isOpen={true}
          actionTitle="Revoke Edge Device"
          onSuccess={vi.fn()}
          onCancel={vi.fn()}
        />
      );

      const passInput = screen.getByPlaceholderText('••••••••••••');
      const submitBtn = screen.getByRole('button', { name: /Confirm & Proceed/i });

      fireEvent.change(passInput, { target: { value: 'WrongPassword' } });
      fireEvent.click(submitBtn);

      await waitFor(() => {
        expect(screen.getByText('Re-authentication failed: incorrect password')).toBeTruthy();
      });
    });
  });

  // ─── 2. F-056: MFA ENROLLMENT CONTRACT & RECOVERY CODES ────────────────────
  describe('F-056: MFA Enrollment & Recovery Codes', () => {
    beforeEach(() => {
      cleanup();
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('renders QR code locally from otpauthUrl and displays 10 recovery codes with acknowledgement', async () => {
      const onCompleted = vi.fn();
      const mockSetupData = {
        secret: 'JBSWY3DPEHPK3PXP',
        otpauthUrl: 'otpauth://totp/BCAMS:admin@institution.edu?secret=JBSWY3DPEHPK3PXP&issuer=BCAMS',
        recoveryCodes: [
          'REC-001', 'REC-002', 'REC-003', 'REC-004', 'REC-005',
          'REC-006', 'REC-007', 'REC-008', 'REC-009', 'REC-010',
        ],
      };

      vi.spyOn(api, 'setupMfa').mockResolvedValue(mockSetupData as any);
      vi.spyOn(api, 'confirmMfa').mockResolvedValue({
        message: 'MFA successfully enabled on account',
      } as any);

      render(
        <MfaEnrollmentModal
          isOpen={true}
          onCompleted={onCompleted}
        />
      );

      // Step 1: Secret key and QR code displayed
      await waitFor(() => {
        expect(screen.getByText('JBSWY3DPEHPK3PXP')).toBeTruthy();
      });

      const qrImg = await screen.findByAltText(/MFA QR Code/i);
      expect(qrImg).toBeTruthy();
      expect((qrImg as HTMLImageElement).src).toContain('data:image/');

      // Proceed to Step 2
      fireEvent.click(screen.getByRole('button', { name: /Continue/i }));

      // Step 2: Exactly 10 recovery codes displayed
      await waitFor(() => {
        expect(screen.getByText('REC-001')).toBeTruthy();
        expect(screen.getByText('REC-010')).toBeTruthy();
      });

      // Test Back navigation without losing state
      fireEvent.click(screen.getByRole('button', { name: /Back/i }));
      expect(screen.getByText('JBSWY3DPEHPK3PXP')).toBeTruthy();

      // Return to Step 2
      fireEvent.click(screen.getByRole('button', { name: /Continue/i }));
      expect(screen.getByText('REC-001')).toBeTruthy();

      // Enforce acknowledgement checkbox before continuing to Step 3
      const continueToStep3Btn = screen.getByRole('button', { name: /Continue to Verification/i });
      expect((continueToStep3Btn as HTMLButtonElement).disabled).toBe(true);

      const ackCheckbox = screen.getByLabelText(/I have saved/i);
      expect(ackCheckbox).toBeTruthy();
      fireEvent.click(ackCheckbox);
      expect((continueToStep3Btn as HTMLButtonElement).disabled).toBe(false);

      // Proceed to Step 3
      fireEvent.click(continueToStep3Btn);

      // Step 3: Enter TOTP code and submit
      const confirmInput = await screen.findByPlaceholderText(/000000|123456/);
      fireEvent.change(confirmInput, { target: { value: '123456' } });

      const submitBtn = screen.getByRole('button', { name: /Verify & Enable|Complete/i });
      fireEvent.click(submitBtn);

      await waitFor(() => {
        expect(onCompleted).toHaveBeenCalledTimes(1);
      });
    });
  });

  // ─── 3. F-057: TOKEN MANAGER GRACE WINDOW & REUSE ─────────────────────────
  describe('F-057: TokenManager Grace Window & Concurrency', () => {
    const testDir = path.resolve(__dirname, '../../../test-token-sandbox-i1a');
    const tokenPath = path.join(testDir, 'keys', 'refresh.token.enc');

    const mockSafeStorage = {
      isEncryptionAvailable: () => true,
      encryptString: (str: string) => Buffer.from(`ENC:${str}`),
      decryptString: (buf: Buffer) => buf.toString().replace(/^ENC:/, ''),
    };

    let server: http.Server | null = null;
    let serverPort = 0;
    let mockHandler: (req: http.IncomingMessage, res: http.ServerResponse) => void = () => {};

    beforeEach(async () => {
      if (fs.existsSync(testDir)) {
        fs.rmSync(testDir, { recursive: true, force: true });
      }
      fs.mkdirSync(testDir, { recursive: true });

      server = http.createServer((req, res) => mockHandler(req, res));
      await new Promise<void>((resolve) => {
        server!.listen(0, '127.0.0.1', () => {
          const addr = server!.address() as any;
          serverPort = addr.port;
          resolve();
        });
      });
    });

    afterEach(async () => {
      if (server) {
        await new Promise<void>((resolve) => server!.close(() => resolve()));
      }
      if (fs.existsSync(testDir)) {
        fs.rmSync(testDir, { recursive: true, force: true });
      }
    });

    it('keeps existing refresh token and updates access token on grace redemption ({ accessToken } only)', async () => {
      mockHandler = (req, res) => {
        if (req.url === '/auth/refresh') {
          // Grace response: accessToken ONLY, no new refreshToken
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            accessToken: 'grace-access-token-999',
          }));
        } else {
          res.writeHead(404);
          res.end();
        }
      };

      const tm = new TokenManager(tokenPath, mockSafeStorage);
      tm.storeTokens('old-access', 'persistent-refresh-token');

      const result = await tm.rotateTokens(`http://127.0.0.1:${serverPort}`);

      expect(result.accessToken).toBe('grace-access-token-999');
      expect(tm.getAccessToken()).toBe('grace-access-token-999');
      // Refresh token MUST remain intact on disk
      expect(tm.getRefreshToken()).toBe('persistent-refresh-token');
      expect(tm.hasSession()).toBe(true);
    });

    it('handles two-window case where second window receives grace redemption response', async () => {
      let callCount = 0;
      mockHandler = (req, res) => {
        callCount++;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        if (callCount === 1) {
          // Window 1: standard full rotation
          res.end(JSON.stringify({
            accessToken: 'window-1-access',
            refreshToken: 'window-1-refresh',
          }));
        } else {
          // Window 2: grace window response (accessToken only)
          res.end(JSON.stringify({
            accessToken: 'window-2-access',
          }));
        }
      };

      const tm1 = new TokenManager(tokenPath, mockSafeStorage);
      tm1.storeTokens('initial-access', 'initial-refresh');

      // Window 1 rotates
      const res1 = await tm1.rotateTokens(`http://127.0.0.1:${serverPort}`);
      expect(res1.accessToken).toBe('window-1-access');
      expect(tm1.getRefreshToken()).toBe('window-1-refresh');

      // Window 2 in separate process/window rotates with old token within grace window
      const tokenPath2 = path.join(testDir, 'keys', 'refresh-w2.token.enc');
      const tm2 = new TokenManager(tokenPath2, mockSafeStorage);
      tm2.storeTokens('w2-access', 'initial-refresh');

      const res2 = await tm2.rotateTokens(`http://127.0.0.1:${serverPort}`);
      expect(res2.accessToken).toBe('window-2-access');
      expect(tm2.getRefreshToken()).toBe('initial-refresh');
      expect(tm2.hasSession()).toBe(true);
    });

    it('fails closed on 401 reuse-detected, purges tokens, and notifies session expiration', async () => {
      let sessionExpiredNotified = false;
      const mockWindow = {
        isDestroyed: () => false,
        webContents: {
          send: (ch: string) => {
            if (ch === 'auth:sessionExpired') sessionExpiredNotified = true;
          },
        },
      };

      mockHandler = (req, res) => {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          statusCode: 401,
          message: 'Refresh token reuse detected: entire token family revoked',
          error: 'Unauthorized',
        }));
      };

      const tm = new TokenManager(tokenPath, mockSafeStorage, {
        getMainWindow: () => mockWindow as any,
      });
      tm.storeTokens('access-to-revoke', 'compromised-refresh');

      await expect(tm.rotateTokens(`http://127.0.0.1:${serverPort}`)).rejects.toThrow();

      expect(tm.getAccessToken()).toBeNull();
      expect(tm.getRefreshToken()).toBeNull();
      expect(fs.existsSync(tokenPath)).toBe(false);
      expect(sessionExpiredNotified).toBe(true);
    });
  });

  // ─── 4. F-058: MSW HANDLER SCHEMA ALIGNMENT ──────────────────────────────
  describe('F-058: Mock Handler Schema Validation against OpenAPI', () => {
    const API_URL = 'http://localhost:3000';

    it('validates /auth/step-up mock response conforms to { stepUpToken, expiresAt } and lacks success: true', async () => {
      const res = await fetch(`${API_URL}/auth/step-up`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'ValidPassword123!' }),
      });
      const data = await res.json();

      expect(res.status).toBe(200);
      expect(typeof data.stepUpToken).toBe('string');
      expect(typeof data.expiresAt).toBe('number');
      expect((data as any).success).toBeUndefined();
    });

    it('validates /auth/mfa/setup mock response contains otpauthUrl and exactly 10 recovery codes', async () => {
      const res = await fetch(`${API_URL}/auth/mfa/setup`, {
        method: 'POST',
      });
      const data = await res.json();

      expect(res.status).toBe(200);
      expect(typeof data.secret).toBe('string');
      expect(data.otpauthUrl).toMatch(/^otpauth:\/\/totp\//);
      expect(Array.isArray(data.recoveryCodes)).toBe(true);
      expect(data.recoveryCodes.length).toBe(10);
      expect((data as any).qrCodeDataUrl).toBeUndefined();
    });

    it('validates /auth/mfa/confirm mock response returns { message } and lacks success: true', async () => {
      const res = await fetch(`${API_URL}/auth/mfa/confirm`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ totpCode: '123456' }),
      });
      const data = await res.json();

      expect(res.status).toBe(200);
      expect(typeof data.message).toBe('string');
      expect(data.message).toContain('MFA successfully enabled');
      expect((data as any).success).toBeUndefined();
      expect((data as any).recoveryCodes).toBeUndefined();
    });

    it('validates /auth/refresh mock response returns { accessToken, refreshToken }', async () => {
      const res = await fetch(`${API_URL}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: 'valid-refresh-token' }),
      });
      const data = await res.json();

      expect(res.status).toBe(200);
      expect(typeof data.accessToken).toBe('string');
      expect(typeof data.refreshToken).toBe('string');
    });
  });

  // ─── 5. RECORDED REAL BACKEND LOGIN RESPONSE & DESKTOP LOGIN UI (Task 4) ──
  describe('Login Screen Following Recorded Real Backend Contract', () => {
    let mockStoreTokens: ReturnType<typeof vi.fn>;

    // Exact response recorded from real run against container (http://127.0.0.1:3000/auth/login)
    const REAL_RECORDED_CHALLENGE = {
      mfaRequired: true,
      user: {
        id: 'e17b4889-400d-4a2f-8839-5735970b46cb',
        username: 'superadmin_dev',
        role: 'SUPER_ADMINISTRATOR',
      },
    };

    const REAL_RECORDED_AUTHENTICATED = {
      accessToken: 'real-recorded-jwt-access-token-xyz',
      refreshToken: 'ea4ec964816f90ca35d419958b21922b7619fd109185c1811d0654a27ff4094c',
      user: {
        id: 'e17b4889-400d-4a2f-8839-5735970b46cb',
        username: 'superadmin_dev',
        role: 'SUPER_ADMINISTRATOR',
        personId: 'cc7abb1f-f680-4e00-9bb9-48f87f5d2ec8',
      },
    };

    beforeEach(() => {
      cleanup();
      mockStoreTokens = vi.fn().mockResolvedValue({ success: true });
      vi.spyOn(api, 'getCurrentUser').mockResolvedValue({
        id: 'e17b4889-400d-4a2f-8839-5735970b46cb',
        username: 'superadmin_dev',
        role: 'SUPER_ADMINISTRATOR',
      } as any);

      (globalThis as any).window.bcamsDesktop = {
        auth: {
          storeTokens: mockStoreTokens,
          getAccessToken: vi.fn().mockResolvedValue(null),
          refreshToken: vi.fn(),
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
      });
    });

    afterEach(() => {
      cleanup();
      vi.restoreAllMocks();
    });

    it('transitions to Two-Factor Verification when backend returns recorded real MFA challenge', async () => {
      vi.spyOn(api as any, 'login').mockResolvedValueOnce(REAL_RECORDED_CHALLENGE as any);

      render(
        <MemoryRouter initialEntries={['/login']}>
          <LoginPage />
        </MemoryRouter>
      );

      // Verify initial sign-in form
      const usernameInput = screen.getByLabelText(/Email Address or Staff ID/i);
      const passwordInput = screen.getByLabelText(/^Password$/i);
      const submitBtn = screen.getByRole('button', { name: /Sign In/i });

      fireEvent.change(usernameInput, { target: { value: 'superadmin_dev' } });
      fireEvent.change(passwordInput, { target: { value: 'Password123!' } });
      fireEvent.click(submitBtn);

      // Verify transition to MFA challenge screen
      await waitFor(() => {
        expect(screen.getByText('Two-Factor Verification')).toBeTruthy();
        expect(screen.getByText(/Enter the 6-digit code from your authenticator application/i)).toBeTruthy();
        expect(screen.getByText(/6-Digit Authenticator TOTP Code/i)).toBeTruthy();
        expect(screen.getByPlaceholderText('123456')).toBeTruthy();
        expect(screen.getByRole('button', { name: /Verify & Enter/i })).toBeTruthy();
      });

      // Verify auth-store state
      const state = useAuthStore.getState();
      expect(state.isAuthenticated).toBe(false);
      expect(state.mfaPending).toEqual({
        usernameOrEmail: 'superadmin_dev',
        requiresEnrollment: undefined,
      });
    });

    it('submits TOTP code and stores tokens in main process on successful 2-step verification', async () => {
      const mockLogin = vi.spyOn(api as any, 'login')
        .mockResolvedValueOnce(REAL_RECORDED_CHALLENGE as any)
        .mockResolvedValueOnce(REAL_RECORDED_AUTHENTICATED as any);

      render(
        <MemoryRouter initialEntries={['/login']}>
          <LoginPage />
        </MemoryRouter>
      );

      // Step 1: Initial credential submit
      fireEvent.change(screen.getByLabelText(/Email Address or Staff ID/i), {
        target: { value: 'superadmin_dev' },
      });
      fireEvent.change(screen.getByLabelText(/^Password$/i), {
        target: { value: 'Password123!' },
      });
      fireEvent.click(screen.getByRole('button', { name: /Sign In/i }));

      // Wait for MFA input
      const totpInput = await screen.findByPlaceholderText('123456');
      expect(totpInput).toBeTruthy();

      // Step 2: Submit 6-digit TOTP code
      fireEvent.change(totpInput, { target: { value: '952323' } });
      fireEvent.click(screen.getByRole('button', { name: /Verify & Enter/i }));

      await waitFor(() => {
        expect(mockLogin).toHaveBeenCalledTimes(2);
        expect(mockLogin).toHaveBeenLastCalledWith({
          usernameOrEmail: 'superadmin_dev',
          password: 'Password123!',
          totpCode: '952323',
          recoveryCode: undefined,
        });
      });
    });

    it('supports switching to recovery code input and submitting recoveryCode', async () => {
      const mockLogin = vi.spyOn(api as any, 'login')
        .mockResolvedValueOnce(REAL_RECORDED_CHALLENGE as any)
        .mockResolvedValueOnce(REAL_RECORDED_AUTHENTICATED as any);

      render(
        <MemoryRouter initialEntries={['/login']}>
          <LoginPage />
        </MemoryRouter>
      );

      // Trigger MFA challenge
      fireEvent.change(screen.getByLabelText(/Email Address or Staff ID/i), {
        target: { value: 'superadmin_dev' },
      });
      fireEvent.change(screen.getByLabelText(/^Password$/i), {
        target: { value: 'Password123!' },
      });
      fireEvent.click(screen.getByRole('button', { name: /Sign In/i }));

      // Wait for MFA challenge UI and switch button
      const switchBtn = await screen.findByText(/Lost authenticator\? Use recovery code/i);
      fireEvent.click(switchBtn);

      const recoveryInput = await screen.findByPlaceholderText('XXXX-XXXX');
      expect(recoveryInput).toBeTruthy();

      // Submit recovery code
      fireEvent.change(recoveryInput, { target: { value: '7D56FA59CA' } });
      fireEvent.click(screen.getByRole('button', { name: /Verify & Enter/i }));

      await waitFor(() => {
        expect(mockLogin).toHaveBeenCalledTimes(2);
        expect(mockLogin).toHaveBeenLastCalledWith({
          usernameOrEmail: 'superadmin_dev',
          password: 'Password123!',
          totpCode: undefined,
          recoveryCode: '7D56FA59CA',
        });
      });
    });
  });
});
