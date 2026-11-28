/**
 * BCAMS Desktop
 */

import React, { useState, useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { api } from '@/api';
import { useAuthStore } from '@/stores/auth-store';
import { useDeviceStore } from '@/stores/device-store';
import { isSessionCapturer } from '@/lib/permissions';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { MfaEnrollmentModal } from '@/components/auth/mfa-enrollment-modal';
import {
  Eye, EyeOff,
  DoorOpen, Loader2, ArrowRight,
} from 'lucide-react';
import { DevTestAccess, type DevTestProfile } from '@/dev-test-access';
import famsasLogoWhite from '@/assets/brand/famsas-logo-white.png';

export function LoginPage() {
  const navigate = useNavigate();
  const { status: deviceStatus, deviceRole, fetchStatus } = useDeviceStore();
  const {
    login,
    isAuthenticated,
    user,
    mfaPending,
    clearMfaPending,
    sessionExpiredReason,
    clearSessionExpiredReason,
  } = useAuthStore();

  const [usernameOrEmail, setUsernameOrEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [useRecoveryCode, setUseRecoveryCode] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showMfaEnrollment, setShowMfaEnrollment] = useState(false);

  // Navigate once authenticated; enforce device enrollment before session capture
  useEffect(() => {
    if (!isAuthenticated || !user) return;
    let cancelled = false;

    const routeAuthenticatedUser = async () => {
      if (user.captureCapability === 'session_capture' || isSessionCapturer(user)) {
        const { useDeviceStore } = await import('@/stores/device-store');
        const store = useDeviceStore.getState();
        if (
          typeof window !== 'undefined' &&
          (window as any).bcamsDesktop?.device?.getStatus &&
          !store.hasFetchedStatus
        ) {
          await store.fetchStatus().catch(() => {});
        }
        if (cancelled) return;
        const latest = useDeviceStore.getState();
        const isDeviceReady =
          latest.status === 'ACTIVE' &&
          (!latest.deviceRole ||
            latest.deviceRole === 'WORKSTATION' ||
            latest.deviceRole === 'MOBILE_CAPTURE');
        navigate(isDeviceReady ? '/attendance/capture' : '/device/enrollment', { replace: true });
      } else {
        navigate('/', { replace: true });
      }
    };

    routeAuthenticatedUser();
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, user, navigate]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (sessionExpiredReason) clearSessionExpiredReason();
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
        if (res.requiresEnrollment || useAuthStore.getState().mfaPending?.requiresEnrollment) {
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
      <div className="w-full lg:w-[42%] min-h-[280px] bg-slate-700 p-6 sm:p-10 lg:p-14 flex flex-col justify-between text-white relative overflow-hidden order-2 lg:order-1">
        {/* Decorative ghost watermark */}
        <img
          src={famsasLogoWhite}
          alt=""
          aria-hidden="true"
          className="absolute -bottom-24 -right-24 w-[640px] max-w-none opacity-[0.09] pointer-events-none select-none z-0 object-contain aspect-auto"
        />

        <div className="relative z-10 flex flex-col gap-1">
          <span className="text-lg font-semibold tracking-tight">BCAMS</span>
          {/* <span className="text-xs text-slate-300 font-normal">
            FAMSAS College of Health Science &amp; Technology, Keffi
          </span> */}
        </div>

        <div className="relative z-10 space-y-4 py-10">
          <h2 className="text-4xl sm:text-5xl lg:text-6xl font-semibold leading-[1.05] tracking-tight">
            FAMSAS
          </h2>
          <p className="text-base text-slate-300 max-w-sm leading-relaxed">
            College of Health Science &amp; Technology, Keffi
          </p>
        </div>

        <div className="relative z-10 flex items-center justify-between text-xs text-slate-300">
          <span>Powered by <span className='text-primary-400'>OAKMONT SOLUTIONS</span></span>
          <div data-testid="dashboard-preview-placeholder" className="hidden" aria-hidden="true">
            Dashboard Preview Asset Placeholder
          </div>
        </div>
      </div>

      {/* ─── RIGHT PANEL: Authentication Form ──────────────────────────────── */}
      <div className="w-full lg:w-[58%] flex items-center justify-center p-6 sm:p-10 lg:p-12 order-1 lg:order-2">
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
                    Email Address or Staff ID / Username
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
                      to="/activate?mode=reset"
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

            {(error || sessionExpiredReason) && (
              <div className="flex items-center gap-2 text-xs text-destructive bg-destructive/10 p-3 rounded-lg">
                <span>{error || sessionExpiredReason}</span>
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
              <span>Have an access code?</span>
              <Link to="/activate" className="font-semibold text-primary hover:underline">
                Activate my account
              </Link>
            </div>

            <div className="pt-2">
              <Button
                variant="outline"
                className="w-full h-9 text-xs text-muted-foreground hover:text-foreground"
                onClick={async () => {
                  setError(null);
                  try {
                    if (typeof fetchStatus === 'function') {
                      await fetchStatus();
                    }
                    const freshState = useDeviceStore.getState();
                    if (!freshState.isEnrolled || freshState.status === 'UNENROLLED' || freshState.status === 'PENDING' || freshState.status === 'DEVICE_UNKNOWN') {
                      navigate('/device/enrollment');
                      return;
                    }
                    if (freshState.status === 'SUSPENDED') {
                      setError('Device is suspended. Gate access is disabled until reinstated by an administrator.');
                      return;
                    }
                    if (freshState.status === 'REVOKED') {
                      setError('Device has been cryptographically revoked. Gate access is permanently disabled.');
                      return;
                    }
                    if (freshState.deviceRole !== 'GATE_TERMINAL') {
                      setError('This device is registered as a Workstation. Gate Access requires a Gate Terminal.');
                      return;
                    }
                    if (freshState.hasExitCode !== false && (window as any).bcamsDesktop?.kiosk?.enter) {
                      try {
                        await (window as any).bcamsDesktop.kiosk.enter();
                        useDeviceStore.setState({ kioskActive: true });
                      } catch (kioskErr: any) {
                        setError(kioskErr?.message || 'Unable to enter kiosk mode.');
                        return;
                      }
                    } else {
                      useDeviceStore.setState({ kioskActive: freshState.hasExitCode !== false });
                    }
                    navigate('/gate');
                  } catch {
                    navigate('/device/enrollment');
                  }
                }}
              >
                <DoorOpen className="w-3.5 h-3.5 mr-2" />
                Gate Access
              </Button>
            </div>

            {/* Development / Test Access (Available in dev/test mode, stripped via build-time alias in production) */}
            <div className="pt-2 border-t">
              <DevTestAccess
                onSelectRole={(roleProfile: DevTestProfile) => {
                  setUsernameOrEmail(roleProfile.username);
                  setPassword(roleProfile.password);
                }}
                disabled={isSubmitting}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Mandatory Super Admin MFA Enrollment Modal */}
      {showMfaEnrollment && (
        <MfaEnrollmentModal
          isOpen={showMfaEnrollment}
          onCompleted={async () => {
            setShowMfaEnrollment(false);
            clearMfaPending();
            try {
              const currentUser = await api.getCurrentUser();
              useAuthStore.setState({
                user: currentUser,
                isAuthenticated: true,
                isLoading: false,
                isLocked: false,
                mfaPending: null,
              });
            } catch {
              // Best-effort user profile sync
            }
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