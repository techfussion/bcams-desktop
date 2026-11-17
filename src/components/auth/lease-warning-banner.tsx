/**
 * BCAMS Desktop — Offline Lease Expiry Warning Banner
 *
 * Displays a warning banner when fewer than 48 hours remain on the active
 * device/workstation offline operating lease, with a countdown bar showing
 * how much of the 48-hour warning window is left.
 * Prompts the operator to connect to the campus network to automatically renew.
 */

import React, { useEffect, useState } from 'react';
import { Clock, Wifi } from 'lucide-react';

const WARNING_WINDOW_HOURS = 48;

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

  const hours = warningState.hoursRemaining;
  const percent = Math.max(0, Math.min(100, (hours / WARNING_WINDOW_HOURS) * 100));

  return (
    <div
      data-testid="lease-warning-banner"
      className="bg-card border-b border-border shadow-sm sticky top-0 z-40"
    >
      <div className="px-4 py-3 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-md bg-slate-700 text-white flex items-center justify-center shrink-0">
            <Clock className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-foreground">
              Offline lease expires in <span className="text-amber-700">{hours} hours</span>
            </p>
            <p className="text-xs text-muted-foreground mt-0.5">
              Connect to the campus network to renew your operating credentials automatically.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 h-9 px-3.5 rounded-md border border-input bg-background text-xs font-semibold text-slate-700 whitespace-nowrap shrink-0">
          <Wifi className="w-4 h-4" />
          <span>Connect to Campus Wi-Fi</span>
        </div>
      </div>
      <div
        role="img"
        aria-label={`${hours} of ${WARNING_WINDOW_HOURS} hours remaining`}
        className="h-1 bg-slate-200"
      >
        <div className="h-1 bg-amber-600 transition-all" style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
};