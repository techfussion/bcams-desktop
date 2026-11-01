/**
 * BCAMS Desktop
 */

import React, { useState, useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useAuthStore } from '@/stores/auth-store';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { MfaEnrollmentModal } from '@/components/auth/mfa-enrollment-modal';
import {
  Fingerprint, Eye, EyeOff,
  DoorOpen, Loader2, ArrowRight,
} from 'lucide-react';
import { DevTestAccess } from '@/dev-test-access';

export function LoginPage() {
  const navigate = useNavigate();
  const { login, isAuthenticated, user, mfaPending, clearMfaPending } = useAuthStore();

  const [usernameOrEmail, setUsernameOrEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [useRecoveryCode, setUseRecoveryCode] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showMfaEnrollment, setShowMfaEnrollment] = useState(false);

  // Deep-link check on startup
  useEffect(() => {
    async function checkDeepLink() {
      if (typeof window !== 'undefined' && (window as any).bcamsDesktop?.auth?.getDeepLinkPayload) {
        const payload = await (window as any).bcamsDesktop.auth.getDeepLinkPayload();
        if (payload?.action === 'activate' && payload.token) {
          navigate(`/activate?token=${encodeURIComponent(payload.token)}`);
        } else if (payload?.action === 'reset-password' && payload.token) {
          navigate(`/reset-password?token=${encodeURIComponent(payload.token)}`);
        }
      }
    }
    checkDeepLink();
  }, [navigate]);

  // Navigate once authenticated
  useEffect(() => {
    if (isAuthenticated && user) {
      if (user.captureCapability === 'session_capture') {
        navigate('/attendance/capture', { replace: true });
      } else {
        navigate('/', { replace: true });
      }
    }
  }, [isAuthenticated, user, navigate]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!usernameOrEmail || !password) {
      setError('Please enter your username/email and password.');
      return;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      const res = await login({
        usernameOrEmail: usernameOrEmail.trim(),
        password,
        totpCode: mfaPending && !useRecoveryCode ? totpCode : undefined,
        recoveryCode: mfaPending && useRecoveryCode ? recoveryCode.trim() : undefined,
      });

      if (res.mfaRequired) {
        if (mfaPending?.requiresEnrollment) {
          setShowMfaEnrollment(true);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid credentials. Please verify and try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="h-full min-h-screen w-full bg-[#FAFBFC] flex flex-col lg:flex-row overflow-y-auto select-none">
      {/* ─── LEFT PANEL: Institutional Identity ────────────────────────────── */}
      <div className="w-full lg:w-1/2 min-h-[280px] bg-[#0F172A] p-6 sm:p-10 lg:p-14 flex flex-col justify-between text-white relative overflow-hidden order-2 lg:order-1">
        <svg
          className="absolute inset-0 h-full w-full pointer-events-none"
          viewBox="0 0 640 760"
          preserveAspectRatio="xMaxYMax slice"
          fill="none"
          stroke="white"
          strokeOpacity="0.12"
          strokeWidth="1.5"
          aria-hidden="true"
        >
          {[120, 190, 260, 330, 400].map((r) => (
            <circle key={r} cx="560" cy="640" r={r} />
          ))}
        </svg>

        <div className="relative z-10 flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-white flex items-center justify-center">
            <Fingerprint className="h-5 w-5 text-slate-700" />
          </div>
          <span className="text-lg font-semibold tracking-tight">BCAMS</span>
        </div>

        <div className="relative z-10 space-y-4 py-10">
          <h2 className="text-4xl sm:text-5xl lg:text-6xl font-semibold leading-[1.05] tracking-tight">
            Attendance,<br />verified.
          </h2>
          <p className="text-base text-slate-300 max-w-sm leading-relaxed">
            Biometric Class Attendance Management System.
          </p>
        </div>

        <div className="relative z-10 flex items-center justify-between text-xs text-slate-300">
          <span>v1.0</span>
          <div data-testid="dashboard-preview-placeholder" className="hidden" aria-hidden="true">
            Dashboard Preview Asset Placeholder
          </div>
        </div>
      </div>

      {/* ─── RIGHT PANEL: Authentication Form ──────────────────────────────── */}
      <div className="w-full lg:w-1/2 flex items-center justify-center p-6 sm:p-10 lg:p-12 order-1 lg:order-2">
        <div className="w-full max-w-md space-y-6">
          <div className="space-y-1.5">
            <span className="text-[10px] font-mono tracking-widest text-muted-foreground uppercase">
              Official Authentication
            </span>
            <h2 className="text-2xl font-bold tracking-tight text-foreground">
              {mfaPending ? 'Two-Factor Verification' : 'Sign In'}
            </h2>
            <p className="text-xs text-muted-foreground">
              {mfaPending
                ? 'Enter the 6-digit code from your authenticator application'
                : 'Enter your institutional account credentials to access your workspace'}
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {!mfaPending ? (
              <>
                <div className="space-y-1.5">
                  <label htmlFor="email" className="text-xs font-medium text-foreground">
                    Email Address or Staff ID
                  </label>
                  <Input
                    id="email"
                    type="text"
                    placeholder="e.g. j.doe@institution.edu or jdoe"
                    value={usernameOrEmail}
                    onChange={(e) => setUsernameOrEmail(e.target.value)}
                    disabled={isSubmitting}
                    autoFocus
                    className="h-10 text-sm"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label htmlFor="password" className="text-xs font-medium text-foreground">
                      Password
                    </label>
                    <Link
                      to="/forgot-password"
                      className="text-xs text-primary hover:underline font-medium"
                    >
                      Forgot password?
                    </Link>
                  </div>
                  <div className="relative">
                    <Input
                      id="password"
                      type={showPassword ? 'text' : 'password'}
                      placeholder="••••••••••••"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      disabled={isSubmitting}
                      className="h-10 text-sm pr-10"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <div className="space-y-4 animate-in fade-in zoom-in-95 duration-150">
                {!useRecoveryCode ? (
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-foreground">6-Digit Authenticator TOTP Code</label>
                    <Input
                      type="text"
                      maxLength={6}
                      placeholder="123456"
                      value={totpCode}
                      onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ''))}
                      disabled={isSubmitting}
                      autoFocus
                      className="h-12 tracking-widest text-center text-xl font-mono font-bold"
                    />
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-foreground">Single-Use Recovery Code</label>
                    <Input
                      type="text"
                      placeholder="XXXX-XXXX"
                      value={recoveryCode}
                      onChange={(e) => setRecoveryCode(e.target.value)}
                      disabled={isSubmitting}
                      autoFocus
                      className="h-10 font-mono text-sm uppercase"
                    />
                  </div>
                )}

                <div className="flex items-center justify-between text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setUseRecoveryCode(!useRecoveryCode);
                      setError(null);
                    }}
                    className="text-primary hover:underline"
                  >
                    {useRecoveryCode ? 'Use 6-digit authenticator code' : 'Lost authenticator? Use recovery code'}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      clearMfaPending();
                      setError(null);
                    }}
                    className="text-muted-foreground hover:text-foreground"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {error && (
              <div className="flex items-center gap-2 text-xs text-destructive bg-destructive/10 p-3 rounded-lg">
                <span>{error}</span>
              </div>
            )}

            <Button type="submit" disabled={isSubmitting} className="w-full h-10 font-medium">
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  Authenticating...
                </>
              ) : mfaPending ? (
                'Verify & Enter'
              ) : (
                <>
                  Sign In
                  <ArrowRight className="w-4 h-4 ml-2" />
                </>
              )}
            </Button>
          </form>

          {/* Account Activation & Gate Access Links */}
          <div className="pt-4 border-t space-y-3">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>Have an invitation or activation code?</span>
              <Link to="/activate" className="font-semibold text-primary hover:underline">
                Activate Account
              </Link>
            </div>

            <div className="pt-2">
              <Button
                variant="outline"
                className="w-full h-9 text-xs text-muted-foreground hover:text-foreground"
                onClick={() => navigate('/gate')}
              >
                <DoorOpen className="w-3.5 h-3.5 mr-2" />
                Gate Access
              </Button>
            </div>

            {/* Development / Test Access (Available in dev/test mode, stripped via build-time alias in production) */}
            <div className="pt-2 border-t">
              <DevTestAccess />
            </div>
          </div>
        </div>
      </div>

      {/* Mandatory Super Admin MFA Enrollment Modal */}
      {showMfaEnrollment && (
        <MfaEnrollmentModal
          isOpen={showMfaEnrollment}
          onCompleted={() => {
            setShowMfaEnrollment(false);
            clearMfaPending();
            // User now has active session
            navigate('/', { replace: true });
          }}
          onCancel={() => {
            setShowMfaEnrollment(false);
            clearMfaPending();
          }}
        />
      )}
    </div>
  );
}