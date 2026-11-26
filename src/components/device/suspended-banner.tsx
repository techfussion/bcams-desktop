/**
 * BCAMS Desktop — Device Suspended Banner
 * Security alert shown when the device is placed into SUSPENDED state
 */

import React from 'react';
import { useDeviceStore } from '@/stores/device-store';
import { ShieldAlert, Phone } from 'lucide-react';

export const DeviceSuspendedBanner: React.FC = () => {
  const { status, humanDeviceId } = useDeviceStore();

  if (status !== 'SUSPENDED') {
    return null;
  }

  return (
    <div
      role="alert"
      className="sticky top-0 z-50 flex flex-wrap items-center justify-between gap-4 border-b border-rose-200 bg-rose-50 px-8 py-3.5"
    >
      <div className="flex items-center gap-3.5">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] bg-rose-100">
          <ShieldAlert className="h-5 w-5 text-rose-700" />
        </div>
        <div className="flex flex-col gap-0.5">
          <div className="flex items-center gap-2.5">
            <span className="text-sm font-semibold text-rose-800">Device suspended</span>
            <span className="rounded-md border border-rose-200 bg-white px-2 py-0.5 font-mono text-xs text-rose-800">
              {humanDeviceId || 'TERMINAL'}
            </span>
          </div>
          <p className="text-[13px] leading-relaxed text-rose-900">
            This device is on administrative suspension. Biometric capture and session operations are paused.
          </p>
        </div>
      </div>
      <span className="flex items-center gap-2 rounded-full border border-rose-200 bg-white px-3.5 py-2 text-xs font-semibold text-rose-800">
        <Phone className="h-3.5 w-3.5 text-rose-700" />
        Contact the institution Super Admin
      </span>
    </div>
  );
};