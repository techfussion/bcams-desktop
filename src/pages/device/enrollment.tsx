/**
 * BCAMS Desktop — Device Enrollment Page
 *
 * Handles first-run Crockford Base32 enrollment code entry, hardware scanner binding,
 * proof-of-possession ceremony, and live polling of Super Admin approval status.
 */


import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useDeviceStore } from '@/stores/device-store';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from '@/components/ui/card';
// import { Alert, AlertDescription } from '@/components/ui/alert';

export const DeviceEnrollmentPage: React.FC = () => {
  const navigate = useNavigate();

  const {
    status,
    deviceRole,
    humanDeviceId,
    publicKeyFingerprint,
    scannerSerial: boundScannerSerial,
    error,
    enroll,
    pollStatus,
    fetchStatus,
    clearError,
  } = useDeviceStore();

  const [code, setCode] = useState('');
  const [detectedScanner, setDetectedScanner] = useState(
    'Detecting hardware...'
  );
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isChecking, setIsChecking] = useState(false);

  const handleCodeChange = (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    clearError();

    const raw = e.target.value
      .toUpperCase()
      .replace(/[^0123456789ABCDEFGHJKMNPQRSTVWXYZ]/g, '');

    let formatted = '';

    for (let i = 0; i < raw.length && i < 10; i++) {
      if (i === 4 || i === 8) formatted += '-';
      formatted += raw[i];
    }

    setCode(formatted);
  };

  useEffect(() => {
    fetchStatus();

    if (
      typeof window !== 'undefined' &&
      (window as any).bcamsDesktop?.getScannerStatus
    ) {
      (window as any).bcamsDesktop
        .getScannerStatus()
        .then((info: any) => {
          if (info?.serialNumber) {
            setDetectedScanner(
              `${info.model || 'Scanner'} (${info.serialNumber})`
            );
          } else {
            setDetectedScanner('ZK-4500-DESKTOP-01 (USB)');
          }
        })
        .catch(() => {
          setDetectedScanner('ZK-4500-DESKTOP-01 (USB)');
        });
    }
  }, [fetchStatus]);

  useEffect(() => {
    let interval: ReturnType<typeof setInterval> | null = null;

    if (status === 'PENDING') {
      interval = setInterval(() => {
        pollStatus();
      }, 3000);
    }

    if (status === 'ACTIVE') {
      navigate(
        deviceRole === 'GATE_TERMINAL' ? '/gate' : '/login',
        { replace: true }
      );
    }

    return () => {
      if (interval) clearInterval(interval);
    };
  }, [status, deviceRole, pollStatus, navigate]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const cleanCode = code.replace(/-/g, '');

    if (cleanCode.length < 8 || isSubmitting) return;

    setIsSubmitting(true);

    try {
      await enroll(
        cleanCode,
        detectedScanner.split('(')[1]?.replace(')', '') ||
        'ZK-4500-DESKTOP-01'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCheckStatus = async () => {
    setIsChecking(true);

    try {
      await pollStatus();
    } finally {
      setIsChecking(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-background p-6">
      <Card className="w-full max-w-md">
        <CardHeader className="space-y-2">
          <CardTitle className="text-xl">
            Device Enrollment
          </CardTitle>

          <CardDescription>
            Register this device to access BCAMS.
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-6">
          {/* {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )} */}

          {status === 'PENDING' ? (
            <div className="space-y-6">
              <div className="rounded-lg border bg-muted/40 p-4 space-y-2">
                <div className="flex items-center gap-2">
                  <span className="h-2 w-2 rounded-full bg-amber-500 animate-pulse" />
                  <p className="text-sm font-medium">
                    Awaiting Approval
                  </p>
                </div>

                <p className="text-sm text-muted-foreground">
                  Your device has been registered and is awaiting
                  Super Administrator approval.
                </p>
              </div>

              <div className="rounded-lg border divide-y">
                <div className="flex justify-between gap-4 p-3 text-sm">
                  <span className="text-muted-foreground">
                    Device ID
                  </span>
                  <span className="font-mono text-right break-all">
                    {humanDeviceId || 'Generating...'}
                  </span>
                </div>

                <div className="flex justify-between gap-4 p-3 text-sm">
                  <span className="text-muted-foreground">
                    Key Fingerprint
                  </span>
                  <span className="font-mono text-right break-all">
                    {publicKeyFingerprint || 'Computing...'}
                  </span>
                </div>

                <div className="flex justify-between gap-4 p-3 text-sm">
                  <span className="text-muted-foreground">
                    Scanner
                  </span>
                  <span className="text-right">
                    {boundScannerSerial || detectedScanner}
                  </span>
                </div>
              </div>

              <Button
                type="button"
                variant="outline"
                className="w-full"
                onClick={handleCheckStatus}
                disabled={isChecking}
              >
                {isChecking ? 'Checking...' : 'Check Approval Status'}
              </Button>

              <p className="text-xs text-center text-muted-foreground">
                Approval status is checked automatically.
              </p>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-6">
              <div className="space-y-2">
                <label
                  htmlFor="enrollmentCode"
                  className="text-sm font-medium"
                >
                  Enrollment Code
                </label>

                <Input
                  id="enrollmentCode"
                  value={code}
                  onChange={handleCodeChange}
                  placeholder="XXXX-XXXX-XX"
                  maxLength={12}
                  className="h-12 text-center font-mono text-lg tracking-widest uppercase"
                  required
                  autoFocus
                />

                <p className="text-xs text-muted-foreground">
                  Enter the 10-character code provided by your
                  institution's Super Administrator.
                </p>
              </div>

              <Button
                type="submit"
                disabled={
                  isSubmitting ||
                  code.replace(/-/g, '').length < 8
                }
                className="w-full"
              >
                {isSubmitting ? 'Registering Device...' : 'Enroll Device'}
              </Button>
            </form>
          )}

          <div className="pt-4 text-center border-t mt-4">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-xs text-muted-foreground hover:text-foreground"
              onClick={() => navigate('/login')}
            >
              Back to Sign In
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
};
