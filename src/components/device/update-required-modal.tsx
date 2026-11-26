/**
 * BCAMS Desktop — Update Required Modal
 *
 * Enforces server-authoritative minimum client version (minVersion).
 * Blocks biometric captures and session operations until the client is updated.
 */

import React from 'react';
import { useDeviceStore } from '@/stores/device-store';
import { Download } from 'lucide-react';
import { Button } from '@/components/ui/button';

const Rings: React.FC = () => (
  <svg
    width="280"
    height="160"
    viewBox="0 0 280 160"
    fill="none"
    stroke="#334155"
    strokeOpacity="0.06"
    strokeWidth="1.5"
    className="pointer-events-none absolute right-0 top-0"
    aria-hidden="true"
  >
    <circle cx="280" cy="0" r="70" />
    <circle cx="280" cy="0" r="120" />
    <circle cx="280" cy="0" r="170" />
  </svg>
);

export const UpdateRequiredModal: React.FC = () => {
  const { updateRequired, minVersion, appVersion } = useDeviceStore();

  if (!updateRequired) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-400/90 p-4 backdrop-blur-sm">
      <div
        role="dialog"
        aria-labelledby="update-required-title"
        className="relative flex w-full max-w-[460px] flex-col items-center gap-5 overflow-hidden rounded-2xl bg-white p-8 text-center shadow-2xl"
      >
        <Rings />

        <div className="relative flex flex-col gap-2">
          <h2 id="update-required-title" className="text-[22px] font-semibold tracking-tight text-slate-900">
            Software update required
          </h2>
          <p className="text-sm leading-relaxed text-slate-600">
            The BCAMS server needs a newer version of this app to keep biometric and security checks compliant.
          </p>
        </div>

        <div className="relative grid w-full grid-cols-2 gap-3">
          <div className="rounded-[10px] bg-slate-50 p-3.5 text-left">
            <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-600">Your version</div>
            <div className="mt-1.5 font-mono text-xl font-semibold text-rose-700">{appVersion || '1.0.0'}</div>
          </div>
          <div className="rounded-[10px] border border-emerald-200 bg-emerald-50 p-3.5 text-left">
            <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-emerald-700">Required minimum</div>
            <div className="mt-1.5 font-mono text-xl font-semibold text-emerald-900">{minVersion || '1.2.0'}</div>
          </div>
        </div>

        <Button
          type="button"
          className="relative h-12 w-full gap-2 rounded-[10px] bg-primary text-sm font-semibold text-white hover:bg-primary-600"
          onClick={() => {
            if (typeof window !== 'undefined' && (window as any).bcamsDesktop?.openExternal) {
              (window as any).bcamsDesktop.openExternal('https://bcams.institution.edu/download');
            }
          }}
        >
          <Download className="h-4 w-4" /> Download latest release
        </Button>
      </div>
    </div>
  );
};