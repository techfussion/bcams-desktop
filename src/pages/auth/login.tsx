/**
 * BCAMS Desktop — Production Institutional Login Page (C2.4 / L7 / L8)
 *
 * Professional split-screen layout with institutional credential authentication,
 * MFA challenge resolution, deep-link handling, and turnstile gate navigation.
 * Zero mock adapters, auto-logins, or persona pickers.
 */

import React, { useState, useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useAuthStore } from '@/stores/auth-store';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { MfaEnrollmentModal } from '@/components/auth/mfa-enrollment-modal';
import {
  Fingerprint, Lock, Eye, EyeOff,
  DoorOpen, ShieldCheck, Loader2, ArrowRight,
  ShieldAlert, KeyRound, Laptop, CheckCircle2,
  BarChart3, Users, CalendarCheck,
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
      {/* ─── LEFT PANEL: Institutional Identity & System Preview ───────────── */}
      <div className="w-full lg:w-1/2 bg-gradient-to-br from-slate-900 via-slate-800 to-indigo-950 p-6 sm:p-10 lg:p-12 flex flex-col justify-between text-white relative overflow-hidden order-2 lg:order-1">
        <div className="absolute -top-24 -left-24 w-96 h-96 bg-primary/20 rounded-full blur-3xl pointer-events-none" />
        <div className="absolute -bottom-24 -right-24 w-96 h-96 bg-indigo-500/10 rounded-full blur-3xl pointer-events-none" />

        <div className="relative z-10 space-y-2">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-primary flex items-center justify-center shadow-lg shadow-primary/30">
              <Fingerprint className="h-5 w-5 text-white" />
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight text-white flex items-center gap-2">
                BCAMS <span className="text-xs px-2 py-0.5 rounded bg-white/10 font-medium text-slate-300">Desktop</span>
              </h1>
              <p className="text-xs text-slate-400">Biometric Class Attendance Management System</p>
            </div>
          </div>
          <p className="text-xs text-slate-300 max-w-md pt-2 leading-relaxed">
            Enterprise tertiary institution platform providing biometric verification, offline synchronization, and centralized academic progression.
          </p>
        </div>

        {/* The Laptop Frame with Dashboard Preview Placeholder */}
        <div className="my-6 sm:my-8 relative z-10 flex flex-col items-center max-w-xl mx-auto w-full">
          <div
            id="dashboard-preview-laptop"
            data-testid="dashboard-preview-placeholder"
            className="w-full bg-slate-950 rounded-t-2xl p-2 sm:p-3 pb-0 shadow-2xl border border-slate-700/60 ring-1 ring-white/10"
          >
            <div className="flex items-center justify-center pb-2">
              <div className="w-1.5 h-1.5 rounded-full bg-slate-700" />
            </div>

            <div className="bg-[#0F172A] rounded-t-lg overflow-hidden border border-slate-800 text-slate-200 aspect-[16/10] flex flex-col justify-between p-3 sm:p-4 relative">
              <div className="absolute top-2 right-2 z-20">
                <span className="text-[10px] bg-slate-900/90 text-indigo-300 border border-indigo-500/30 px-2 py-0.5 rounded-full font-medium flex items-center gap-1 shadow-sm">
                  <Laptop className="h-3 w-3" /> Dashboard Preview Asset Placeholder
                </span>
              </div>

              <div className="flex items-center justify-between border-b border-slate-800 pb-2 flex-shrink-0">
                <div className="flex items-center gap-2">
                  <div className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse" />
                  <span className="font-semibold text-[11px] text-white">BCAMS Academic Dashboard</span>
                </div>
                <span className="text-[10px] text-slate-400 font-mono">Session 2026/2027 • Semester 1</span>
              </div>

              <div className="grid grid-cols-3 gap-2 my-auto pt-1">
                <div className="p-2 rounded bg-slate-800/80 border border-slate-700/60">
                  <div className="flex items-center justify-between text-[10px] text-slate-400">
                    <span>Enrolled</span>
                    <Users className="h-3 w-3 text-indigo-400" />
                  </div>
                  <div className="text-sm font-bold text-white mt-0.5">3,842</div>
                  <div className="text-[9px] text-emerald-400 mt-0.5">98.2% Biometric</div>
                </div>

                <div className="p-2 rounded bg-slate-800/80 border border-slate-700/60">
                  <div className="flex items-center justify-between text-[10px] text-slate-400">
                    <span>Active Sessions</span>
                    <CalendarCheck className="h-3 w-3 text-emerald-400" />
                  </div>
                  <div className="text-sm font-bold text-emerald-400 mt-0.5">14 Live</div>
                  <div className="text-[9px] text-slate-400 mt-0.5">Geofence Verified</div>
                </div>

                <div className="p-2 rounded bg-slate-800/80 border border-slate-700/60">
                  <div className="flex items-center justify-between text-[10px] text-slate-400">
                    <span>Clearance</span>
                    <BarChart3 className="h-3 w-3 text-purple-400" />
                  </div>
                  <div className="text-sm font-bold text-white mt-0.5">84.6%</div>
                  <div className="text-[9px] text-indigo-300 mt-0.5">Threshold ≥70%</div>
                </div>
              </div>

              <div className="p-2 rounded bg-slate-900/90 border border-slate-800/80 text-[10px] flex items-center justify-between text-slate-300 mt-1">
                <div className="flex items-center gap-2">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                  <span>CSC 201 • Lecture Theatre 1 (118 Scans Synchronized)</span>
                </div>
                <span className="text-[9px] text-slate-400 font-mono">10:42 AM</span>
              </div>
            </div>
          </div>

          <div className="w-[104%] h-3 bg-gradient-to-b from-slate-600 via-slate-700 to-slate-800 rounded-b-xl shadow-2xl relative border-t border-slate-500/40">
            <div className="w-16 h-1 bg-slate-900 rounded-b-md mx-auto" />
          </div>
        </div>

        <div className="relative z-10 pt-4 border-t border-white/10 flex items-center justify-between text-xs text-slate-400">
          <span>University Portal v1.0</span>
          <span>Security Hardened</span>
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
                <ShieldAlert className="w-4 h-4 shrink-0" />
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
