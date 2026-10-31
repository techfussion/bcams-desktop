/**
 * BCAMS Desktop — Device Suspended Banner (C2.5 / Locked Decision L3)
 *
 * Displays high-visibility security alert when device is placed into SUSPENDED state
 * by Super Admin or due to peripheral hardware scanner serial mismatch.
 */

import React from 'react';
import { useDeviceStore } from '@/stores/device-store';
import { ShieldAlert, AlertOctagon } from 'lucide-react';

export const DeviceSuspendedBanner: React.FC = () => {
  const { status, humanDeviceId } = useDeviceStore();

  if (status !== 'SUSPENDED') {
    return null;
  }

  return (
    <div className="bg-rose-950/90 border-b border-rose-800 text-rose-200 px-4 py-3 flex items-center justify-between shadow-lg sticky top-0 z-50 backdrop-blur-md">
      <div className="flex items-center gap-3">
        <div className="p-2 rounded-lg bg-rose-900/60 text-rose-300">
          <ShieldAlert className="w-5 h-5 text-rose-400" />
        </div>
        <div>
          <div className="flex items-center gap-2">
            <span className="font-bold text-sm tracking-wide text-rose-100 uppercase">
              Device Suspended
            </span>
            <span className="font-mono text-xs px-2 py-0.5 rounded bg-rose-900 text-rose-300">
              {humanDeviceId || 'TERMINAL'}
            </span>
          </div>
          <p className="text-xs text-rose-300/80 mt-0.5">
            This device has been placed on administrative suspension. Biometric capture and session operations are paused.
          </p>
        </div>
      </div>
      <div className="flex items-center gap-2 text-xs font-medium text-rose-300 bg-rose-900/40 px-3 py-1.5 rounded-lg border border-rose-800/60">
        <AlertOctagon className="w-4 h-4 text-rose-400" />
        <span>Contact Institution Super Admin</span>
      </div>
    </div>
  );
};

