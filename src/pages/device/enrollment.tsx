/**
 * BCAMS Desktop — Device Enrollment Page
 *
 * Handles first-run Crockford Base32 enrollment code entry, hardware scanner binding,
 * proof-of-possession ceremony, live polling of Super Admin approval status, and
 * clean cancellation/restart when a pending registration is invalid, expired, or removed.
 */

import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useDeviceStore } from '@/stores/device-store';
import { useAuthStore } from '@/stores/auth-store';
import { isSessionCapturer } from '@/lib/permissions';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from '@/components/ui/card';

export const NO_SCANNER_SENTINEL = 'NO_SCANNER';

export const DeviceEnrollmentPage: React.FC = () => {
  const navigate = useNavigate();

  const {
    status,
    deviceRole,
    humanDeviceId,
    deviceName,
    publicKeyFingerprint,
    scannerSerial: boundScannerSerial,
    registrationIssue,
    unsyncedEventsCount = 0,
    error,
    enroll,
    pollStatus,
    resetRegistration,
    fetchStatus,
    clearError,
  } = useDeviceStore();

  const { isAuthenticated, user, logout } = useAuthStore();

  const [code, setCode] = useState('');
  const [detectedScanner, setDetectedScanner] = useState(
    'Detecting hardware...'
  );
  const [detectedScannerSerial, setDetectedScannerSerial] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isChecking, setIsChecking] = useState(false);
  const [isResetting, setIsResetting] = useState(false);
  const [confirmingUnsyncedReset, setConfirmingUnsyncedReset] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);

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

    const checkScanner = async () => {
      if (
        typeof window !== 'undefined' &&
        (window as any).bcamsDesktop?.scanner?.getStatus
      ) {
        try {
          const scanStatus =
            await (window as any).bcamsDesktop.scanner.getStatus();

          const liveSerial =
            scanStatus?.connected &&
            typeof scanStatus?.serialNumber === 'string' &&
            scanStatus.serialNumber.trim() &&
            scanStatus.serialNumber.trim() !== 'ZK-UNKNOWN' &&
            scanStatus.serialNumber.trim() !== NO_SCANNER_SENTINEL
              ? scanStatus.serialNumber.trim()
              : null;

          if (liveSerial) {
            setDetectedScannerSerial(liveSerial);
            setDetectedScanner(
              `${scanStatus.model || 'Biometric Scanner'} (${liveSerial})`
            );
          } else {
            setDetectedScannerSerial(null);
            setDetectedScanner(
              'No biometric scanner detected (NO_SCANNER)'
            );
          }
        } catch {
          setDetectedScannerSerial(null);
          setDetectedScanner('Scanner status unavailable');
        }
      } else {
        setDetectedScannerSerial(null);
        setDetectedScanner('Desktop hardware bridge unavailable');
      }
    };

    checkScanner();
  }, [fetchStatus]);

  useEffect(() => {
    if (status === 'ACTIVE' && deviceRole) {
      if (deviceRole === 'GATE_TERMINAL') {
        navigate('/gate', { replace: true });
      } else if (isAuthenticated && isSessionCapturer(user)) {
        navigate('/attendance/capture', { replace: true });
      } else {
        navigate('/login', { replace: true });
      }
      return;
    }

    if (status !== 'PENDING') return;

    const interval = setInterval(() => {
      pollStatus();
    }, 5000);

    return () => {
      clearInterval(interval);
    };
  }, [status, deviceRole, isAuthenticated, user, pollStatus, navigate]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const cleanCode = code.replace(/-/g, '');
    if (cleanCode.length < 8 || isSubmitting) return;

    setIsSubmitting(true);
    try {
      await enroll(
        code.trim(),
        detectedScannerSerial || NO_SCANNER_SENTINEL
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

  const handleResetRegistration = async () => {
    setIsResetting(true);
    try {
      await resetRegistration();
      setCode('');
    } finally {
      setIsResetting(false);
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
            Register this workstation to authorize biometric capture operations.
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-6">
          {error && (
            <div
              role="alert"
              className="rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive"
            >
              {error}
            </div>
          )}

          {status === 'PENDING' || status === 'DEVICE_UNKNOWN' ? (
            <div className="space-y-6">
              {registrationIssue || status === 'DEVICE_UNKNOWN' ? (
                <div
                  role="alert"
                  className="rounded-lg border border-destructive/40 bg-destructive/10 p-4 space-y-1.5 text-sm text-destructive"
                >
                  <p className="font-semibold">
                    {status === 'DEVICE_UNKNOWN'
                      ? 'Device Not Recognised on Server'
                      : registrationIssue?.code === 'DEVICE_NOT_FOUND'
                        ? 'Pending Registration Not Found on Server'
                        : registrationIssue?.code === 'PENDING_EXPIRED'
                          ? 'Pending Registration Expired'
                          : 'Unable to Confirm Approval Status'}
                  </p>
                  <p className="text-xs leading-relaxed">
                    {(status === 'DEVICE_UNKNOWN' || registrationIssue?.code === 'DEVICE_NOT_FOUND') && deviceName
                      ? `Device ${deviceName} not found`
                      : registrationIssue?.message || 'This device is not recognised on the server.'}
                  </p>
                  {unsyncedEventsCount > 0 && (
                    <p className="text-xs font-medium leading-relaxed">
                      Warning: {unsyncedEventsCount} unsynced local event{unsyncedEventsCount === 1 ? '' : 's'} exist on this device. Resetting registration preserves them locally and will not resubmit them under the new device identity.
                    </p>
                  )}
                </div>
              ) : (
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
              )}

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

              <div className="space-y-2.5">
                {status !== 'DEVICE_UNKNOWN' && (
                  <Button
                    type="button"
                    variant="outline"
                    className="w-full"
                    onClick={handleCheckStatus}
                    disabled={isChecking || isResetting}
                  >
                    {isChecking ? 'Checking...' : 'Check Approval Status'}
                  </Button>
                )}

                {unsyncedEventsCount > 0 && !confirmingUnsyncedReset ? (
                  <Button
                    type="button"
                    variant="destructive"
                    className="w-full"
                    onClick={() => setConfirmingUnsyncedReset(true)}
                    disabled={isResetting || isChecking}
                  >
                    Reset Device Registration
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="destructive"
                    className="w-full"
                    onClick={async () => {
                      setConfirmingUnsyncedReset(false);
                      await handleResetRegistration();
                    }}
                    disabled={isResetting || isChecking}
                  >
                    {isResetting
                      ? 'Resetting Registration...'
                      : confirmingUnsyncedReset
                        ? `Confirm Reset (${unsyncedEventsCount} Unsynced Kept Locally)`
                        : status === 'DEVICE_UNKNOWN'
                          ? 'Reset Device Registration'
                          : 'Cancel & Restart Registration'}
                  </Button>
                )}
              </div>

              <p className="text-xs text-center text-muted-foreground">
                If your enrollment code expired or the pending record was removed, cancel above and enroll with a new code.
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

          <div className="pt-4 text-center border-t mt-4 flex items-center justify-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-xs text-muted-foreground hover:text-foreground"
              disabled={isSigningOut}
              onClick={async () => {
                if (isSigningOut) return;
                if (isAuthenticated) {
                  setIsSigningOut(true);
                  try {
                    await logout();
                  } finally {
                    setIsSigningOut(false);
                  }
                }
                navigate('/login', { replace: true });
              }}
            >
              Back to Sign In
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
};
