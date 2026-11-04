/**
 * BCAMS Desktop — MFA Enrollment Modal (C2.4 / L8)
 *
 * Guides users through mandatory or opt-in TOTP MFA enrollment,
 * displaying secret key, QR code, and single-use emergency recovery codes.
 */

import React, { useState, useEffect } from 'react';
import QRCode from 'qrcode';
import { api } from '@/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ShieldCheck, Copy, Check, ShieldAlert, Loader2 } from 'lucide-react';

interface MfaEnrollmentModalProps {
  isOpen: boolean;
  onCompleted: () => void;
  onCancel?: () => void;
}

export function MfaEnrollmentModal({ isOpen, onCompleted, onCancel }: MfaEnrollmentModalProps) {
  const [setupData, setSetupData] = useState<{
    secret: string;
    otpauthUrl: string;
    qrCodeDataUrl: string;
    recoveryCodes: string[];
  } | null>(null);

  const [totpCode, setTotpCode] = useState('');
  const [hasSavedCodes, setHasSavedCodes] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [copiedCodes, setCopiedCodes] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    let isMounted = true;
    async function initMfa() {
      setIsLoading(true);
      setError(null);
      setHasSavedCodes(false);
      try {
        const res = await api.setupMfa();
        if (isMounted) {
          let qrCodeDataUrl = '';
          if (res.otpauthUrl) {
            try {
              qrCodeDataUrl = await QRCode.toDataURL(res.otpauthUrl, {
                width: 200,
                margin: 2,
              });
            } catch (qrErr) {
              console.error('Failed to generate QR code locally:', qrErr);
            }
          }
          setSetupData({
            secret: res.secret,
            otpauthUrl: res.otpauthUrl,
            qrCodeDataUrl,
            recoveryCodes: res.recoveryCodes || [],
          });
        }
      } catch (err) {
        if (isMounted) {
          setError(err instanceof Error ? err.message : 'Failed to initialize MFA setup');
        }
      } finally {
        if (isMounted) setIsLoading(false);
      }
    }

    initMfa();
    return () => { isMounted = false; };
  }, [isOpen]);

  if (!isOpen) return null;

  const handleCopyCodes = () => {
    if (!setupData?.recoveryCodes) return;
    navigator.clipboard.writeText(setupData.recoveryCodes.join('\n'));
    setCopiedCodes(true);
    setTimeout(() => setCopiedCodes(false), 2000);
  };

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hasSavedCodes) {
      setError('Please acknowledge that you have saved your recovery codes before proceeding.');
      return;
    }
    if (!totpCode || totpCode.length !== 6) {
      setError('Please enter a valid 6-digit authenticator code');
      return;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      await api.confirmMfa(totpCode);
      // F-056: 2xx response without success boolean is success (the backend sends a message)
      onCompleted();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'MFA confirmation failed');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-md flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-card w-full max-w-lg rounded-2xl border shadow-2xl p-6 sm:p-8 space-y-6 my-8 animate-in fade-in zoom-in-95 duration-200">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-foreground">Multi-Factor Authentication (MFA)</h2>
            <p className="text-xs text-muted-foreground">Required for administrative security</p>
          </div>
        </div>

        {isLoading ? (
          <div className="flex flex-col items-center justify-center py-12 gap-3">
            <Loader2 className="w-8 h-8 animate-spin text-primary" />
            <p className="text-xs text-muted-foreground">Generating MFA security keys...</p>
          </div>
        ) : setupData ? (
          <div className="space-y-5">
            {/* Step 1: Scan QR or manual secret */}
            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-foreground uppercase tracking-wider">
                Step 1: Scan Authenticator QR Code
              </h3>
              <p className="text-xs text-muted-foreground">
                Scan with Google Authenticator, Microsoft Authenticator, or 1Password:
              </p>
              <div className="flex flex-col sm:flex-row items-center gap-4 bg-muted/40 p-4 rounded-xl border">
                {setupData.qrCodeDataUrl ? (
                  <img
                    src={setupData.qrCodeDataUrl}
                    alt="MFA QR Code"
                    className="w-32 h-32 rounded-lg bg-white p-2 border shrink-0"
                  />
                ) : (
                  <div className="w-32 h-32 rounded-lg bg-muted flex items-center justify-center text-xs text-muted-foreground">
                    QR N/A
                  </div>
                )}
                <div className="space-y-1.5 text-center sm:text-left overflow-hidden">
                  <p className="text-[11px] text-muted-foreground">Or enter key manually:</p>
                  <code className="text-xs font-mono bg-background px-2.5 py-1.5 rounded border block select-all break-all font-semibold text-primary">
                    {setupData.secret}
                  </code>
                </div>
              </div>
            </div>

            {/* Step 2: Emergency Recovery Codes */}
            {setupData.recoveryCodes && setupData.recoveryCodes.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-foreground uppercase tracking-wider">
                    Step 2: Save Emergency Recovery Codes
                  </h3>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleCopyCodes}
                    className="h-7 text-xs gap-1.5"
                  >
                    {copiedCodes ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedCodes ? 'Copied' : 'Copy Codes'}
                  </Button>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Each code can be used once if you lose access to your authenticator app:
                </p>
                <div className="grid grid-cols-2 gap-2 bg-muted/40 p-3 rounded-xl border">
                  {setupData.recoveryCodes.map((code, idx) => (
                    <code key={idx} className="text-xs font-mono text-center bg-background py-1 rounded border">
                      {code}
                    </code>
                  ))}
                </div>
                <div className="pt-1">
                  <label className="flex items-center gap-2 cursor-pointer text-xs text-foreground select-none">
                    <input
                      type="checkbox"
                      checked={hasSavedCodes}
                      onChange={(e) => {
                        setHasSavedCodes(e.target.checked);
                        if (error) setError(null);
                      }}
                      className="rounded border-input text-primary focus:ring-ring h-4 w-4"
                    />
                    <span>I have saved these 10 recovery codes in a safe place</span>
                  </label>
                </div>
              </div>
            )}

            {/* Step 3: Verify TOTP Code */}
            <form onSubmit={handleConfirm} className="space-y-4 pt-2">
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-foreground uppercase tracking-wider">
                  Step 3: Confirm 6-Digit Code
                </label>
                <Input
                  type="text"
                  maxLength={6}
                  placeholder="000000"
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ''))}
                  disabled={isSubmitting}
                  autoFocus
                  className="h-11 tracking-widest text-center text-lg font-mono font-bold"
                />
              </div>

              {error && (
                <div className="flex items-center gap-2 text-xs text-destructive bg-destructive/10 p-2.5 rounded-lg">
                  <ShieldAlert className="w-4 h-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-3 pt-2">
                {onCancel && (
                  <Button type="button" variant="outline" onClick={onCancel} disabled={isSubmitting}>
                    Cancel
                  </Button>
                )}
                <Button type="submit" disabled={isSubmitting || totpCode.length !== 6 || !hasSavedCodes}>
                  {isSubmitting ? (
                    <>
                      <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                      Activating MFA...
                    </>
                  ) : (
                    'Verify & Enable MFA'
                  )}
                </Button>
              </div>
            </form>
          </div>
        ) : (
          <div className="text-center py-6 text-xs text-destructive">
            {error || 'Unable to load MFA setup parameters.'}
          </div>
        )}
      </div>
    </div>
  );
}

