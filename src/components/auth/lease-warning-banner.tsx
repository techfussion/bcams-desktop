/**
 * BCAMS Desktop — Offline Lease Expiry Warning Banner (D1 / D-AUTH.12)
 *
 * Displays a prominent security warning banner when fewer than 48 hours
 * remain on the active device/workstation offline operating lease.
 * Prompts the operator to connect to the campus network to automatically renew.
 */

import React, { useEffect, useState } from 'react';
import { AlertTriangle, Wifi } from 'lucide-react';

export const LeaseWarningBanner: React.FC = () => {
  const [warningState, setWarningState] = useState<{
    warning: boolean;
    hoursRemaining: number;
  } | null>(null);

  useEffect(() => {
    let isMounted = true;

    const checkLease = async () => {
      try {
        if (typeof window !== 'undefined' && (window as any).bcamsDesktop?.auth?.getLeaseStatus) {
          const status = await (window as any).bcamsDesktop.auth.getLeaseStatus();
          if (isMounted) {
            if (status && status.warning && !status.expired) {
              setWarningState({
                warning: true,
                hoursRemaining: status.hoursRemaining ?? 0,
              });
            } else {
              setWarningState(null);
            }
          }
        }
      } catch {
        if (isMounted) setWarningState(null);
      }
    };

    checkLease();
    const interval = setInterval(checkLease, 60000); // Check once per minute
    return () => {
      isMounted = false;
      clearInterval(interval);
    };
  }, []);

  if (!warningState?.warning) return null;

  return (
    <div
      data-testid="lease-warning-banner"
      className="bg-amber-950/90 border-b border-amber-800 text-amber-200 px-4 py-2.5 flex items-center justify-between shadow-md sticky top-0 z-40 backdrop-blur-md"
    >
      <div className="flex items-center gap-3">
        <div className="p-1.5 rounded-lg bg-amber-900/60 text-amber-300">
          <AlertTriangle className="w-4 h-4 text-amber-400" />
        </div>
        <div>
          <div className="flex items-center gap-2">
            <span className="font-bold text-xs tracking-wide text-amber-100 uppercase">
              Offline Operating Lease Expiring
            </span>
            <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-amber-900 text-amber-300 font-semibold">
              {warningState.hoursRemaining}h remaining
            </span>
          </div>
          <p className="text-xs text-amber-300/80 mt-0.5">
            Connect this device to the campus network to automatically renew your operating credentials.
          </p>
        </div>
      </div>
      <div className="flex items-center gap-1.5 text-xs font-medium text-amber-300 bg-amber-900/40 px-2.5 py-1.5 rounded-lg border border-amber-800/60">
        <Wifi className="w-3.5 h-3.5 text-amber-400" />
        <span>Connect to Campus Wi-Fi</span>
      </div>
    </div>
  );
};

