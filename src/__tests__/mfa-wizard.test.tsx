// @vitest-environment jsdom
/**
 * BCAMS Desktop — Three-Step MFA Wizard Test Suite
 *
 * Verifies:
 * 1. Step 1: Connect authenticator presentation (QR code, manual secret, copy key)
 * 2. Step 2: Emergency recovery codes display, copy, download, and mandatory acknowledgement
 * 3. Step 3: 6-digit TOTP input, verification, error handling, and completion
 * 4. Step navigation: Forward and Back navigation without re-generating recovery codes
 * 5. Mandatory acknowledgement enforcement before proceeding to verification
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MfaEnrollmentModal } from '../components/auth/mfa-enrollment-modal';
import { api } from '@/api';

describe('Three-Step MFA Enrollment Wizard (Requirement B, C, E)', () => {
  const mockSetupData = {
    secret: 'JBSWY3DPEHPK3PXP',
    otpauthUrl: 'otpauth://totp/BCAMS:admin@institution.edu?secret=JBSWY3DPEHPK3PXP&issuer=BCAMS',
    recoveryCodes: [
      'REC-001', 'REC-002', 'REC-003', 'REC-004', 'REC-005',
      'REC-006', 'REC-007', 'REC-008', 'REC-009', 'REC-010',
    ],
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(api, 'setupMfa').mockResolvedValue(mockSetupData as any);
    vi.spyOn(api, 'confirmMfa').mockImplementation(async (code: string) => {
      if (code !== '123456') {
        throw new Error('Invalid 6-digit TOTP confirmation code');
      }
      return {
        message: 'MFA successfully enabled on account',
        accessToken: 'mock-full-access-token',
        refreshToken: 'mock-full-refresh-token',
      } as any;
    });

    Object.assign(navigator, {
      clipboard: {
        writeText: vi.fn().mockResolvedValue(undefined),
      },
    });

    // Mock URL.createObjectURL and revokeObjectURL for download
    globalThis.URL.createObjectURL = vi.fn().mockReturnValue('blob:mock-url');
    globalThis.URL.revokeObjectURL = vi.fn();
    HTMLAnchorElement.prototype.click = vi.fn();
  });

  it('navigates through all 3 steps seamlessly, preserves issued codes across steps, and completes verification', async () => {
    const onCompleted = vi.fn();

    render(<MfaEnrollmentModal isOpen={true} onCompleted={onCompleted} />);

    // ─── STEP 1: Connect Authenticator ───────────────────────────────────────
    await waitFor(() => {
      expect(screen.getByText('Step 1 of 3')).toBeTruthy();
      expect(screen.getByText('Step 1: Connect Authenticator Application')).toBeTruthy();
      expect(screen.getByText('JBSWY3DPEHPK3PXP')).toBeTruthy();
    });

    // Verify QR code is rendered
    const qrImg = await screen.findByAltText(/MFA QR Code/i);
    expect(qrImg).toBeTruthy();

    // Copy secret key
    const copySecretBtn = screen.getByTitle('Copy Secret Key');
    fireEvent.click(copySecretBtn);
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('JBSWY3DPEHPK3PXP');

    // Confirm api.setupMfa was called exactly once
    expect(api.setupMfa).toHaveBeenCalledTimes(1);

    // Click Continue to proceed to Step 2
    fireEvent.click(screen.getByRole('button', { name: /Continue to Recovery Codes/i }));

    // ─── STEP 2: Save Emergency Recovery Codes ───────────────────────────────
    await waitFor(() => {
      expect(screen.getByText('Step 2 of 3')).toBeTruthy();
      expect(screen.getByText('Step 2: Save Emergency Recovery Codes')).toBeTruthy();
      expect(screen.getByText('REC-001')).toBeTruthy();
      expect(screen.getByText('REC-010')).toBeTruthy();
    });

    // Test Copy Codes action
    const copyCodesBtn = screen.getByRole('button', { name: /Copy Codes/i });
    fireEvent.click(copyCodesBtn);
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(expect.stringContaining('REC-001\nREC-002'));

    // Test Download Codes action
    const downloadBtn = screen.getByRole('button', { name: /Download/i });
    fireEvent.click(downloadBtn);
    expect(globalThis.URL.createObjectURL).toHaveBeenCalled();

    // Test Back button: return to Step 1 without regenerating codes
    const backToStep1Btn = screen.getByRole('button', { name: /Back/i });
    fireEvent.click(backToStep1Btn);

    await waitFor(() => {
      expect(screen.getByText('Step 1 of 3')).toBeTruthy();
      expect(screen.getByText('JBSWY3DPEHPK3PXP')).toBeTruthy();
    });
    // Ensure setupMfa was NOT called again during back navigation
    expect(api.setupMfa).toHaveBeenCalledTimes(1);

    // Return to Step 2
    fireEvent.click(screen.getByRole('button', { name: /Continue to Recovery Codes/i }));
    expect(screen.getByText('Step 2 of 3')).toBeTruthy();

    // Verify Continue to Step 3 is disabled until acknowledgement checkbox is checked
    const continueToStep3Btn = screen.getByRole('button', { name: /Continue to Verification/i });
    expect((continueToStep3Btn as HTMLButtonElement).disabled).toBe(true);

    const ackCheckbox = screen.getByLabelText(/I have saved/i);
    fireEvent.click(ackCheckbox);
    expect((continueToStep3Btn as HTMLButtonElement).disabled).toBe(false);

    // Proceed to Step 3
    fireEvent.click(continueToStep3Btn);

    // ─── STEP 3: Verify Authenticator Code ───────────────────────────────────
    await waitFor(() => {
      expect(screen.getByText('Step 3 of 3')).toBeTruthy();
      expect(screen.getByText('Step 3: Confirm 6-Digit Code')).toBeTruthy();
    });

    // Test Back button from Step 3 to Step 2
    const backToStep2Btn = screen.getByRole('button', { name: /Back/i });
    fireEvent.click(backToStep2Btn);

    await waitFor(() => {
      expect(screen.getByText('Step 2 of 3')).toBeTruthy();
      // Acknowledgement must still be checked
      const checkbox = screen.getByLabelText(/I have saved/i) as HTMLInputElement;
      expect(checkbox.checked).toBe(true);
    });

    // Return to Step 3
    fireEvent.click(screen.getByRole('button', { name: /Continue to Verification/i }));

    const totpInput = await screen.findByPlaceholderText('000000');
    const verifyBtn = screen.getByRole('button', { name: /Verify & Enable MFA/i });

    // Submit invalid code -> shows error and does not complete
    fireEvent.change(totpInput, { target: { value: '999999' } });
    fireEvent.click(verifyBtn);

    await waitFor(() => {
      expect(screen.getByText(/Invalid 6-digit TOTP confirmation code/i)).toBeTruthy();
    });
    expect(onCompleted).not.toHaveBeenCalled();

    // Submit valid code -> calls confirmMfa and triggers onCompleted
    fireEvent.change(totpInput, { target: { value: '123456' } });
    fireEvent.click(verifyBtn);

    await waitFor(() => {
      expect(api.confirmMfa).toHaveBeenCalledWith('123456');
      expect(onCompleted).toHaveBeenCalledTimes(1);
    });
  });
});
