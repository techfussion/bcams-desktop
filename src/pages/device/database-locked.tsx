/**
 * BCAMS Desktop — Blocking Database Locked Recovery Screen (C2.7 / Part B / Requirement 4)
 *
 * Rendered when EncryptedDatabase encounters DatabaseLockedError on failed safeStorage unwrap.
 * Provides clear diagnosis and documented recovery instructions without auto-quarantining or deleting data.
 */

import React, { useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Lock, AlertTriangle, RefreshCw, ShieldAlert, KeyRound, CheckCircle2 } from 'lucide-react';
import { useDeviceStore } from '@/stores/device-store';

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
    <div className="min-h-screen w-full flex items-center justify-center bg-slate-950 p-6 text-slate-100">
      <Card className="w-full max-w-2xl bg-slate-900 border-red-900/60 shadow-2xl">
        <CardHeader className="text-center pb-4 border-b border-slate-800">
          <div className="mx-auto w-16 h-16 rounded-full bg-red-950/80 border border-red-800 flex items-center justify-center mb-4 text-red-400">
            <Lock className="w-8 h-8" />
          </div>
          <CardTitle className="text-2xl font-bold text-red-400 flex items-center justify-center gap-2">
            <ShieldAlert className="w-6 h-6 text-red-500" />
            Encrypted Local Database Locked
          </CardTitle>
          <CardDescription className="text-slate-400 text-sm mt-1">
            The secure local database failed to unlock. Disk contents remain intact and protected.
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-6 pt-6">
          <div className="bg-red-950/40 border border-red-900/50 rounded-lg p-4 flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
            <div className="text-sm text-red-200">
              <p className="font-semibold mb-1">Fail-Closed Security Lock Active</p>
              <p className="text-red-300 text-xs">
                {error ||
                  'The safeStorage-wrapped 256-bit database key could not be unwrapped by the operating system credential store (DPAPI / Keychain).'}
              </p>
            </div>
          </div>

          <div className="space-y-4">
            <h4 className="text-sm font-semibold text-slate-200 flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-amber-400" />
              Documented Recovery Instructions
            </h4>

            <ol className="space-y-3 text-xs text-slate-300 list-decimal list-inside pl-2">
              <li className="leading-relaxed">
                <span className="font-medium text-slate-100">Verify OS User Account:</span> Confirm you
                are signed in to the exact same Windows or macOS user profile used during initial device
                enrollment. Cryptographic keys are bound to that user session.
              </li>
              <li className="leading-relaxed">
                <span className="font-medium text-slate-100">Check Security Subsystem:</span> Ensure
                the operating system's Credential Manager / Keychain / TPM service is enabled and responsive.
              </li>
              <li className="leading-relaxed">
                <span className="font-medium text-slate-100">Workstation Online Re-Authentication:</span> If
                operating on a Workstation, connect to the campus network and sign in with an active
                administrative account to refresh credentials.
              </li>
              <li className="leading-relaxed">
                <span className="font-medium text-slate-100">Super Administrator Intervention:</span> If
                the local OS user profile was reset or permanently corrupted, contact the Super Administrator
                to issue a fresh enrollment code from the Device Console.
              </li>
            </ol>
          </div>

          <div className="pt-4 border-t border-slate-800 flex items-center justify-between">
            <div className="text-xs text-slate-500 flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
              Zero data deleted or quarantined
            </div>

            <Button
              onClick={handleRetry}
              disabled={isRetrying}
              className="bg-red-600 hover:bg-red-700 text-white font-medium flex items-center gap-2"
            >
              <RefreshCw className={`w-4 h-4 ${isRetrying ? 'animate-spin' : ''}`} />
              {isRetrying ? 'Retrying...' : 'Retry Database Unlock'}
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

