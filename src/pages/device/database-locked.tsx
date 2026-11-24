/**
 * BCAMS Desktop — Database Locked
 */

import React, { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useDeviceStore } from '@/stores/device-store';
import famsasLogoWhite from '@/assets/brand/famsas-logo-white.png';

const RECOVERY_STEPS = [
  {
    title: 'Verify OS User Account',
    body: 'Sign in with the same Windows or macOS account used during device enrollment.',
  },
  {
    title: 'Check system credentials.',
    body: 'Ensure Credential Manager or macOS Keychain is available and functioning.',
  },
  {
    title: 'Re-authenticate if required.',
    body: 'Connect to the campus network and refresh your administrative credentials where applicable.',
  },
  {
    title: 'Contact the Super Administrator.',
    body: 'If your original OS profile is unavailable, request assistance with device re-enrollment.',
  },
];

function Rings({ className = '', stroke = '#fff', opacity = 0.08 }: { className?: string; stroke?: string; opacity?: number }) {
  return (
    <svg
      width="460"
      height="460"
      viewBox="0 0 460 460"
      fill="none"
      stroke={stroke}
      strokeOpacity={opacity}
      strokeWidth="1.5"
      className={`pointer-events-none absolute right-0 top-0 ${className}`}
      aria-hidden="true"
    >
      <circle cx="460" cy="0" r="110" />
      <circle cx="460" cy="0" r="200" />
      <circle cx="460" cy="0" r="290" />
      <circle cx="460" cy="0" r="380" />
    </svg>
  );
}

export function DatabaseLockedPage() {
  const { fetchStatus, error } = useDeviceStore();
  const [isRetrying, setIsRetrying] = useState(false);

  const handleRetry = async () => {
    setIsRetrying(true);
    try {
      await fetchStatus();
    } finally {
      setIsRetrying(false);
    }
  };

  return (
    <div className="flex min-h-screen w-full flex-col overflow-hidden bg-slate-50 text-slate-900 lg:flex-row">
      {/* Left: slate panel */}
      <div className="relative flex flex-col justify-between gap-12 overflow-hidden bg-slate-700 p-8 text-white lg:w-[460px] lg:flex-none lg:p-12">
        {/* Decorative ghost watermark */}
        <img
          src={famsasLogoWhite}
          alt=""
          aria-hidden="true"
          className="absolute -bottom-24 -right-24 w-[640px] max-w-none opacity-[0.09] pointer-events-none select-none z-0 object-contain aspect-auto"
        />

        <div className="relative flex items-center gap-2.5">
          <span className="text-[15px] font-semibold tracking-wider">BCAMS</span>
        </div>

        <div className="relative flex flex-col gap-4">
          <h1 className="text-4xl font-semibold leading-tight tracking-tight">Database Locked</h1>
          <p className="max-w-[340px] text-[15px] leading-relaxed text-slate-200">
            The encrypted local database could not be unlocked. Access is temporarily restricted to
            protect your data.
          </p>
          <div className="flex items-center gap-2 self-start rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-900">
            Zero data deleted or quarantined
          </div>
        </div>

        <p className="relative text-xs text-slate-300">Attendance, verified.</p>
      </div>

      {/* Right: error + recovery steps */}
      <div className="relative flex flex-1 items-center justify-center p-8 lg:p-12">
        <main className="relative flex w-full max-w-[480px] flex-col gap-5">
          <div
            role="alert"
            className="flex items-start gap-3 rounded-[10px] border border-red-200 bg-red-50 px-4 py-3.5"
          >
            <div className="flex flex-col gap-0.5">
              <span className="text-[13px] font-semibold text-red-800">Unable to unlock database</span>
              <span className="text-[13px] leading-normal text-red-900">
                {error || 'The operating system could not retrieve the database encryption key.'}
              </span>
            </div>
          </div>

          <section className="flex flex-col gap-3.5">
            <h2 className="text-lg font-semibold tracking-tight">Documented Recovery Instructions</h2>
            <ol className="flex flex-col divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
              {RECOVERY_STEPS.map((step, i) => (
                <li key={step.title} className="flex items-start gap-3.5 px-[18px] py-4">
                  <span className="flex h-[26px] w-[26px] flex-none items-center justify-center rounded-full bg-slate-100 text-xs font-semibold text-slate-700">
                    {i + 1}
                  </span>
                  <span className="text-[13px] leading-relaxed text-slate-600">
                    <strong className="font-semibold text-slate-900">{step.title}</strong> {step.body}
                  </span>
                </li>
              ))}
            </ol>
          </section>

          <div className="flex justify-end">
            <Button
              onClick={handleRetry}
              disabled={isRetrying}
              className="h-11 gap-2 bg-primary-700 px-6 text-sm font-semibold text-white hover:bg-primary-800"
            >
              <RefreshCw className={`h-4 w-4 ${isRetrying ? 'animate-spin' : ''}`} aria-hidden="true" />
              {isRetrying ? 'Retrying...' : 'Retry'}
            </Button>
          </div>
        </main>
      </div>
    </div>
  );
}

export default DatabaseLockedPage;