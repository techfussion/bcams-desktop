/**
 * BCAMS Desktop — Gate Kiosk Exit Dialog
 *
 * Provides authorized administrator exit from Gate Terminal fullscreen kiosk mode
 * upon verification of Admin PIN (Argon2id offline verifier or system PIN).
 */

import React, { useState } from 'react';
import { Lock, LogOut, Loader2, AlertCircle, KeyRound, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

interface KioskExitDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
}

export const KioskExitDialog: React.FC<KioskExitDialogProps> = ({ isOpen, onClose, onSuccess }) => {
  const [pin, setPin] = useState('');
  const [isVerifying, setIsVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lockedUntilMs, setLockedUntilMs] = useState<number | null>(null);

  if (!isOpen) return null;

  const isLocked = Boolean(lockedUntilMs && lockedUntilMs > Date.now());

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pin || pin.length < 6 || isLocked) return;

    setIsVerifying(true);
    setError(null);

    try {
      if (typeof window !== 'undefined' && (window as any).bcamsDesktop?.kiosk?.exit) {
        const result = await (window as any).bcamsDesktop.kiosk.exit(pin);
        if (result && result.success) {
          setIsVerifying(false);
          setPin('');
          setLockedUntilMs(null);
          onSuccess?.();
          onClose();
          return;
        }
        if (result?.locked && typeof result?.remainingLockMs === 'number') {
          setLockedUntilMs(Date.now() + result.remainingLockMs);
        }
        throw new Error(result?.reason || 'Invalid Administrator PIN');
      }
      throw new Error('Invalid Administrator PIN');
    } catch (err) {
      setIsVerifying(false);
      const msg = err instanceof Error ? err.message : 'Invalid Administrator PIN';
      if (/locked/i.test(msg) && !lockedUntilMs) {
        setLockedUntilMs(Date.now() + 15 * 60 * 1000);
      }
      setError(msg);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-sm w-full p-6 shadow-2xl text-slate-100 relative">
        <button
          onClick={onClose}
          className="absolute top-4 right-4 text-slate-400 hover:text-slate-200 transition-colors"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex flex-col items-center text-center mb-6">
          <div className="w-12 h-12 rounded-xl bg-slate-800 border border-slate-700 flex items-center justify-center mb-3 text-slate-300">
            <Lock className="w-6 h-6 text-amber-400" />
          </div>
          <h3 className="text-lg font-bold tracking-tight">Kiosk Maintenance Exit</h3>
          <p className="text-xs text-slate-400 mt-1">
            Enter the 6–8 digit Gate Terminal Exit Code to exit fullscreen kiosk mode.
          </p>
        </div>

        {error && (
          <div className="mb-4 p-3 rounded-lg bg-rose-500/10 border border-rose-500/20 flex items-center gap-2 text-xs text-rose-300">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
              <KeyRound className="w-3.5 h-3.5 text-emerald-400" /> Gate Exit Code
            </label>
            <Input
              type="password"
              inputMode="numeric"
              maxLength={8}
              value={pin}
              onChange={(e) => {
                setError(null);
                setPin(e.target.value.replace(/[^0-9]/g, ''));
              }}
              placeholder="••••••"
              className="font-mono text-center text-xl tracking-widest bg-slate-950 border-slate-800 focus:border-amber-500 h-11"
              autoFocus
              disabled={isLocked}
              required
            />
          </div>

          <div className="flex gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={onClose}
              className="flex-1 border-slate-800 bg-slate-950/60 hover:bg-slate-800 text-slate-300"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={isVerifying || isLocked || pin.length < 6}
              className="flex-1 bg-amber-600 hover:bg-amber-500 text-white font-medium flex items-center justify-center gap-1.5"
            >
              {isVerifying ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" /> Verifying...
                </>
              ) : (
                <>
                  <LogOut className="w-4 h-4" /> Exit Kiosk
                </>
              )}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
};

