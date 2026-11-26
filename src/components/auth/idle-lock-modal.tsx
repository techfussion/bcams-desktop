/**
 * BCAMS Desktop — Idle Lock Modal
 *
 * Enforces an idle session lock after 15 minutes of user inactivity.
 * The active screen stays mounted underneath (state is preserved) while a
 * full-screen lock requires password re-entry or lets the user sign out.
 */

import React, { useState, useEffect } from 'react';
import { useAuthStore } from '@/stores/auth-store';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { LogOut, Loader2 } from 'lucide-react';
import famsasLogoWhite from '@/assets/brand/famsas-logo-white.png';
import { formatDisplayUsername } from '@/lib/username';

const IDLE_TIMEOUT_MS = 15 * 60 * 1000; // 15 minutes

export function IdleLockModal() {
  const { user, isLocked, unlock, logout, setIdleLocked } = useAuthStore();
  const [password, setPassword] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Inactivity tracking
  useEffect(() => {
    let timeoutId: NodeJS.Timeout;

    const resetTimer = () => {
      clearTimeout(timeoutId);
      timeoutId = setTimeout(() => {
        if (useAuthStore.getState().isAuthenticated) {
          setIdleLocked(true);
        }
      }, IDLE_TIMEOUT_MS);
    };

    const events = ['mousedown', 'mousemove', 'keydown', 'scroll', 'touchstart'];
    events.forEach((ev) => window.addEventListener(ev, resetTimer, { passive: true }));
    resetTimer();

    return () => {
      clearTimeout(timeoutId);
      events.forEach((ev) => window.removeEventListener(ev, resetTimer));
    };
  }, [setIdleLocked]);

  if (!isLocked || !user) {
    return null;
  }

  const displayName =
    formatDisplayUsername(user.username, (user as any).matricNumber || (user as any).staffId, user.role) ||
    user.email ||
    '';
  const initials = displayName.slice(0, 2).toUpperCase();

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password) {
      setError('Please enter your password to unlock');
      return;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      const success = await unlock(password);
      if (success) {
        setPassword('');
        setError(null);
      } else {
        setError('Incorrect password. Please try again.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unlock failed');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex bg-[#FAFBFC] animate-in fade-in duration-200">
      {/* Brand panel */}
      <div className="hidden md:flex w-[42%] max-w-xl relative overflow-hidden bg-slate-700 text-white p-14 flex-col justify-between">
        <img
          src={famsasLogoWhite}
          alt=""
          aria-hidden="true"
          className="absolute -bottom-24 -right-24 w-[640px] max-w-none opacity-[0.09] pointer-events-none select-none z-0 object-contain aspect-auto"
        />
        <span className="relative text-lg font-semibold tracking-[0.08em]">BCAMS</span>
        <div className="relative space-y-4">
          <h2 className="text-[44px] leading-[1.05] font-semibold tracking-tight">
            Session
            <br />
            locked.
          </h2>
          <p className="text-[15px] leading-relaxed text-slate-300 max-w-xs">
            Your work is still open behind this screen. It locks after 15 minutes of inactivity.
          </p>
        </div>
        <span className="relative text-xs text-slate-300">Powered by <span className='text-primary-400'>OAKMONT SOLUTIONS</span></span>
      </div>

      {/* Unlock form */}
      <div className="flex-1 flex items-center justify-center p-6">
        <div className="w-full max-w-sm space-y-6">
          <div className="flex items-center gap-3 rounded-md border bg-card px-3.5 py-3">
            <div className="w-10 h-10 rounded-full bg-primary/10 text-primary text-sm font-semibold flex items-center justify-center shrink-0">
              {initials}
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-foreground truncate">{displayName}</p>
              <p className="text-xs text-muted-foreground">Signed in, locked for inactivity</p>
            </div>
          </div>

          <form onSubmit={handleUnlock} className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="idle-unlock-password" className="text-sm font-medium text-foreground">
                Account Password
              </label>
              <Input
                id="idle-unlock-password"
                type="password"
                placeholder="••••••••••••"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (error) setError(null);
                }}
                disabled={isSubmitting}
                autoFocus
                className="h-12 text-base"
              />
            </div>

            {error && (
              <div className="flex items-center gap-2 text-xs text-destructive bg-destructive/10 p-2.5 rounded-md">
                <span>{error}</span>
              </div>
            )}

            <Button type="submit" disabled={isSubmitting} className="w-full h-12 text-base font-semibold">
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  Unlocking...
                </>
              ) : (
                'Unlock Session'
              )}
            </Button>
          </form>

          <Button
            type="button"
            variant="ghost"
            onClick={() => logout()}
            disabled={isSubmitting}
            className="w-full h-11 text-sm text-muted-foreground hover:text-foreground"
          >
            <LogOut className="w-4 h-4 mr-1.5" />
            Switch Account or Sign Out
          </Button>
        </div>
      </div>
    </div>
  );
}