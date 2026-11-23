/**
 * BCAMS Desktop — Step-Up Authentication Modal
 *
 * Re-authenticates the current user before performing critical actions
 * requiring step-up verification (@RequireStepUp on backend).
 */

import React, { useState, useEffect } from 'react';
import { api } from '@/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Loader2 } from 'lucide-react';
import { useAuthStore } from '@/stores/auth-store';

interface StepUpModalProps {
  isOpen: boolean;
  actionTitle: string;
  onSuccess: (stepUpToken?: string) => void;
  onCancel: () => void;
}

export function StepUpModal({ isOpen, actionTitle, onSuccess, onCancel }: StepUpModalProps) {
  const [password, setPassword] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setPassword('');
      setError(null);
      setIsSubmitting(false);
    }
  }, [isOpen]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password) {
      setError('Password is required for verification');
      return;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      // Step-up authentication requires password verification only (per approved decision)
      const res = await api.stepUp(password, undefined);
      if (res?.stepUpToken) {
        if (res.expiresAt) {
          useAuthStore.getState().setStepUpWindow(res.expiresAt);
        }
        if (typeof window !== 'undefined' && (window as any).bcamsDesktop?.auth?.setAccessToken) {
          try {
            await (window as any).bcamsDesktop.auth.setAccessToken(res.stepUpToken);
          } catch {
            // ignore
          }
        }
        onSuccess(res.stepUpToken);
      } else {
        setError('Verification failed. Check your password.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Step-up verification failed');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => { if (!open) onCancel(); }}>
      <DialogContent
        className="sm:max-w-md z-[110]"
        onPointerDownOutside={(e) => e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle className="text-base font-semibold text-foreground">
            Step-Up Re-Authentication
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            Verify to continue
          </DialogDescription>
          <div className="text-xs text-muted-foreground font-medium">
            {actionTitle}
          </div>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4 pt-2">
          <p className="text-xs text-muted-foreground leading-relaxed">
            This is a sensitive administrative action. Re-enter your account password to verify your authorization before continuing.
          </p>

          <div className="space-y-1.5">
            <label htmlFor="step-up-password" className="text-xs font-medium text-foreground">
              Current Password
            </label>
            <Input
              id="step-up-password"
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
            <div className="flex items-center gap-2 text-xs text-destructive bg-destructive/10 p-2.5 rounded-md">
              <span>{error}</span>
            </div>
          )}

          <DialogFooter className="pt-2">
            <Button type="button" variant="outline" className="h-10 px-5" onClick={onCancel} disabled={isSubmitting}>
              Cancel
            </Button>
            <Button type="submit" className="h-10 px-5" disabled={isSubmitting}>
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  Verifying...
                </>
              ) : (
                'Confirm & Proceed'
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Centralized global StepUpModal connected to useAuthStore.
 * Mounts in App.tsx to automatically handle any backend 403 STEP_UP_REQUIRED responses.
 */
export function CentralizedStepUpModal() {
  const challenge = useAuthStore((s) => s.stepUpChallenge);
  const resolveStepUp = useAuthStore((s) => s.resolveStepUp);
  const cancelStepUp = useAuthStore((s) => s.cancelStepUp);

  if (!challenge) return null;

  return (
    <StepUpModal
      isOpen={true}
      actionTitle={challenge.actionTitle}
      onSuccess={(token) => resolveStepUp(token || '')}
      onCancel={cancelStepUp}
    />
  );
}