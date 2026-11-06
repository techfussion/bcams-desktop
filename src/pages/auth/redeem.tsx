/**
 * BCAMS Desktop — One-Time Code Redemption Page (Chunk I1b / Decision B1a)
 *
 * Implements the single unified redemption workflow for both account activation
 * and administrator-issued password reset:
 * - Identifier: matric number, staff number, or username
 * - One-time code: 12-character Crockford Base32 (XXXX-XXXX-XXXX)
 * - New password + confirmation (minimum 10 characters per backend policy)
 * - Modes: activation (default) and password reset (?mode=reset)
 * - States: success, generic invalid/expired (5 wrong tries notice), 429 rate limit,
 *           password policy error, mismatched confirmation, offline
 */

import React, { useState } from 'react';
import { useNavigate, useSearchParams, Link } from 'react-router-dom';
import { api } from '@/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import {
  ShieldAlert,
  ShieldCheck,
  KeyRound,
  Loader2,
  ArrowRight,
  ArrowLeft,
  Info,
} from 'lucide-react';

export function RedeemPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const isReset = searchParams.get('mode') === 'reset';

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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!identifier.trim()) {
      setError('Please enter your matric number, staff number, or username.');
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

  // SUCCESS STATE
  if (success) {
    return (
      <div className="min-h-screen bg-[#FAFBFC] flex items-center justify-center p-4 sm:p-6 select-none">
        <div className="w-full max-w-lg space-y-6">
          <Card className="border shadow-lg rounded-xl overflow-hidden bg-card">
            <CardHeader className="text-center p-6 pb-2">
              <div className="w-14 h-14 rounded-2xl bg-emerald-500/10 text-emerald-600 flex items-center justify-center mx-auto mb-3">
                <ShieldCheck className="w-8 h-8 text-emerald-600" />
              </div>
              <CardTitle className="text-xl font-bold tracking-tight text-foreground">
                {isReset ? 'Password Reset Successfully' : 'Account Activated Successfully'}
              </CardTitle>
              <CardDescription className="text-xs text-muted-foreground mt-2">
                Your credentials are ready. Please log in with your new password.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-6 space-y-4">
              <Button
                onClick={() => navigate('/login')}
                className="w-full h-10 font-medium bg-primary text-white hover:bg-primary/90"
              >
                <span>Return to Login</span>
                <ArrowRight className="w-4 h-4 ml-2" />
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  // ACTIVE REDEMPTION FORM
  return (
    <div className="min-h-screen bg-[#FAFBFC] flex items-center justify-center p-4 sm:p-6 select-none">
      <div className="w-full max-w-lg space-y-6">
        <div className="flex items-center gap-2">
          <Link
            to="/login"
            className="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1 font-medium"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Sign In</span>
          </Link>
        </div>

        <Card className="border shadow-lg rounded-xl overflow-hidden bg-card">
          <CardHeader className="p-6 pb-2 space-y-1">
            <div className="flex items-center space-x-2 mb-2">
              <div className="p-2 rounded-lg bg-primary/10 text-primary">
                <KeyRound className="w-5 h-5" />
              </div>
              <div>
                <CardTitle className="text-xl font-bold tracking-tight text-foreground">
                  {isReset ? 'Reset Password' : 'Activate Account'}
                </CardTitle>
              </div>
            </div>
            <CardDescription className="text-xs text-muted-foreground">
              {isReset ? (
                <span>
                  An administrator or department head issues a one-time reset code to restore your account access.
                </span>
              ) : (
                <span>
                  Enter your unique institutional identifier, 12-character activation code, and choose a secure password.
                </span>
              )}
            </CardDescription>
          </CardHeader>

          <CardContent className="p-6 space-y-4">
            {error && (
              <div className="p-3 bg-destructive/10 border border-destructive/20 rounded-lg text-destructive text-sm flex items-start space-x-2">
                <ShieldAlert className="w-5 h-5 text-destructive shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <span className="font-medium">{error}</span>
                </div>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="identifier-input" className="text-xs font-medium text-foreground">
                  Institutional Identifier (matric number, staff number, or username)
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
                  disabled={isSubmitting}
                  className="h-10 text-sm"
                  autoComplete="username"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex justify-between items-center">
                  <label htmlFor="code-input" className="text-xs font-medium text-foreground">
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
                  className="h-10 text-sm font-mono tracking-wider text-center font-bold"
                  maxLength={14}
                  autoComplete="one-time-code"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="password-input" className="text-xs font-medium text-foreground">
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
                  className="h-10 text-sm"
                  autoComplete="new-password"
                  required
                />
                <p className="text-[11px] text-muted-foreground flex items-center gap-1">
                  <Info className="w-3 h-3" /> Minimum 10 characters conforming to institutional policy.
                </p>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="confirm-password-input" className="text-xs font-medium text-foreground">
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
                  className="h-10 text-sm"
                  autoComplete="new-password"
                  required
                />
              </div>

              <Button
                type="submit"
                disabled={isSubmitting}
                className="w-full h-10 font-medium bg-primary hover:bg-primary/90 text-white mt-2"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                    <span>Processing...</span>
                  </>
                ) : (
                  <>
                    <span>{isReset ? 'Reset Password' : 'Activate Account'}</span>
                    <ArrowRight className="w-4 h-4 ml-2" />
                  </>
                )}
              </Button>
            </form>

            <div className="pt-2 text-center">
              <Link
                to="/login"
                className="text-xs text-muted-foreground hover:text-foreground inline-flex items-center space-x-1 transition-colors"
              >
                <ArrowLeft className="w-3 h-3 mr-1" />
                <span>Back to Login</span>
              </Link>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

export default RedeemPage;
