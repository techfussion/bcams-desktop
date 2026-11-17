/**
 * BCAMS Desktop — Step-Up Authentication Modal
 *
 * Re-authenticates the current user before performing critical actions
 * requiring step-up verification (@RequireStepUp on backend).
 */

import React, { useState } from 'react';
import { api } from '@/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Loader2, KeyRound } from 'lucide-react';

interface StepUpModalProps {
  isOpen: boolean;
  actionTitle: string;
  onSuccess: (stepUpToken?: string) => void;
  onCancel: () => void;
}

export function StepUpModal({ isOpen, actionTitle, onSuccess, onCancel }: StepUpModalProps) {
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password) {
      setError('Password is required for verification');
      return;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      const res = await api.stepUp(password, totpCode || undefined);
      if (res?.stepUpToken) {
        if (typeof window !== 'undefined' && (window as any).bcamsDesktop?.auth?.setAccessToken) {
          try {
            await (window as any).bcamsDesktop.auth.setAccessToken(res.stepUpToken);
          } catch {
            // ignore
          }
        }
        onSuccess(res.stepUpToken);
      } else {
        setError('Verification failed. Check your password or authenticator code.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Step-up verification failed');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-card w-full max-w-md rounded-lg border shadow-2xl animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="flex items-center gap-3 px-6 pt-6 pb-4 border-b">
          <div className="w-10 h-10 rounded-md bg-primary/10 text-primary flex items-center justify-center shrink-0">
            <KeyRound className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-base font-semibold text-foreground">Verify to continue</h3>
            <p className="text-xs text-muted-foreground">{actionTitle}</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <p className="text-xs text-muted-foreground leading-relaxed">
            This is a sensitive administrative action. Re-enter your credentials to verify your authorization before continuing.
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

          <div className="space-y-1.5">
            <label
              htmlFor="step-up-totp"
              className="text-xs font-medium text-foreground flex items-center justify-between"
            >
              <span>MFA Authenticator Code</span>
              <span className="text-[10px] text-muted-foreground font-normal">If MFA is enabled</span>
            </label>
            <Input
              id="step-up-totp"
              type="text"
              placeholder="123456"
              maxLength={6}
              value={totpCode}
              onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ''))}
              disabled={isSubmitting}
              className="h-10 tracking-widest text-center font-mono"
            />
          </div>

          {error && (
            <div className="flex items-center gap-2 text-xs text-destructive bg-destructive/10 p-2.5 rounded-md">
              <span>{error}</span>
            </div>
          )}

          <div className="pt-2 flex items-center justify-end gap-3">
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
          </div>
        </form>
      </div>
    </div>
  );
}