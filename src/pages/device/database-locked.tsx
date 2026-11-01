
import React, { useState } from 'react';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from '@/components/ui/card';
import { Button } from '@/components/ui/button';
// import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { useDeviceStore } from '@/stores/device-store';

export function DatabaseLockedPage() {
  const { fetchStatus, error } = useDeviceStore();
  const [isRetrying, setIsRetrying] = useState(false);

  const handleRetry = async () => {
    setIsRetrying(true);
    try {
      await fetchStatus();
    } finally {
      setIsRetrying(false);
    }
  };

  return (
    <div className="min-h-screen w-full flex items-center justify-center bg-background p-6">
      <Card className="w-full max-w-xl">
        <CardHeader className="space-y-2">
          <CardTitle className="text-xl">
            Database Locked
          </CardTitle>
          <CardDescription>
            The encrypted local database could not be unlocked.
            Access is temporarily restricted to protect your data.
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-6">
          {/* <Alert variant="destructive">
            <AlertTitle>Unable to unlock database</AlertTitle>
            <AlertDescription>
              {error ||
                'The operating system could not retrieve the database encryption key.'}
            </AlertDescription>
          </Alert> */}

          <section className="space-y-3">
            <h3 className="text-sm font-semibold">
              Documented Recovery Instructions
            </h3>

            <ol className="list-decimal space-y-3 pl-5 text-sm text-muted-foreground">
              <li>
                <span className="font-medium text-foreground">
                  Verify OS User Account:
                </span>{' '}
                Sign in with the same Windows or macOS account used
                during device enrollment.
              </li>

              <li>
                <span className="font-medium text-foreground">
                  Check system credentials:
                </span>{' '}
                Ensure Credential Manager or macOS Keychain is
                available and functioning.
              </li>

              <li>
                <span className="font-medium text-foreground">
                  Re-authenticate if required:
                </span>{' '}
                Connect to the campus network and refresh your
                administrative credentials where applicable.
              </li>

              <li>
                <span className="font-medium text-foreground">
                  Contact the Super Administrator:
                </span>{' '}
                If your original OS profile is unavailable,
                request assistance with device re-enrollment.
              </li>
            </ol>
          </section>

          <div className="border-t pt-4 space-y-4">
            <p className="text-xs text-muted-foreground">
              Zero data deleted or quarantined.
            </p>

            <div className="flex justify-end">
              <Button
                onClick={handleRetry}
                disabled={isRetrying}
              >
                {isRetrying ? 'Retrying...' : 'Retry'}
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
