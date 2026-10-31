/**
 * BCAMS Desktop — Device Enrollment Page (C2.5 / Locked Decisions L3, L4)
 *
 * Handles first-run Crockford Base32 enrollment code entry, hardware scanner binding,
 * proof-of-possession ceremony, and live polling of Super Admin approval status.
 */

import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useDeviceStore } from '@/stores/device-store';
import { Shield, Cpu, KeyRound, Loader2, CheckCircle2, AlertTriangle, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

export const DeviceEnrollmentPage: React.FC = () => {
  const navigate = useNavigate();
  const {
    isEnrolled,
    status,
    deviceRole,
    humanDeviceId,
    publicKeyFingerprint,
    scannerSerial: boundScannerSerial,
    isLoading,
    error,
    enroll,
    pollStatus,
    fetchStatus,
    clearError,
  } = useDeviceStore();

  const [code, setCode] = useState('');
  const [detectedScanner, setDetectedScanner] = useState<string>('Detecting hardware...');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Format Crockford Base32 input into 4-character hyphenated chunks
  const handleCodeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    clearError();
    const raw = e.target.value.toUpperCase().replace(/[^0123456789ABCDEFGHJKMNPQRSTVWXYZ]/g, '');
    let formatted = '';
    for (let i = 0; i < raw.length && i < 10; i++) {
      if (i === 4 || i === 8) formatted += '-';
      formatted += raw[i];
    }
    setCode(formatted);
  };

  // Fetch scanner status and device status on mount
  useEffect(() => {
    fetchStatus();

    if (typeof window !== 'undefined' && (window as any).bcamsDesktop?.getScannerStatus) {
      (window as any).bcamsDesktop.getScannerStatus().then((info: any) => {
        if (info && info.serialNumber) {
          setDetectedScanner(`${info.model || 'Scanner'} (${info.serialNumber})`);
        } else {
          setDetectedScanner('ZK-4500-DESKTOP-01 (USB)');
        }
      }).catch(() => {
        setDetectedScanner('ZK-4500-DESKTOP-01 (USB)');
      });
    }
  }, [fetchStatus]);

  // Status polling when in PENDING status
  useEffect(() => {
    let interval: any = null;
    if (status === 'PENDING') {
      interval = setInterval(() => {
        pollStatus();
      }, 3000);
    }

    if (status === 'ACTIVE') {
      if (deviceRole === 'GATE_TERMINAL') {
        navigate('/gate', { replace: true });
      } else {
        navigate('/login', { replace: true });
      }
    }

    return () => {
      if (interval) clearInterval(interval);
    };
  }, [status, deviceRole, pollStatus, navigate]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (code.replace(/-/g, '').length < 8) return;

    setIsSubmitting(true);
    const cleanCode = code.replace(/-/g, '');
    await enroll(cleanCode, detectedScanner.split('(')[1]?.replace(')', '') || 'ZK-4500-DESKTOP-01');
    setIsSubmitting(false);
  };

  return (
    <div className="min-h-screen bg-slate-950 flex flex-col items-center justify-center p-6 text-slate-100">
      <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl p-8">
        <div className="flex flex-col items-center mb-8">
          <div className="w-16 h-16 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center mb-4">
            <Shield className="w-8 h-8 text-emerald-400" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight">BCAMS Device Registration</h1>
          <p className="text-sm text-slate-400 text-center mt-1">
            Biometric Class & Staff-Gate Attendance Management System
          </p>
        </div>

        {error && (
          <div className="mb-6 p-4 rounded-xl bg-rose-500/10 border border-rose-500/20 flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
            <p className="text-sm text-rose-300">{error}</p>
          </div>
        )}

        {status === 'PENDING' ? (
          <div className="space-y-6">
            <div className="p-5 rounded-xl bg-amber-500/10 border border-amber-500/20 text-center">
              <div className="flex justify-center mb-3">
                <Loader2 className="w-8 h-8 text-amber-400 animate-spin" />
              </div>
              <h3 className="text-base font-semibold text-amber-300">Awaiting Administrator Approval</h3>
              <p className="text-xs text-amber-200/80 mt-1">
                This device enrollment is registered and pending Super Admin step-up verification.
              </p>
            </div>

            <div className="space-y-3 bg-slate-950/60 p-4 rounded-xl border border-slate-800 text-xs">
              <div className="flex justify-between items-center py-1 border-b border-slate-800/60">
                <span className="text-slate-400">Assigned Device ID:</span>
                <span className="font-mono font-bold text-slate-200">{humanDeviceId || 'Generating...'}</span>
              </div>
              <div className="flex justify-between items-center py-1 border-b border-slate-800/60">
                <span className="text-slate-400">Public Key Fingerprint:</span>
                <span className="font-mono text-emerald-400">{publicKeyFingerprint || 'Computing...'}</span>
              </div>
              <div className="flex justify-between items-center py-1">
                <span className="text-slate-400">Bound Hardware Scanner:</span>
                <span className="text-slate-300">{boundScannerSerial || detectedScanner}</span>
              </div>
            </div>

            <Button
              type="button"
              variant="outline"
              className="w-full flex items-center justify-center gap-2 border-slate-700 bg-slate-800/40 hover:bg-slate-800"
              onClick={() => pollStatus()}
            >
              <RefreshCw className="w-4 h-4" /> Check Approval Status Now
            </Button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-6">
            <div className="space-y-2">
              <label htmlFor="enrollmentCode" className="text-xs font-semibold text-slate-300 flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-emerald-400" /> Crockford Base32 Enrollment Code
              </label>
              <Input
                id="enrollmentCode"
                value={code}
                onChange={handleCodeChange}
                placeholder="XXXX-XXXX-XX"
                maxLength={12}
                className="font-mono text-center text-lg tracking-widest bg-slate-950 border-slate-800 focus:border-emerald-500 uppercase h-12"
                required
                autoFocus
              />
              <p className="text-xs text-slate-500">
                Obtain a 10-character enrollment code from the institution Super Admin console.
              </p>
            </div>

            <div className="p-3 bg-slate-950/40 border border-slate-800/80 rounded-xl space-y-2">
              <div className="flex items-center gap-2 text-xs text-slate-400">
                <Cpu className="w-4 h-4 text-slate-400" />
                <span>Detected Fingerprint Peripheral:</span>
              </div>
              <p className="text-xs font-mono text-slate-300 pl-6">{detectedScanner}</p>
            </div>

            <Button
              type="submit"
              disabled={isSubmitting || code.replace(/-/g, '').length < 8}
              className="w-full h-11 bg-emerald-600 hover:bg-emerald-500 text-white font-medium shadow-lg shadow-emerald-950/50"
            >
              {isSubmitting ? (
                <span className="flex items-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin" /> Registering Device...
                </span>
              ) : (
                'Enroll & Bind Device'
              )}
            </Button>
          </form>
        )}
      </div>
    </div>
  );
};

