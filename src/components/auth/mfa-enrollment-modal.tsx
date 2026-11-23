/**
 * BCAMS Desktop — Three-Step MFA Enrollment Modal
 *
 * Implements the official 3-step MFA enrollment wizard:
 * - Step 1: Connect authenticator (QR code + manual secret key)
 * - Step 2: Save emergency recovery codes (Copy + Download + Mandatory Acknowledgement)
 * - Step 3: Verify authenticator (6-digit TOTP code verification)
 */

import React, { useState, useEffect } from 'react';
import QRCode from 'qrcode';
import { api } from '@/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Copy,
  Check,
  Loader2,
  ArrowRight,
  ArrowLeft,
  Download,
} from 'lucide-react';
import { copyToClipboard } from '@/lib/clipboard';

interface MfaEnrollmentModalProps {
  isOpen: boolean;
  onCompleted: () => void;
  onCancel?: () => void;
}

export function MfaEnrollmentModal({ isOpen, onCompleted, onCancel }: MfaEnrollmentModalProps) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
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
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    // CRITICAL: Preserve existing issued setup data during wizard navigation
    if (setupData) return;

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
    return () => {
      isMounted = false;
    };
  }, [isOpen, setupData]);

  if (!isOpen) return null;

  const handleCopySecret = async () => {
    if (!setupData?.secret) return;
    const ok = await copyToClipboard(setupData.secret);
    if (ok) {
      setCopiedSecret(true);
      setTimeout(() => setCopiedSecret(false), 2000);
    }
  };

  const handleCopyCodes = async () => {
    if (!setupData?.recoveryCodes) return;
    const ok = await copyToClipboard(setupData.recoveryCodes.join('\n'));
    if (ok) {
      setCopiedCodes(true);
      setTimeout(() => setCopiedCodes(false), 2000);
    }
  };

  const handleDownloadCodes = () => {
    if (!setupData?.recoveryCodes) return;
    const dateStr = new Date().toISOString();
    const content = [
      '=================================================================',
      'BCAMS — Emergency Recovery Codes',
      `Generated: ${dateStr}`,
      '=================================================================',
      '',
      'Keep these 10 recovery codes in a secure, confidential location',
      'separate from your mobile authenticator device.',
      '',
      'Each code can only be used once if you lose access to your authenticator.',
      '',
      ...setupData.recoveryCodes.map((code, idx) => `${String(idx + 1).padStart(2, '0')}. ${code}`),
      '',
      '=================================================================',
    ].join('\n');

    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `bcams-recovery-codes-${dateStr.slice(0, 10)}.txt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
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
      onCompleted();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'MFA confirmation failed');
    } finally {
      setIsSubmitting(false);
    }
  };

  const stepMeta: { n: 1 | 2 | 3; label: string }[] = [
    { n: 1, label: 'Connect' },
    { n: 2, label: 'Recovery' },
    { n: 3, label: 'Verify' },
  ];
  const canGoTo = (n: 1 | 2 | 3) => Boolean(setupData) && (n !== 3 || hasSavedCodes);
  const goTo = (n: 1 | 2 | 3) => {
    if (!canGoTo(n)) return;
    setError(null);
    setStep(n);
  };
  const stepTitles = {
    1: 'Connect your authenticator',
    2: 'Save your recovery codes',
    3: 'Confirm the 6-digit code',
  } as const;

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-card w-full max-w-2xl rounded-lg border shadow-2xl p-6 sm:p-8 space-y-6 my-8 animate-in fade-in zoom-in-95 duration-200">
        {/* Header */}
        <div className="flex items-center gap-3">
          <div>
            <h2 className="text-base font-semibold text-foreground">Multi-Factor Authentication</h2>
            <p className="text-xs text-muted-foreground">Required for administrative security</p>
          </div>
        </div>

        {/* Step indicator */}
        <ol className="flex items-center gap-3" aria-label="MFA enrollment progress">
          {stepMeta.map((s, i) => {
            const done = step > s.n;
            const current = step === s.n;
            return (
              <React.Fragment key={s.n}>
                <li>
                  <button
                    type="button"
                    onClick={() => goTo(s.n)}
                    disabled={!canGoTo(s.n)}
                    aria-current={current ? 'step' : undefined}
                    className="flex items-center gap-2 disabled:cursor-not-allowed"
                  >
                    <span
                      className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-semibold ${done || current
                        ? 'bg-primary text-primary-foreground'
                        : 'border border-input text-muted-foreground'
                        }`}
                    >
                      {done ? <Check className="w-3.5 h-3.5" /> : s.n}
                    </span>
                    <span
                      className={`text-sm ${current ? 'font-semibold text-foreground' : 'text-muted-foreground'
                        }`}
                    >
                      {s.label}
                    </span>
                  </button>
                </li>
                {i < stepMeta.length - 1 && (
                  <li aria-hidden="true" className={`flex-1 h-0.5 ${step > s.n ? 'bg-primary' : 'bg-border'}`} />
                )}
              </React.Fragment>
            );
          })}
        </ol>

        {/* Loading State */}
        {isLoading ? (
          <div className="flex flex-col items-center justify-center py-12 gap-3">
            <Loader2 className="w-8 h-8 animate-spin text-primary" />
            <p className="text-xs text-muted-foreground">Generating MFA security keys...</p>
          </div>
        ) : setupData ? (
          <div className="space-y-5">
            <div className="space-y-1">
              <span className="text-xs font-semibold tracking-wide text-primary">STEP {step} OF 3</span>
              <h3 className="text-xl font-semibold tracking-tight text-foreground">{stepTitles[step]}</h3>
            </div>

            {/* ─── STEP 1: CONNECT AUTHENTICATOR ──────────────────────────── */}
            {step === 1 && (
              <div className="space-y-5 animate-in fade-in duration-150">
                <p className="text-sm text-muted-foreground leading-relaxed">
                  Open Google Authenticator, Microsoft Authenticator, or 1Password on your phone and scan the QR code.
                </p>

                <div className="grid gap-6 sm:grid-cols-[auto_1fr] items-center rounded-md border bg-muted/30 p-5">
                  {setupData.qrCodeDataUrl ? (
                    <img
                      src={setupData.qrCodeDataUrl}
                      alt="MFA QR Code"
                      className="w-40 h-40 rounded-md bg-white p-2 border mx-auto"
                    />
                  ) : (
                    <div className="w-40 h-40 rounded-md bg-muted flex items-center justify-center text-xs text-muted-foreground mx-auto">
                      QR N/A
                    </div>
                  )}

                  <div className="space-y-2 min-w-0">
                    <p className="text-xs text-muted-foreground">Or enter this key manually in your authenticator:</p>
                    <div className="flex items-center gap-2">
                      <code className="flex-1 min-w-0 text-sm font-mono bg-background px-3 py-2.5 rounded-md border select-all break-all font-semibold text-primary">
                        {setupData.secret}
                      </code>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={handleCopySecret}
                        className="h-10 w-10 px-0 shrink-0"
                        title="Copy Secret Key"
                        aria-label="Copy secret key"
                      >
                        {copiedSecret ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
                      </Button>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-1">
                  {onCancel ? (
                    <Button type="button" variant="outline" className="h-11 px-6" onClick={onCancel}>
                      Cancel
                    </Button>
                  ) : (
                    <div />
                  )}
                  <Button type="button" className="h-11 gap-2 px-5" onClick={() => goTo(2)}>
                    <span>Continue to recovery codes</span>
                    <ArrowRight className="w-4 h-4" />
                  </Button>
                </div>
              </div>
            )}

            {/* ─── STEP 2: SAVE EMERGENCY RECOVERY CODES ──────────────────── */}
            {step === 2 && (
              <div className="space-y-5 animate-in fade-in duration-150">
                <p className="text-sm text-muted-foreground leading-relaxed">
                  Each code works <strong className="text-foreground">once</strong> if you lose or replace your phone.
                  Keep them in a password manager or encrypted file, apart from your phone.
                </p>

                <div className="space-y-3 rounded-md border bg-muted/30 p-4">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-sm font-semibold text-foreground">10 single-use codes</span>
                    <div className="flex items-center gap-2">
                      <Button type="button" variant="outline" onClick={handleCopyCodes} className="h-9 gap-1.5 text-xs">
                        {copiedCodes ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                        {copiedCodes ? 'Copied' : 'Copy codes'}
                      </Button>
                      <Button type="button" variant="outline" onClick={handleDownloadCodes} className="h-9 gap-1.5 text-xs">
                        <Download className="w-3.5 h-3.5" />
                        <span>Download</span>
                      </Button>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                    {setupData.recoveryCodes.map((code, idx) => (
                      <code
                        key={idx}
                        className="text-xs font-mono text-center bg-background py-2 rounded-md border tracking-wider font-semibold"
                      >
                        {code}
                      </code>
                    ))}
                  </div>
                </div>

                <label className="flex items-start gap-2.5 cursor-pointer text-sm text-foreground select-none">
                  <input
                    type="checkbox"
                    checked={hasSavedCodes}
                    onChange={(e) => {
                      setHasSavedCodes(e.target.checked);
                      if (error) setError(null);
                    }}
                    className="mt-0.5 rounded border-input text-primary focus:ring-ring h-4 w-4"
                  />
                  <span>I have saved these 10 recovery codes in a secure location separate from my mobile authenticator</span>
                </label>

                {error && (
                  <div className="flex items-center gap-2 text-xs text-destructive bg-destructive/10 p-2.5 rounded-md">
                    <span>{error}</span>
                  </div>
                )}

                <div className="flex items-center justify-between pt-1">
                  <Button type="button" variant="outline" className="h-11 gap-2 px-5" onClick={() => goTo(1)}>
                    <ArrowLeft className="w-4 h-4" />
                    <span>Back</span>
                  </Button>
                  <Button
                    type="button"
                    className="h-11 gap-2 px-5"
                    disabled={!hasSavedCodes}
                    onClick={() => {
                      if (!hasSavedCodes) {
                        setError('Please acknowledge that you have saved your recovery codes before proceeding.');
                        return;
                      }
                      goTo(3);
                    }}
                  >
                    <span>Continue to verification</span>
                    <ArrowRight className="w-4 h-4" />
                  </Button>
                </div>
              </div>
            )}

            {/* ─── STEP 3: VERIFY AUTHENTICATOR CODE ──────────────────────── */}
            {step === 3 && (
              <form onSubmit={handleConfirm} className="space-y-5 animate-in fade-in duration-150">
                <p className="text-sm text-muted-foreground leading-relaxed">
                  Enter the 6-digit code currently shown in your authenticator app to turn on MFA for your account.
                </p>

                <div className="space-y-2 py-2 max-w-sm mx-auto">
                  <Input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    placeholder="000000"
                    value={totpCode}
                    onChange={(e) => {
                      setTotpCode(e.target.value.replace(/\D/g, ''));
                      if (error) setError(null);
                    }}
                    disabled={isSubmitting}
                    autoFocus
                    className="h-12 tracking-[0.3em] text-center text-xl font-mono font-bold"
                  />
                  <p className="text-xs text-muted-foreground text-center">The 6-digit code refreshes every 30 seconds.</p>
                </div>

                {error && (
                  <div className="flex items-center gap-2 text-xs text-destructive bg-destructive/10 p-2.5 rounded-md">
                    <span>{error}</span>
                  </div>
                )}

                <div className="flex items-center justify-between pt-1">
                  <Button
                    type="button"
                    variant="outline"
                    className="h-11 gap-2 px-5"
                    onClick={() => goTo(2)}
                    disabled={isSubmitting}
                  >
                    <ArrowLeft className="w-4 h-4" />
                    <span>Back</span>
                  </Button>
                  <Button
                    type="submit"
                    className="h-11 gap-2 px-5"
                    disabled={isSubmitting || totpCode.length !== 6 || !hasSavedCodes}
                  >
                    {isSubmitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Verifying &amp; enabling MFA...</span>
                      </>
                    ) : (
                      <>
                        <span>Verify &amp; Enable MFA</span>
                      </>
                    )}
                  </Button>
                </div>
              </form>
            )}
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