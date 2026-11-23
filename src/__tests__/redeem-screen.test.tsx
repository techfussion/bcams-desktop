/**
 * @vitest-environment jsdom
 */
/**
 * BCAMS Desktop — Single Redeem Screen Test Suite (Chunk I1b / Decision B1a)
 *
 * Verifies:
 * 1. Single unified redeem wizard for both activation and reset modes.
 * 2. 'Forgot password?' explains that an administrator or department head issues a reset code.
 * 3. Mismatched confirmation validation state.
 * 4. Generic invalid or expired code/identifier error state informing user about 5-attempt cancellation.
 * 5. 429 rate-limiting state.
 * 6. Server password policy error state displaying exact backend message.
 * 7. Offline network failure state.
 * 8. Success state displaying message and navigation back to login (never auto-logins).
 * 9. Crockford Base32 code auto-formatting (XXXX-XXXX-XXXX).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { RedeemPage } from '@/pages/auth/redeem';
import { api } from '@/api';

// Mock react-router navigate
const mockNavigate = vi.fn();
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

describe('Chunk I1b: Single Redeem Screen (Account Activation & Password Reset)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('1. Renders initial activation mode with required fields and hints', () => {
    render(
      <MemoryRouter initialEntries={['/activate']}>
        <Routes>
          <Route path="/activate" element={<RedeemPage />} />
        </Routes>
      </MemoryRouter>
    );

    // Step 1: Identity Confirmation
    expect(screen.getByRole('heading', { name: /activate account/i })).toBeTruthy();
    expect(screen.getByText(/step 1 of 2/i)).toBeTruthy();
    expect(screen.getByText(/confirm your identity/i)).toBeTruthy();
    expect(screen.getAllByText(/matric number, staff number, or username/i).length).toBeGreaterThan(0);
    expect(screen.getByPlaceholderText(/e\.g\. csc\/2023\/001 or staff123/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /continue/i })).toBeTruthy();
    expect(screen.getByText(/back to sign in/i)).toBeTruthy();

    // Validation: Clicking continue without identifier shows error
    fireEvent.click(screen.getByRole('button', { name: /continue/i }));
    expect(screen.getByText(/please enter your matric number, staff number, or username/i)).toBeTruthy();

    // Enter identifier and advance to Step 2
    fireEvent.change(screen.getByPlaceholderText(/e\.g\. csc\/2023\/001 or staff123/i), {
      target: { value: 'CSC/2023/001' },
    });
    fireEvent.click(screen.getByRole('button', { name: /continue/i }));

    // Step 2: Code and Password Form
    expect(screen.getByText(/step 2 of 2/i)).toBeTruthy();
    expect(screen.getByText(/code and new password/i)).toBeTruthy();
    expect(screen.getByPlaceholderText(/xxxx-xxxx-xxxx/i)).toBeTruthy();
    expect(screen.getByLabelText(/^new password$/i)).toBeTruthy();
    expect(screen.getByLabelText(/^confirm new password$/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /back/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /activate account/i })).toBeTruthy();

    // Back button returns to Step 1
    fireEvent.click(screen.getByRole('button', { name: /back/i }));
    expect(screen.getByText(/step 1 of 2/i)).toBeTruthy();
  });

  it('2. Renders reset mode when query param ?mode=reset is present with explanation', () => {
    render(
      <MemoryRouter initialEntries={['/activate?mode=reset']}>
        <Routes>
          <Route path="/activate" element={<RedeemPage />} />
        </Routes>
      </MemoryRouter>
    );

    // Step 1 in Reset Mode
    expect(screen.getByRole('heading', { name: /reset password/i })).toBeTruthy();
    expect(
      screen.getByText(/administrator or department head issues a one-time reset code/i)
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: /continue/i })).toBeTruthy();

    // Advance to Step 2 in Reset Mode
    fireEvent.change(screen.getByPlaceholderText(/e\.g\. csc\/2023\/001 or staff123/i), {
      target: { value: 'STAFF123' },
    });
    fireEvent.click(screen.getByRole('button', { name: /continue/i }));

    expect(screen.getByRole('button', { name: /reset password/i })).toBeTruthy();
  });

  it('3. Formats entered code automatically as Crockford Base32 XXXX-XXXX-XXXX', () => {
    render(
      <MemoryRouter initialEntries={['/activate']}>
        <Routes>
          <Route path="/activate" element={<RedeemPage />} />
        </Routes>
      </MemoryRouter>
    );

    fireEvent.change(screen.getByPlaceholderText(/e\.g\. csc\/2023\/001 or staff123/i), {
      target: { value: 'CSC/2023/001' },
    });
    fireEvent.click(screen.getByRole('button', { name: /continue/i }));

    const codeInput = screen.getByPlaceholderText(/xxxx-xxxx-xxxx/i) as HTMLInputElement;
    fireEvent.change(codeInput, { target: { value: '23456789abcd' } });
    expect(codeInput.value).toBe('2345-6789-ABCD');
  });

  it('4. Rejects mismatched confirmation without calling the API', async () => {
    const redeemSpy = vi.spyOn(api, 'redeemCode');

    render(
      <MemoryRouter initialEntries={['/activate']}>
        <Routes>
          <Route path="/activate" element={<RedeemPage />} />
        </Routes>
      </MemoryRouter>
    );

    fireEvent.change(screen.getByPlaceholderText(/e\.g\. csc\/2023\/001 or staff123/i), {
      target: { value: 'CSC/2023/001' },
    });
    fireEvent.click(screen.getByRole('button', { name: /continue/i }));

    fireEvent.change(screen.getByPlaceholderText(/xxxx-xxxx-xxxx/i), {
      target: { value: '2345-6789-ABCD' },
    });
    fireEvent.change(screen.getByLabelText(/^new password$/i), {
      target: { value: 'SecurePass123!' },
    });
    fireEvent.change(screen.getByLabelText(/^confirm new password$/i), {
      target: { value: 'DifferentPass123!' },
    });

    fireEvent.click(screen.getByRole('button', { name: /activate account/i }));

    expect(await screen.findByText(/passwords do not match/i)).toBeTruthy();
    expect(redeemSpy).not.toHaveBeenCalled();
  });

  it('5. Handles generic invalid or expired code and informs user of 5-attempt cancellation', async () => {
    render(
      <MemoryRouter initialEntries={['/activate']}>
        <Routes>
          <Route path="/activate" element={<RedeemPage />} />
        </Routes>
      </MemoryRouter>
    );

    fireEvent.change(screen.getByPlaceholderText(/e\.g\. csc\/2023\/001 or staff123/i), {
      target: { value: 'invalid-id' },
    });
    fireEvent.click(screen.getByRole('button', { name: /continue/i }));

    fireEvent.change(screen.getByPlaceholderText(/xxxx-xxxx-xxxx/i), {
      target: { value: 'INVALID12345' },
    });
    fireEvent.change(screen.getByLabelText(/^new password$/i), {
      target: { value: 'SecurePass123!' },
    });
    fireEvent.change(screen.getByLabelText(/^confirm new password$/i), {
      target: { value: 'SecurePass123!' },
    });

    fireEvent.click(screen.getByRole('button', { name: /activate account/i }));

    expect(await screen.findByText(/invalid or expired code or identifier/i)).toBeTruthy();
    expect(
      screen.getByText(/code is cancelled after 5 wrong tries/i)
    ).toBeTruthy();
  });

  it('6. Handles 429 rate limit state with wait notification', async () => {
    render(
      <MemoryRouter initialEntries={['/activate']}>
        <Routes>
          <Route path="/activate" element={<RedeemPage />} />
        </Routes>
      </MemoryRouter>
    );

    fireEvent.change(screen.getByPlaceholderText(/e\.g\. csc\/2023\/001 or staff123/i), {
      target: { value: 'rate-limited-user' },
    });
    fireEvent.click(screen.getByRole('button', { name: /continue/i }));

    fireEvent.change(screen.getByPlaceholderText(/xxxx-xxxx-xxxx/i), {
      target: { value: '2345-6789-ABCD' },
    });
    fireEvent.change(screen.getByLabelText(/^new password$/i), {
      target: { value: 'SecurePass123!' },
    });
    fireEvent.change(screen.getByLabelText(/^confirm new password$/i), {
      target: { value: 'SecurePass123!' },
    });

    fireEvent.click(screen.getByRole('button', { name: /activate account/i }));

    expect(
      await screen.findByText(/too many redemption attempts\. please wait 5 minutes/i)
    ).toBeTruthy();
  });

  it('7. Surfaces exact server password policy rejection message', async () => {
    render(
      <MemoryRouter initialEntries={['/activate']}>
        <Routes>
          <Route path="/activate" element={<RedeemPage />} />
        </Routes>
      </MemoryRouter>
    );

    fireEvent.change(screen.getByPlaceholderText(/e\.g\. csc\/2023\/001 or staff123/i), {
      target: { value: 'CSC/2023/001' },
    });
    fireEvent.click(screen.getByRole('button', { name: /continue/i }));

    fireEvent.change(screen.getByPlaceholderText(/xxxx-xxxx-xxxx/i), {
      target: { value: '2345-6789-ABCD' },
    });
    // Less than 10 characters
    fireEvent.change(screen.getByLabelText(/^new password$/i), {
      target: { value: 'Short9!' },
    });
    fireEvent.change(screen.getByLabelText(/^confirm new password$/i), {
      target: { value: 'Short9!' },
    });

    fireEvent.click(screen.getByRole('button', { name: /activate account/i }));

    expect(
      await screen.findByText(/password must be at least 10 characters long/i)
    ).toBeTruthy();
  });

  it('8. Handles offline / network error state gracefully', async () => {
    vi.spyOn(api, 'redeemCode').mockRejectedValueOnce(new TypeError('Failed to fetch'));

    render(
      <MemoryRouter initialEntries={['/activate']}>
        <Routes>
          <Route path="/activate" element={<RedeemPage />} />
        </Routes>
      </MemoryRouter>
    );

    fireEvent.change(screen.getByPlaceholderText(/e\.g\. csc\/2023\/001 or staff123/i), {
      target: { value: 'CSC/2023/001' },
    });
    fireEvent.click(screen.getByRole('button', { name: /continue/i }));

    fireEvent.change(screen.getByPlaceholderText(/xxxx-xxxx-xxxx/i), {
      target: { value: '2345-6789-ABCD' },
    });
    fireEvent.change(screen.getByLabelText(/^new password$/i), {
      target: { value: 'ValidPassword123!' },
    });
    fireEvent.change(screen.getByLabelText(/^confirm new password$/i), {
      target: { value: 'ValidPassword123!' },
    });

    fireEvent.click(screen.getByRole('button', { name: /activate account/i }));

    expect(
      await screen.findByText(/network connection required\. account redemption cannot be performed offline/i)
    ).toBeTruthy();
  });

  it('9. Shows success state on valid redemption and navigates to login on user click without auto-login', async () => {
    render(
      <MemoryRouter initialEntries={['/activate']}>
        <Routes>
          <Route path="/activate" element={<RedeemPage />} />
        </Routes>
      </MemoryRouter>
    );

    fireEvent.change(screen.getByPlaceholderText(/e\.g\. csc\/2023\/001 or staff123/i), {
      target: { value: 'CSC/2023/001' },
    });
    fireEvent.click(screen.getByRole('button', { name: /continue/i }));

    fireEvent.change(screen.getByPlaceholderText(/xxxx-xxxx-xxxx/i), {
      target: { value: '2345-6789-ABCD' },
    });
    fireEvent.change(screen.getByLabelText(/^new password$/i), {
      target: { value: 'ValidPassword123!' },
    });
    fireEvent.change(screen.getByLabelText(/^confirm new password$/i), {
      target: { value: 'ValidPassword123!' },
    });

    fireEvent.click(screen.getByRole('button', { name: /activate account/i }));

    expect(await screen.findByText(/account activated successfully/i)).toBeTruthy();
    expect(screen.getByText(/your credentials are ready\. please log in with your new password\./i)).toBeTruthy();

    const returnBtn = screen.getByRole('button', { name: /return to login/i });
    expect(returnBtn).toBeTruthy();

    // Verify it does NOT auto-navigate
    expect(mockNavigate).not.toHaveBeenCalled();

    // Clicking Return to Login navigates to /login
    fireEvent.click(returnBtn);
    expect(mockNavigate).toHaveBeenCalledWith('/login');
  });
});
