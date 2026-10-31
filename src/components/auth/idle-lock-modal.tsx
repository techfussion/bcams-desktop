/**
 * BCAMS Desktop — Idle Lock Modal (C2.4 / L8)
 *
 * Enforces an idle session lock after 15 minutes of user inactivity.
 * Preserves the active screen underneath while requiring password re-entry
 * to unlock or allowing the user to sign out.
 */

import React, { useState, useEffect } from 'react';
import { useAuthStore } from '@/stores/auth-store';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Lock, LogOut, ShieldAlert, Loader2 } from 'lucide-react';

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
    <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-4">
      <div className="bg-card w-full max-w-md rounded-2xl border shadow-2xl p-6 sm:p-8 space-y-6 animate-in fade-in zoom-in-95 duration-200">
        <div className="flex flex-col items-center text-center space-y-2">
          <div className="w-14 h-14 rounded-2xl bg-amber-500/10 text-amber-600 flex items-center justify-center shadow-inner">
            <Lock className="w-7 h-7" />
          </div>
          <h2 className="text-xl font-bold tracking-tight text-foreground">Session Locked</h2>
          <p className="text-xs text-muted-foreground">
            Locked due to inactivity. Re-authenticate as{' '}
            <span className="font-semibold text-foreground">{user.username || user.email}</span>
          </p>
        </div>

        <form onSubmit={handleUnlock} className="space-y-4">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-foreground">Account Password</label>
            <Input
              type="password"
              placeholder="••••••••••••"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={isSubmitting}
              autoFocus
              className="h-10"
            />
          </div>

          {error && (
            <div className="flex items-center gap-2 text-xs text-destructive bg-destructive/10 p-2.5 rounded-lg">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="pt-2 flex flex-col gap-2">
            <Button type="submit" disabled={isSubmitting} className="w-full h-10">
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  Unlocking...
                </>
              ) : (
                'Unlock Session'
              )}
            </Button>

            <Button
              type="button"
              variant="ghost"
              onClick={() => logout()}
              disabled={isSubmitting}
              className="w-full text-xs text-muted-foreground hover:text-foreground"
            >
              <LogOut className="w-3.5 h-3.5 mr-1.5" />
              Switch Account or Sign Out
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

