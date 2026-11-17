/**
 * BCAMS Desktop — One-Time Code Redemption Page (Chunk I1b / Decision B1a)
 *
 * Unified two-step redemption workflow for both account activation and
 * administrator-issued password reset:
 * - Step 1: Identifier (matric number, staff number, or username)
 * - Step 2: One-time code (12-character Crockford Base32, XXXX-XXXX-XXXX)
 *           + new password + confirmation (minimum 10 characters per backend policy)
 * - Modes: activation (default) and password reset (?mode=reset)
 * - States: success, generic invalid/expired (5 wrong tries notice), 429 rate limit,
 *           password policy error, mismatched confirmation, offline
 */

import React, { useState } from 'react';
import { useNavigate, useSearchParams, Link } from 'react-router-dom';
import { api } from '@/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { BrandRings } from '@/components/common/brand-rings';
import { Loader2, ArrowRight, ArrowLeft, Check } from 'lucide-react';

export function RedeemPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const isReset = searchParams.get('mode') === 'reset';

  const [step, setStep] = useState<1 | 2>(1);
  const [identifier, setIdentifier] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  // Auto-format 12-character code into XXXX-XXXX-XXXX Crockford Base32
  const handleCodeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 12);
    let formatted = raw;
    if (raw.length > 4 && raw.length <= 8) {
      formatted = `${raw.slice(0, 4)}-${raw.slice(4)}`;
    } else if (raw.length > 8) {
      formatted = `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;
    }
    setCode(formatted);
    if (error) setError(null);
  };

  const handleContinue = () => {
    setError(null);
    if (!identifier.trim()) {
      setError('Please enter your matric number, staff number, or username.');
      return;
    }
    setStep(2);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    // Enter key on step 1 advances instead of submitting
    if (step === 1) {
      handleContinue();
      return;
    }

    setError(null);

    if (!identifier.trim()) {
      setError('Please enter your matric number, staff number, or username.');
      setStep(1);
      return;
    }

    const cleanCode = code.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
    if (!cleanCode) {
      setError('Please enter your 12-character one-time access code.');
      return;
    }

    if (!password) {
      setError('Please choose a new password.');
      return;
    }

    if (password !== confirmPassword) {
      setError('Passwords do not match. Please ensure both passwords match.');
      return;
    }

    setIsSubmitting(true);
    try {
      await api.redeemCode({
        identifier: identifier.trim(),
        code: cleanCode,
        password,
        newPassword: password,
      });

      setSuccess(true);
    } catch (err: any) {
      // Offline network failure check
      if (
        (typeof navigator !== 'undefined' && !navigator.onLine) ||
        err instanceof TypeError ||
        err?.message?.includes('Failed to fetch') ||
        err?.message?.includes('NetworkError') ||
        err?.status === 0
      ) {
        setError('Network connection required. Account redemption cannot be performed offline.');
        return;
      }

      // 429 Rate limiting
      if (err?.status === 429 || err?.message?.toLowerCase().includes('too many')) {
        setError(err.message || 'Too many redemption attempts. Please wait 5 minutes before trying again.');
        return;
      }

      // Generic invalid / expired code or identifier
      const msg = err?.message || '';
      if (msg.toLowerCase().includes('invalid or expired')) {
        setError(
          'Invalid or expired code or identifier. A code is cancelled after 5 wrong tries. If your code has expired or been cancelled, please contact your administrator or department head to issue a new one.'
        );
        return;
      }

      // Server password policy error or other server validation message
      setError(msg || 'Failed to redeem code. Please verify your details.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const pageShell = (children: React.ReactNode) => (
    <div className="min-h-screen bg-[#FAFBFC] relative overflow-hidden flex items-center justify-center p-4 sm:p-6">
      <BrandRings />
      <div className="relative w-full max-w-md space-y-6">{children}</div>
    </div>
  );

  // SUCCESS STATE
  if (success) {
    return pageShell(
      <div className="bg-card border rounded-lg shadow-sm p-8 flex flex-col items-center text-center gap-4">
        <div className="w-16 h-16 rounded-full bg-emerald-50 border border-emerald-200 text-primary flex items-center justify-center">
          <Check className="w-8 h-8" />
        </div>
        <div className="space-y-1.5">
          <h1 className="text-xl font-semibold tracking-tight text-foreground">
            {isReset ? 'Password Reset Successfully' : 'Account Activated Successfully'}
          </h1>
          <p className="text-sm text-muted-foreground">
            Your credentials are ready. Please log in with your new password.
          </p>
        </div>
        <Button onClick={() => navigate('/login')} className="w-full h-11 font-semibold mt-2">
          <span>Return to Login</span>
          <ArrowRight className="w-4 h-4 ml-2" />
        </Button>
      </div>
    );
  }

  // ACTIVE REDEMPTION FORM
  return pageShell(
    <>
      <div className="space-y-1.5">
        <span className="text-[13px] font-semibold tracking-[0.08em] text-slate-700">BCAMS</span>
        <h1 className="text-3xl font-semibold tracking-tight text-foreground">
          {isReset ? 'Reset Password' : 'Activate Account'}
        </h1>
        <p className="text-sm text-muted-foreground">
          {isReset
            ? 'An administrator or department head issues a one-time reset code to restore your account access.'
            : 'Two steps: tell us who you are, then enter your code and choose a password.'}
        </p>
      </div>

      <div className="bg-card border rounded-lg shadow-sm p-6 sm:p-7">
        {/* Step indicator */}
        <ol className="flex items-center gap-2.5 mb-5" aria-label="Progress">
          <li
            aria-current={step === 1 ? 'step' : undefined}
            className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-semibold bg-primary text-primary-foreground"
          >
            {step === 2 ? <Check className="w-3.5 h-3.5" /> : 1}
          </li>
          <li aria-hidden="true" className={`flex-1 h-0.5 ${step === 2 ? 'bg-primary' : 'bg-border'}`} />
          <li
            aria-current={step === 2 ? 'step' : undefined}
            className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-semibold ${step === 2 ? 'bg-primary text-primary-foreground' : 'border border-input text-muted-foreground'
              }`}
          >
            2
          </li>
        </ol>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1">
            <span className="text-xs font-semibold tracking-wide text-primary">STEP {step} OF 2</span>
            <h2 className="text-xl font-semibold tracking-tight text-foreground">
              {step === 1 ? 'Confirm your identity' : 'Code and new password'}
            </h2>
            {step === 1 && (
              <p className="text-sm text-muted-foreground">
                Use the matric number, staff number, or username on your account.
              </p>
            )}
          </div>

          {error && (
            <div
              role="alert"
              className="p-3 bg-destructive/10 border border-destructive/20 rounded-md text-destructive text-sm font-medium"
            >
              {error}
            </div>
          )}

          {step === 1 ? (
            <>
              <div className="space-y-1.5">
                <label htmlFor="identifier-input" className="text-sm font-medium text-foreground">
                  Institutional Identifier
                </label>
                <Input
                  id="identifier-input"
                  type="text"
                  placeholder="e.g. CSC/2023/001 or STAFF123"
                  value={identifier}
                  onChange={(e) => {
                    setIdentifier(e.target.value);
                    if (error) setError(null);
                  }}
                  className="h-11 text-sm"
                  autoComplete="username"
                  autoFocus
                  required
                />
                <p className="text-xs text-muted-foreground">Matric number, staff number, or username</p>
              </div>

              <Button type="button" onClick={handleContinue} className="w-full h-11 font-semibold">
                <span>Continue</span>
                <ArrowRight className="w-4 h-4 ml-2" />
              </Button>

              <div className="flex justify-center">
                <Link
                  to="/login"
                  className="text-sm text-primary hover:underline font-medium min-h-[44px] inline-flex items-center"
                >
                  Back to Sign In
                </Link>
              </div>
            </>
          ) : (
            <>
              <div className="space-y-1.5">
                <div className="flex justify-between items-center">
                  <label htmlFor="code-input" className="text-sm font-medium text-foreground">
                    12-Character Access Code
                  </label>
                  <span className="text-[11px] text-muted-foreground font-mono">XXXX-XXXX-XXXX</span>
                </div>
                <Input
                  id="code-input"
                  type="text"
                  placeholder="XXXX-XXXX-XXXX"
                  value={code}
                  onChange={handleCodeChange}
                  disabled={isSubmitting}
                  className="h-11 text-sm font-mono tracking-wider text-center font-bold"
                  maxLength={14}
                  autoComplete="one-time-code"
                  autoFocus
                  required
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="password-input" className="text-sm font-medium text-foreground">
                  New Password
                </label>
                <Input
                  id="password-input"
                  type="password"
                  placeholder="Minimum 10 characters"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (error) setError(null);
                  }}
                  disabled={isSubmitting}
                  className="h-11 text-sm"
                  autoComplete="new-password"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="confirm-password-input" className="text-sm font-medium text-foreground">
                  Confirm New Password
                </label>
                <Input
                  id="confirm-password-input"
                  type="password"
                  placeholder="Re-enter your password"
                  value={confirmPassword}
                  onChange={(e) => {
                    setConfirmPassword(e.target.value);
                    if (error) setError(null);
                  }}
                  disabled={isSubmitting}
                  className="h-11 text-sm"
                  autoComplete="new-password"
                  required
                />
              </div>

              <div className="flex gap-2.5 pt-1">
                <Button
                  type="button"
                  variant="outline"
                  className="h-11 px-5"
                  disabled={isSubmitting}
                  onClick={() => {
                    setError(null);
                    setStep(1);
                  }}
                >
                  <ArrowLeft className="w-4 h-4 mr-1.5" />
                  Back
                </Button>
                <Button type="submit" disabled={isSubmitting} className="flex-1 h-11 font-semibold">
                  {isSubmitting ? (
                    <>
                      <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                      <span>Processing...</span>
                    </>
                  ) : (
                    <span>{isReset ? 'Reset Password' : 'Activate Account'}</span>
                  )}
                </Button>
              </div>
            </>
          )}
        </form>
      </div>
    </>
  );
}

export default RedeemPage;