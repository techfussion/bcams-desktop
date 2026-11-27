/**
 * BCAMS Desktop — Kiosk Exit Dialog
 *
 * Administrator PIN gate for leaving fullscreen kiosk mode.
 */
import React, { useState } from 'react';
import { LogOut, Loader2, X } from 'lucide-react';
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

  const isLocked = Boolean(lockedUntilMs && lockedUntilMs > Date.now());

  if (!isOpen) return null;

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
        if (result && (result.locked || (result.remainingLockMs && result.remainingLockMs > 0))) {
          setLockedUntilMs(Date.now() + (result.remainingLockMs || 15 * 60_000));
        }
        throw new Error(result?.reason || 'Invalid Administrator PIN');
      }
      throw new Error('Invalid Administrator PIN');
    } catch (err) {
      setIsVerifying(false);
      const msg = err instanceof Error ? err.message : 'Invalid Administrator PIN';
      if (/locked/i.test(msg)) {
        setLockedUntilMs(Date.now() + 15 * 60_000);
      }
      setError(msg);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-400/90 p-4 backdrop-blur-sm">
      <div
        role="dialog"
        aria-labelledby="kiosk-exit-title"
        className="relative w-full max-w-[400px] rounded-2xl bg-white p-7 shadow-2xl"
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="absolute right-3 top-3 flex h-11 w-11 items-center justify-center rounded-lg text-slate-600 transition-colors hover:bg-slate-100"
        >
          <X className="h-[18px] w-[18px]" />
        </button>

        <div className="mb-5 flex flex-col gap-1.5 pr-8">
          <h3 id="kiosk-exit-title" className="text-xl font-semibold tracking-tight text-slate-900">
            Exit kiosk mode
          </h3>
          <p className="text-[13px] leading-relaxed text-slate-600">
            Enter the Administrator PIN to leave the full-screen gate terminal.
          </p>
        </div>

        {error && (
          <div
            role="alert"
            className="mb-5 flex items-center gap-2.5 rounded-[10px] border border-red-200 bg-red-50 px-3 py-2.5 text-[13px] text-red-800"
          >
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-[18px]">
          <div className="space-y-1.5">
            <label htmlFor="kiosk-exit-pin" className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
              Administrator PIN
            </label>
            <Input
              id="kiosk-exit-pin"
              type="password"
              inputMode="numeric"
              maxLength={8}
              value={pin}
              onChange={(e) => {
                setError(null);
                setPin(e.target.value.replace(/[^0-9]/g, ''));
              }}
              placeholder="••••••"
              disabled={isLocked}
              className={`h-[52px] rounded-[10px] text-center font-mono text-[22px] tracking-[0.4em] ${error ? 'border-red-300' : 'border-slate-300'
                }`}
              autoFocus
              required
            />
          </div>

          <div className="flex gap-2.5">
            <Button
              type="button"
              variant="outline"
              onClick={onClose}
              className="h-11 flex-1 rounded-[10px] border-slate-300 text-[13px] font-semibold text-slate-700"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={isVerifying || isLocked || pin.length < 6}
              className="flex h-11 flex-1 items-center justify-center gap-2 rounded-[10px] bg-primary text-[13px] font-semibold text-white hover:bg-primary-600"
            >
              {isVerifying ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" /> Verifying…
                </>
              ) : (
                <>
                  <LogOut className="h-4 w-4" /> Exit kiosk
                </>
              )}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
};