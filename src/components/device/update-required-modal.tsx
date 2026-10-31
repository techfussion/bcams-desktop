/**
 * BCAMS Desktop — Update Required Modal (C2.5 / Requirement 7)
 *
 * Enforces server-authoritative minimum client version (minVersion).
 * Blocks biometric captures and session operations until client application is updated.
 */

import React from 'react';
import { useDeviceStore } from '@/stores/device-store';
import { AlertTriangle, Download, ArrowUpCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';

export const UpdateRequiredModal: React.FC = () => {
  const { updateRequired, minVersion, appVersion } = useDeviceStore();

  if (!updateRequired) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-md w-full p-6 shadow-2xl text-slate-100">
        <div className="flex flex-col items-center text-center">
          <div className="w-14 h-14 rounded-2xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center mb-4 text-amber-400">
            <ArrowUpCircle className="w-8 h-8" />
          </div>
          <h2 className="text-xl font-bold tracking-tight">Software Update Required</h2>
          <p className="text-sm text-slate-400 mt-2">
            The BCAMS central server requires a minimum desktop client version to ensure biometric and security protocol compliance.
          </p>

          <div className="w-full bg-slate-950/60 border border-slate-800/80 rounded-xl p-3 my-5 text-xs flex justify-around">
            <div>
              <span className="text-slate-500 block">Your Version:</span>
              <span className="font-mono font-bold text-rose-400">{appVersion || '1.0.0'}</span>
            </div>
            <div className="h-full w-px bg-slate-800" />
            <div>
              <span className="text-slate-500 block">Required Minimum:</span>
              <span className="font-mono font-bold text-emerald-400">{minVersion || '1.2.0'}</span>
            </div>
          </div>

          <p className="text-xs text-amber-300/80 mb-6 flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            Biometric captures are paused until update installation is completed.
          </p>

          <Button
            type="button"
            className="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-medium flex items-center justify-center gap-2"
            onClick={() => {
              if (typeof window !== 'undefined' && (window as any).bcamsDesktop?.openExternal) {
                (window as any).bcamsDesktop.openExternal('https://bcams.institution.edu/download');
              }
            }}
          >
            <Download className="w-4 h-4" /> Download Latest Release
          </Button>
        </div>
      </div>
    </div>
  );
};

