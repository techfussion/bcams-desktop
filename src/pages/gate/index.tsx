/**
 * BCAMS Desktop — Self-Service Staff Gate Attendance Terminal
 */

import React, { useEffect, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { scannerService } from '@/services/scanner-service';
import { formatTime } from '@/lib/utils';
import type { ScannerState, ClockEvent } from '@/types';
import { useDeviceStore } from '@/stores/device-store';
import { useAuthStore } from '@/stores/auth-store';
import { KioskExitDialog } from '@/components/device/kiosk-exit-dialog';
import {
  LogIn, LogOut, Clock, Fingerprint, Lock, AlertTriangle, ArrowLeft,
} from 'lucide-react';

interface ScanFeedback {
  success: boolean;
  staffName: string;
  staffId: string;
  department: string;
  type: 'clock_in' | 'clock_out';
  punctuality?: 'on-time' | 'late' | 'late-arrival' | 'late-leave';
  timestamp: string;
  message: string;
  ignored?: boolean;
}

/** Faint concentric rings, top right (brand motif). */
function Rings() {
  return (
    <svg
      width="640"
      height="400"
      viewBox="0 0 640 400"
      fill="none"
      stroke="#334155"
      strokeOpacity="0.06"
      strokeWidth="1.5"
      className="pointer-events-none absolute right-0 top-0"
      aria-hidden="true"
    >
      <circle cx="640" cy="0" r="130" />
      <circle cx="640" cy="0" r="230" />
      <circle cx="640" cy="0" r="330" />
      <circle cx="640" cy="0" r="430" />
    </svg>
  );
}

function StatusChip({ ok = true, children }: { ok?: boolean; children: React.ReactNode }) {
  return (
    <span className="flex h-8 items-center gap-2 rounded-full border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700">
      <span className={`h-2 w-2 rounded-full ${ok ? 'bg-primary' : 'bg-amber-500'}`} />
      {children}
    </span>
  );
}

export function GateAttendancePage() {
  const navigate = useNavigate();
  const deviceStatus = useDeviceStore((s) => s.status);
  const kioskActive = useDeviceStore((s) => s.kioskActive);

  const [scannerState, setScannerState] = useState<ScannerState>('disconnected');
  const [scannerStatusMessage, setScannerStatusMessage] = useState<string | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const [lastScanResult, setLastScanResult] = useState<ScanFeedback | null>(null);
  const [isKioskExitOpen, setIsKioskExitOpen] = useState(false);
  const [terminalStatus, setTerminalStatus] = useState<'ACTIVE' | 'SUSPENDED' | 'REVOKED' | 'DEVICE_UNKNOWN' | 'DATABASE_LOCKED'>(
    deviceStatus === 'REVOKED' || deviceStatus === 'SUSPENDED' || deviceStatus === 'DEVICE_UNKNOWN' || deviceStatus === 'DATABASE_LOCKED'
      ? deviceStatus
      : 'ACTIVE'
  );
  const [terminalError, setTerminalError] = useState<string | null>(null);

  // Status Surfaces (Requirement 3)
  const [connectionStatus, setConnectionStatus] = useState<'online' | 'offline'>('offline');
  const [pendingQueueCount, setPendingQueueCount] = useState<number>(0);
  const [leaseExpired, setLeaseExpired] = useState<boolean>(false);
  const [leaseRemainingMs, setLeaseRemainingMs] = useState<number>(7 * 24 * 3600 * 1000);
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);
  const [hasExitCode, setHasExitCode] = useState<boolean>(true);
  const [gatePolicy, setGatePolicy] = useState<{
    hours?: { start?: string; end?: string };
    clockInGraceMinutes?: number;
    clockOutGraceMinutes?: number;
  } | null>(null);

  // Local turnstile activity feed (today's valid scans processed at this terminal)
  const [recentTerminalScans, setRecentTerminalScans] = useState<ClockEvent[]>([]);

  // Display-only clock for the kiosk screen
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  // Refresh local status surfaces from main process (online requires real backend reachability)
  const refreshTerminalState = useCallback(async () => {
    try {
      const desktop = (window as any).bcamsDesktop;
      const networkInterfaceUp = typeof navigator === 'undefined' ? true : navigator.onLine !== false;
      let resolvedOnline: boolean | null = null;
      setTerminalError(null);

      if (desktop?.gate?.getTerminalState) {
        const state = await desktop.gate.getTerminalState();
        if (state) {
          if (state.leaseExpired !== undefined) setLeaseExpired(state.leaseExpired);
          if (state.leaseRemainingMs !== undefined) setLeaseRemainingMs(state.leaseRemainingMs);
          if (state.pendingEventsCount !== undefined) setPendingQueueCount(state.pendingEventsCount);
          if (state.hasExitCode !== undefined) setHasExitCode(Boolean(state.hasExitCode));
          if (state.gatePolicy !== undefined) setGatePolicy(state.gatePolicy || null);
          if (typeof state.isOnline === 'boolean') resolvedOnline = state.isOnline;
          if (state.status) {
            setTerminalStatus(state.status);
          }
        }
      } else {
        const storeStatus = useDeviceStore.getState().status;
        if (
          storeStatus === 'ACTIVE' ||
          storeStatus === 'SUSPENDED' ||
          storeStatus === 'REVOKED' ||
          storeStatus === 'DEVICE_UNKNOWN' ||
          storeStatus === 'DATABASE_LOCKED'
        ) {
          setTerminalStatus(storeStatus);
        }
      }

      if (desktop?.db?.getOutboxStatus) {
        const outbox = await desktop.db.getOutboxStatus();
        if (outbox) {
          setPendingQueueCount(outbox.queueSize !== undefined ? outbox.queueSize : outbox.pending || 0);
          if (typeof outbox.isOnline === 'boolean') resolvedOnline = outbox.isOnline;
          if (outbox.lastSyncAt !== undefined) setLastSyncAt(outbox.lastSyncAt);
        }
      }

      setConnectionStatus(networkInterfaceUp && resolvedOnline === true ? 'online' : 'offline');
    } catch (err: any) {
      // Offline or main process failure
      setConnectionStatus('offline');
      setTerminalError(err?.message || 'Unable to read gate terminal status.');
    }
  }, []);

  const isTerminalRevoked = terminalStatus === 'REVOKED' || deviceStatus === 'REVOKED';
  const isTerminalSuspended = terminalStatus === 'SUSPENDED' || deviceStatus === 'SUSPENDED';
  const isTerminalUnknown = terminalStatus === 'DEVICE_UNKNOWN' || deviceStatus === 'DEVICE_UNKNOWN';
  const isKioskOperational = hasExitCode && !isTerminalRevoked && !isTerminalSuspended && !isTerminalUnknown && !terminalError;
  const isKioskActiveOnScreen = kioskActive !== false && (isKioskOperational || isTerminalUnknown);

  const handleReturnToSignIn = useCallback(async () => {
    try {
      await scannerService.disconnect();
    } catch {
      // Ignore scanner disconnect error when returning to Sign In
    }
    useDeviceStore.setState({ kioskActive: false });
    try {
      await useAuthStore.getState().logout();
    } catch {
      try {
        await (window as any)?.bcamsDesktop?.auth?.clearTokens?.();
      } catch {
        // Ignore cleanup fallback failure
      }
    }
    navigate('/login', { replace: true });
  }, [navigate]);

  useEffect(() => {
    const unsub = scannerService.onStateChange(setScannerState);
    scannerService.connect().then(async (connected) => {
      if (!connected) {
        const desktop = typeof window !== 'undefined' ? (window as any).bcamsDesktop : null;
        const hwStatus = await desktop?.scanner?.getStatus?.().catch(() => null);
        setScannerStatusMessage(
          hwStatus?.blockedReason ||
          'Fingerprint scanner hardware is disconnected or unavailable (unverified until ZKTeco hardware & SDK are installed).'
        );
      } else {
        setScannerStatusMessage(null);
      }
    });
    refreshTerminalState();

    const handleOffline = () => setConnectionStatus('offline');
    const handleOnline = () => {
      void refreshTerminalState();
    };
    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);

    const interval = setInterval(refreshTerminalState, 3000);
    return () => {
      unsub();
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
      clearInterval(interval);
    };
  }, [refreshTerminalState]);

  const handleCaptureGateScan = useCallback(async () => {
    if (isScanning || !isKioskOperational) return;
    setIsScanning(true);

    try {
      // 1. Capture biometric presentation via hardware or explicit dev simulator
      const scan: any = await scannerService.simulateScan();

      if (!scan || scan.type !== 'success' || scan.success === false) {
        const outcome = scan?.outcome;
        const heading =
          outcome === 'SCANNER_UNAVAILABLE'
            ? 'Scanner Unavailable'
            : outcome === 'SCANNER_DISCONNECTED'
              ? 'No Scanner Connected'
              : outcome === 'CAPTURE_CANCELLED'
                ? 'Capture Cancelled'
                : outcome === 'CAPTURE_FAILED'
                  ? 'Capture Failed'
                  : scannerState === 'error'
                    ? 'Scanner Unavailable'
                    : 'Sensor Error';
        setLastScanResult({
          success: false,
          staffName: heading,
          staffId: 'ERR',
          department: 'N/A',
          type: 'clock_in',
          timestamp: new Date().toISOString(),
          message:
            scan?.message ||
            scan?.errorMessage ||
            scannerStatusMessage ||
            'Fingerprint scanner hardware is disconnected or unavailable (unverified until ZKTeco hardware & SDK are installed).',
        });
        return;
      }

      // 2. Submit real captured probe to main-process GateWorkflow (never fabricate probes)
      const desktop = typeof window !== 'undefined' ? (window as any).bcamsDesktop : null;
      if (!desktop?.gate?.clock) {
        throw new Error('window.bcamsDesktop.gate.clock IPC interface unavailable');
      }

      const clockPayload: Record<string, any> = {};
      if (scan.probeMinutiae) clockPayload.probeMinutiae = scan.probeMinutiae;
      if (scan.qualityScore !== undefined) clockPayload.qualityScore = scan.qualityScore;
      if (scan.scannerSerial) clockPayload.scannerSerial = scan.scannerSerial;

      const res = await desktop.gate.clock(clockPayload);

      // 3. Handle Third Same-Day Scan Ignored Totally (Locked Decision L11)
      if (res.ignored || res.status === 'IGNORED_THIRD_SCAN') {
        setLastScanResult({
          success: true,
          staffName: res.staffName || 'Staff Member',
          staffId: res.staffId || 'STAFF',
          department: res.department || 'Staff Directory',
          type: 'clock_out',
          timestamp: res.timestamp || new Date().toISOString(),
          message: res.message || 'Daily attendance complete (both clock-in and clock-out already recorded today). Third scan ignored.',
          ignored: true,
        });
        // 0 events created, 0 rows added to recent list
        await refreshTerminalState();
        return;
      }

      // 4. Handle Rejected / Unmatched Outcomes Distinctly
      if (!res.success) {
        const resOutcome = res.outcome || res.status;
        const failHeading =
          resOutcome === 'SCANNER_UNAVAILABLE'
            ? 'Scanner Unavailable'
            : resOutcome === 'SCANNER_DISCONNECTED'
              ? 'No Scanner Connected'
              : resOutcome === 'CAPTURE_CANCELLED'
                ? 'Capture Cancelled'
                : resOutcome === 'CAPTURE_FAILED' || resOutcome === 'LOW_QUALITY'
                  ? 'Capture Failed'
                  : resOutcome === 'NOT_ENROLLED'
                    ? 'Person Not Enrolled'
                    : resOutcome === 'NO_MATCH'
                      ? 'Finger Not Recognised'
                      : 'Capture Refused';
        setLastScanResult({
          success: false,
          staffName: failHeading,
          staffId: 'ERR',
          department: 'N/A',
          type: 'clock_in',
          timestamp: new Date().toISOString(),
          message: res.message || 'Biometric verification refused.',
        });
        return;
      }

      // 5. Handle Valid Clock-In / Clock-Out
      const clockType = (res.clockType || 'IN').toLowerCase() === 'in' ? 'clock_in' : 'clock_out';
      const punctuality: ScanFeedback['punctuality'] =
        res.provisionalPunctuality === 'on_time'
          ? 'on-time'
          : res.provisionalPunctuality === 'late_leave'
            ? 'late-leave'
            : res.provisionalPunctuality === 'late' || res.provisionalPunctuality === 'late_arrival'
              ? (clockType === 'clock_out' ? 'late-leave' : 'late-arrival')
              : undefined;

      const clockEvent: ClockEvent = {
        id: res.eventId || `gate-${Date.now().toString(36)}`,
        staffId: res.staffId || 'STAFF',
        staffName: res.staffName || 'Staff Member',
        staffDepartment: res.department || 'Staff Directory',
        type: clockType,
        punctuality,
        timestamp: res.timestamp || new Date().toISOString(),
        deviceId: 'dev-gate-01',
        clockIntegrity: 'verified',
        syncStatus: 'pending',
      };

      setLastScanResult({
        success: true,
        staffName: clockEvent.staffName,
        staffId: clockEvent.staffId,
        department: clockEvent.staffDepartment,
        type: clockType,
        punctuality,
        timestamp: clockEvent.timestamp,
        message: res.message || (clockType === 'clock_in' ? 'Clock In Recorded • Provisional' : 'Clock Out Recorded • Provisional'),
        ignored: false,
      });

      setRecentTerminalScans((prev) => [clockEvent, ...prev.slice(0, 9)]);
      await refreshTerminalState();
    } catch (err: any) {
      setLastScanResult({
        success: false,
        staffName: 'Sensor Error',
        staffId: 'ERR',
        department: 'N/A',
        type: 'clock_in',
        timestamp: new Date().toISOString(),
        message: err?.message || 'Scanner communication error. Please present finger again.',
      });
    } finally {
      setIsScanning(false);
    }
  }, [isScanning, isKioskOperational, refreshTerminalState, scannerState, scannerStatusMessage]);

  // Presentation-only helpers
  const punctualityPill = (p: NonNullable<ScanFeedback['punctuality']>) =>
    `shrink-0 whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-semibold ${p === 'on-time' ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-rose-700'
    }`;
  const punctualityLabel = (p: NonNullable<ScanFeedback['punctuality']>) =>
    p === 'on-time'
      ? 'On time'
      : p === 'late-arrival'
        ? 'Late on Arrival'
        : p === 'late-leave'
          ? 'Late on Leave'
          : 'Late';

  const clockText = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const dateText = now.toLocaleDateString(undefined, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  const leaseDays = Math.floor(leaseRemainingMs / (24 * 3600 * 1000));

  const result = lastScanResult;
  const resultTone = !result
    ? ''
    : result.ignored
      ? 'border-slate-200'
      : result.success
        ? 'border-emerald-200'
        : 'border-rose-200';
  const resultIconTone = !result
    ? ''
    : result.ignored
      ? 'bg-slate-100 text-slate-700'
      : result.success
        ? 'bg-emerald-50 text-primary'
        : 'bg-rose-50 text-rose-700';
  const resultHeading = !result
    ? ''
    : result.success && !result.ignored
      ? `${result.type === 'clock_in' ? 'Welcome' : 'Goodbye'}, ${result.staffName}`
      : result.staffName;

  return (
    <div className="relative flex h-full flex-col overflow-y-auto bg-slate-50 text-slate-900">
      <Rings />

      <KioskExitDialog
        isOpen={isKioskExitOpen}
        onClose={() => setIsKioskExitOpen(false)}
        onSuccess={() => {
          void handleReturnToSignIn();
        }}
      />

      {/* Top bar */}
      <header className="relative flex flex-wrap items-center justify-between gap-4 px-10 py-5">
        <div className="flex items-center gap-3">
          <div className="flex flex-col">
            <span className="text-[15px] font-semibold tracking-wider">BCAMS</span>
            <span className="text-xs text-slate-600">Staff gate terminal</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <StatusChip ok={scannerState === 'ready'}>
            Sensor <span className="capitalize">{scannerState}</span>
          </StatusChip>
          <StatusChip ok={connectionStatus === 'online'}>
            <span className="capitalize">{connectionStatus}</span>
          </StatusChip>
          <StatusChip ok={pendingQueueCount === 0}>
            {pendingQueueCount > 0 ? `${pendingQueueCount} pending sync` : 'All records synced'}
          </StatusChip>
          <StatusChip ok={!leaseExpired}>
            {leaseExpired ? 'Lease expired' : `Lease: ${leaseDays} day${leaseDays === 1 ? '' : 's'} left`}
          </StatusChip>
          {isKioskActiveOnScreen ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setIsKioskExitOpen(true)}
              className="h-11 gap-2 rounded-[10px] px-3.5 text-[13px] font-semibold text-slate-600 hover:text-slate-900"
            >
              <Lock className="h-4 w-4" />
              Exit kiosk
            </Button>
          ) : (
            <Button
              variant="outline"
              size="sm"
              onClick={() => void handleReturnToSignIn()}
              className="h-11 gap-2 rounded-[10px] border-slate-300 px-3.5 text-[13px] font-semibold text-slate-700 hover:text-slate-900"
            >
              <ArrowLeft className="h-4 w-4" />
              Return to Sign In
            </Button>
          )}
        </div>
      </header>

      <main className="relative flex flex-1 flex-col items-center gap-7 px-10 pb-10 pt-2">
        {(isTerminalRevoked || isTerminalSuspended || isTerminalUnknown || terminalError) && (
          <div
            role="alert"
            className="flex w-full max-w-[880px] items-center justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 p-4 text-xs text-rose-900"
          >
            <span>
              {isTerminalRevoked ? (
                <>
                  <strong>Device revoked.</strong> This gate terminal has been revoked and cannot accept attendance scans.
                </>
              ) : isTerminalSuspended ? (
                <>
                  <strong>Device suspended.</strong> Gate attendance capture is paused until reinstated by an administrator.
                </>
              ) : isTerminalUnknown ? (
                <>
                  <strong>Device not recognised.</strong> This gate terminal is not registered on the server. Exit kiosk mode with your exit code, sign in, and reset device registration.
                </>
              ) : (
                <>
                  <strong>Gate terminal error.</strong> {terminalError}
                </>
              )}
            </span>
          </div>
        )}

        {/* Unconfigured Exit Code Block (F3) */}
        {!hasExitCode && (
          <div
            role="alert"
            className="flex w-full max-w-[880px] items-center justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 p-4 text-xs text-rose-900"
          >
            <div className="flex items-center gap-2.5">
              <span>
                <strong>Exit code not configured.</strong> Contact your Super Administrator to set a
                Gate Exit Code before operating this terminal.
              </span>
            </div>
          </div>
        )}

        {/* Lease Expiry Banner (Decision O2) */}
        {leaseExpired && (
          <div className="flex w-full max-w-[880px] items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
            <div className="flex items-center gap-2.5">
              <span>
                <strong>Offline lease notice:</strong> this device's lease has expired. The terminal keeps
                working offline, and scans are flagged for administrator review.
              </span>
            </div>
            <span className="shrink-0 rounded-full bg-amber-100 px-2.5 py-1 text-[11px] font-semibold text-amber-900">
              Lease expired
            </span>
          </div>
        )}

        {/* Clock */}
        <div className="flex flex-col items-center gap-1">
          <span className="text-7xl font-semibold leading-none tracking-tight tabular-nums">{clockText}</span>
          <span className="text-sm text-slate-600">{dateText}</span>
        </div>

        {/* Scanner */}
        <div className="flex flex-col items-center gap-5 text-center">
          <div className="relative flex h-[200px] w-[200px] items-center justify-center">
            <svg
              width="200"
              height="200"
              viewBox="0 0 200 200"
              fill="none"
              stroke="#047857"
              strokeWidth="1.5"
              className="absolute left-0 top-0"
              aria-hidden="true"
            >
              <circle cx="100" cy="100" r="98" strokeOpacity="0.12" />
              <circle cx="100" cy="100" r="82" strokeOpacity="0.22" />
            </svg>
            <div
              className={`flex h-[136px] w-[136px] items-center justify-center rounded-full border border-emerald-200 text-primary transition-all duration-300 ${isScanning ? 'animate-pulse bg-emerald-100' : 'bg-emerald-50'
                }`}
            >
              <Fingerprint className="h-16 w-16" strokeWidth={1.4} />
            </div>
            {isScanning && (
              <div className="absolute inset-[32px] animate-spin rounded-full border-4 border-primary border-t-transparent" />
            )}
          </div>

          <div className="flex flex-col items-center gap-1.5">
            <h1 className="text-[28px] font-semibold tracking-tight">
              {isScanning ? 'Verifying fingerprint…' : 'Place your finger on the scanner'}
            </h1>
            <p className="max-w-[420px] text-sm leading-relaxed text-slate-600">
              Touch your registered finger to the reader to clock in or clock out.
            </p>
          </div>

          <Button
            size="lg"
            onClick={handleCaptureGateScan}
            disabled={isScanning || !isKioskOperational}
            className="h-[52px] gap-2.5 rounded-[10px] bg-primary px-7 text-sm font-semibold text-white hover:bg-primary-600 disabled:bg-slate-200 disabled:text-slate-500"
          >
            <Fingerprint className="h-5 w-5" />
            {isScanning ? 'Verifying identity…' : 'Scan fingerprint to clock in or out'}
          </Button>

          {gatePolicy?.hours?.start && gatePolicy?.hours?.end && (
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <Clock className="h-3.5 w-3.5" />
              <span>
                Standard hours {gatePolicy.hours.start} – {gatePolicy.hours.end}
              </span>
            </div>
          )}
        </div>

        {/* Latest scan result */}
        {result && (
          <div
            role="status"
            className={`flex w-full max-w-[880px] flex-wrap items-center justify-between gap-4 rounded-[14px] border bg-white px-5 py-4 ${resultTone}`}
          >
            <div className="flex items-center gap-3.5">
              <div className={`flex h-11 w-11 flex-none items-center justify-center rounded-xl ${resultIconTone}`}>
                {result.ignored ? (
                  <Clock className="h-5 w-5" />
                ) : result.success ? (
                  result.type === 'clock_in' ? <LogIn className="h-5 w-5" /> : <LogOut className="h-5 w-5" />
                ) : (
                  <AlertTriangle className="h-5 w-5" />
                )}
              </div>
              <div className="text-left">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base font-semibold text-slate-900">{resultHeading}</h2>
                  {result.ignored && (
                    <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-700">
                      Third scan ignored
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-[13px] text-slate-600">
                  {result.staffId !== 'ERR' && (
                    <>
                      <span className="font-mono">{result.staffId}</span> · {result.department} ·{' '}
                    </>
                  )}
                  <span className={result.success || result.ignored ? '' : 'text-rose-700'}>{result.message}</span>
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3.5">
              <div className="flex flex-col items-end gap-0.5">
                {!result.ignored && result.punctuality && (
                  <span className={punctualityPill(result.punctuality)}>
                    {result.type === 'clock_in' ? 'Clocked in' : 'Clocked out'} · {punctualityLabel(result.punctuality)}
                  </span>
                )}
                <span className="text-[11px] text-slate-500">
                  {result.ignored ? 'Not logged' : 'Provisional, confirmed by the server'}
                </span>
              </div>
              <span className="font-mono text-base font-semibold">{formatTime(result.timestamp)}</span>
            </div>
          </div>
        )}

        {/* Recent scans at this terminal: list */}
        <section className="flex w-full max-w-[880px] flex-col gap-3">
          <div className="flex items-center justify-between">
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-600">
              Recent at this terminal
            </h2>
            <span className="text-xs text-slate-500">
              {recentTerminalScans.length} scan{recentTerminalScans.length === 1 ? '' : 's'} today
            </span>
          </div>

          {recentTerminalScans.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white py-6 text-center text-xs text-slate-500">
              No scans at this terminal yet today. Scan your fingerprint above to record attendance.
            </div>
          ) : (
            <ul className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white">
              {recentTerminalScans.map((scan) => (
                <li key={scan.id} className="flex items-center gap-4 px-4 py-3 transition-colors hover:bg-slate-50">
                  <div
                    className={`flex h-9 w-9 flex-none items-center justify-center rounded-[10px] ${scan.type === 'clock_in' ? 'bg-emerald-50 text-primary' : 'bg-slate-100 text-slate-600'
                      }`}
                  >
                    {scan.type === 'clock_in' ? <LogIn className="h-[18px] w-[18px]" /> : <LogOut className="h-[18px] w-[18px]" />}
                  </div>

                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-semibold text-slate-900">{scan.staffName}</p>
                    <p className="truncate font-mono text-[11px] text-slate-500">
                      {scan.staffId}
                      {scan.staffDepartment ? ` · ${scan.staffDepartment}` : ''}
                    </p>
                  </div>

                  {scan.punctuality ? (
                    <span className={punctualityPill(scan.punctuality)}>{punctualityLabel(scan.punctuality)}</span>
                  ) : (
                    scan.type === 'clock_out' && (
                      <span className="shrink-0 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-600">
                        Clock out
                      </span>
                    )
                  )}

                  <span className="w-16 shrink-0 text-right font-mono text-xs text-slate-600">
                    {formatTime(scan.timestamp)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
    </div>
  );
}