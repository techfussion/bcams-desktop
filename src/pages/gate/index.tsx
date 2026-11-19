/**
 * BCAMS Desktop — Self-Service Staff Gate Attendance Terminal
 */

import React, { useEffect, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { Header } from '@/components/layout/header';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { ConnectionIndicator } from '@/components/common/status-indicators';
import { scannerService } from '@/services/scanner-service';
import { formatTime } from '@/lib/utils';
import type { ScannerState, ClockEvent } from '@/types';
import { KioskExitDialog } from '@/components/device/kiosk-exit-dialog';
import {
  DoorOpen, LogIn, LogOut, AlertTriangle,
  Clock, ShieldCheck, Fingerprint, Lock, ShieldAlert,
} from 'lucide-react';

interface ScanFeedback {
  success: boolean;
  staffName: string;
  staffId: string;
  department: string;
  type: 'clock_in' | 'clock_out';
  punctuality?: 'on-time' | 'late';
  timestamp: string;
  message: string;
  ignored?: boolean;
}

export function GateAttendancePage() {
  const navigate = useNavigate();

  const [scannerState, setScannerState] = useState<ScannerState>('ready');
  const [isScanning, setIsScanning] = useState(false);
  const [lastScanResult, setLastScanResult] = useState<ScanFeedback | null>(null);
  const [isKioskExitOpen, setIsKioskExitOpen] = useState(false);

  // Status Surfaces (Requirement 3)
  const [connectionStatus, setConnectionStatus] = useState<'online' | 'offline'>('online');
  const [pendingQueueCount, setPendingQueueCount] = useState<number>(0);
  const [leaseExpired, setLeaseExpired] = useState<boolean>(false);
  const [leaseRemainingMs, setLeaseRemainingMs] = useState<number>(7 * 24 * 3600 * 1000);
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);

  // Local turnstile activity feed (today's valid scans processed at this terminal)
  const [recentTerminalScans, setRecentTerminalScans] = useState<ClockEvent[]>([]);

  // Refresh local status surfaces from main process
  const refreshTerminalState = useCallback(async () => {
    try {
      const desktop = (window as any).bcamsDesktop;
      if (desktop?.gate?.getTerminalState) {
        const state = await desktop.gate.getTerminalState();
        if (state) {
          if (state.leaseExpired !== undefined) setLeaseExpired(state.leaseExpired);
          if (state.leaseRemainingMs !== undefined) setLeaseRemainingMs(state.leaseRemainingMs);
          if (state.pendingEventsCount !== undefined) setPendingQueueCount(state.pendingEventsCount);
        }
      }

      if (desktop?.db?.getOutboxStatus) {
        const outbox = await desktop.db.getOutboxStatus();
        if (outbox) {
          setPendingQueueCount(outbox.queueSize !== undefined ? outbox.queueSize : outbox.pending || 0);
          if (outbox.isOnline !== undefined) setConnectionStatus(outbox.isOnline ? 'online' : 'offline');
          if (outbox.lastSyncAt !== undefined) setLastSyncAt(outbox.lastSyncAt);
        }
      }
    } catch {
      // Offline or main process unready
      setConnectionStatus('offline');
    }
  }, []);

  useEffect(() => {
    const unsub = scannerService.onStateChange(setScannerState);
    scannerService.connect();
    refreshTerminalState();

    const interval = setInterval(refreshTerminalState, 5000);
    return () => {
      unsub();
      clearInterval(interval);
    };
  }, [refreshTerminalState]);

  const handleCaptureGateScan = useCallback(async () => {
    if (isScanning) return;
    setIsScanning(true);

    try {
      // 1. Capture biometric presentation via hardware or simulation
      const scan = await scannerService.simulateScan();

      // 2. Submit capture to local main-process GateWorkflow (L4, L11)
      const desktop = typeof window !== 'undefined' ? (window as any).bcamsDesktop : null;
      if (!desktop?.gate?.clock) {
        throw new Error('window.bcamsDesktop.gate.clock IPC interface unavailable');
      }

      const res = await (window as any).bcamsDesktop.gate.clock({
        probeMinutiae: (scan as any).probeMinutiae || 'minutiae-probe-sample',
        qualityScore: (scan as any).qualityScore !== undefined ? (scan as any).qualityScore : 95,
        personId: (scan as any).personId || undefined,
        scannerSerial: (scan as any).scannerSerial || 'ZK-OPTICAL-SENSOR',
      });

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

      // 4. Handle Rejected Scans (Low quality, no match)
      if (!res.success) {
        setLastScanResult({
          success: false,
          staffName: 'Capture Refused',
          staffId: 'ERR',
          department: 'N/A',
          type: 'clock_in',
          timestamp: new Date().toISOString(),
          message: res.message || 'Biometric verification refused.',
        });
        return;
      }

      // 5. Handle Valid Clock-In / Clock-Out
      const punctuality = res.provisionalPunctuality === 'on_time'
        ? 'on-time'
        : res.provisionalPunctuality === 'late'
          ? 'late'
          : undefined;

      const clockType = (res.clockType || 'IN').toLowerCase() === 'in' ? 'clock_in' : 'clock_out';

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
  }, [isScanning, refreshTerminalState]);

  // Presentation-only class helper for punctuality pills
  const punctualityPill = (p: 'on-time' | 'late') =>
    `shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap ${p === 'on-time' ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-rose-700'
    }`;

  return (
    <div className="flex flex-col h-full overflow-hidden bg-slate-50">
      <Header
        title="Self-Service Gate Terminal"
        subtitle="Present your registered fingerprint to record arrival or departure."
        actions={
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setIsKioskExitOpen(true)}
            className="h-11 px-4 rounded-[10px] gap-2 text-[13px] font-semibold text-slate-600 hover:text-slate-900"
          >
            <Lock className="h-4 w-4" />
            Exit Kiosk (Admin Portal)
          </Button>
        }
      />

      <KioskExitDialog
        isOpen={isKioskExitOpen}
        onClose={() => setIsKioskExitOpen(false)}
        onSuccess={() => {
          navigate('/login');
        }}
      />

      <div className="flex-1 overflow-y-auto px-8 py-6 space-y-5 max-w-[1000px] mx-auto w-full">
        {/* Lease Expiry Banner (Decision O2) */}
        {leaseExpired && (
          <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 text-amber-900 flex items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2.5">
              <ShieldAlert className="h-4 w-4 text-amber-600 shrink-0" />
              <span>
                <strong>Offline Lease Notice:</strong> Device lease has expired. Gate Terminal continues operating offline; scans are flagged for administrator review (Decision O2).
              </span>
            </div>
            <span className="shrink-0 rounded-full bg-amber-100 px-2.5 py-1 text-[11px] font-semibold text-amber-900">
              Lease expired
            </span>
          </div>
        )}

        {/* Terminal Station Status Bar */}
        <div className="bg-white border border-slate-200 rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-5">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-emerald-50 text-primary">
                <DoorOpen className="h-5 w-5" />
              </div>
              <div>
                <p className="text-[11px] text-slate-500 font-medium">Turnstile Sensor</p>
                <div className="flex items-center gap-1.5 mt-0.5">
                  <span className="h-2 w-2 rounded-full bg-primary animate-pulse" />
                  <span className="text-xs font-semibold text-slate-800 capitalize">{scannerState}</span>
                </div>
              </div>
            </div>

            <div className="h-8 w-px bg-slate-200" />

            <div>
              <p className="text-[11px] text-slate-500 font-medium">Station Network</p>
              <div className="flex items-center gap-1.5 mt-0.5">
                <ConnectionIndicator status={connectionStatus} />
                <span className="text-xs font-semibold text-slate-800 capitalize">{connectionStatus}</span>
              </div>
            </div>

            <div className="h-8 w-px bg-slate-200" />

            <div>
              <p className="text-[11px] text-slate-500 font-medium">Offline Queue</p>
              <p className="text-xs font-semibold text-slate-800 mt-0.5">
                {pendingQueueCount > 0 ? `${pendingQueueCount} pending sync` : 'All records synced'}
              </p>
            </div>

            <div className="h-8 w-px bg-slate-200" />

            <div>
              <p className="text-[11px] text-slate-500 font-medium">Lease Remaining</p>
              <p className="text-xs font-semibold text-slate-800 mt-0.5 font-mono">
                {leaseExpired ? 'Expired' : `${Math.floor(leaseRemainingMs / (24 * 3600 * 1000))}d remaining`}
              </p>
            </div>
          </div>

          <span className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-mono text-slate-600">
            Gate Terminal (dev-gate-01)
          </span>
        </div>

        {/* Central Scan Terminal Interactive Card */}
        <Card className="border border-slate-200 shadow-none overflow-hidden bg-white rounded-xl">
          <CardContent className="p-8 pb-8 flex flex-col items-center text-center">
            <div className="relative mb-6">
              <div className={`h-[120px] w-[120px] rounded-full flex items-center justify-center transition-all duration-300 ${isScanning
                ? 'bg-emerald-100 text-primary animate-pulse scale-105'
                : 'bg-emerald-50 text-primary border border-emerald-200'
                }`}>
                <Fingerprint className="h-16 w-16" />
              </div>
              {isScanning && (
                <div className="absolute inset-0 rounded-full border-4 border-primary border-t-transparent animate-spin" />
              )}
            </div>

            <h2 className="text-2xl font-bold text-slate-800">
              {isScanning ? 'Verifying Fingerprint...' : 'Place Finger on Scanner'}
            </h2>
            <p className="text-[13px] text-slate-600 max-w-md mt-1.5 leading-relaxed">
              Touch your registered finger firmly onto the turnstile optical reader to clock in or clock out.
            </p>

            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <Button
                size="lg"
                onClick={handleCaptureGateScan}
                disabled={isScanning}
                className="h-[52px] px-7 rounded-[10px] gap-2.5 bg-primary hover:bg-primary-600 text-white text-sm font-semibold disabled:bg-slate-200 disabled:text-slate-500"
              >
                <Fingerprint className="h-5 w-5" />
                {isScanning ? 'Verifying Identity...' : 'Scan Fingerprint to Clock In / Out'}
              </Button>
            </div>

            <div className="mt-4 flex items-center gap-2 text-xs text-slate-500">
              <Clock className="h-3.5 w-3.5" />
              <span>Standard hours 9:00 AM – 5:00 PM (60m arrival grace period)</span>
            </div>
          </CardContent>

          {/* Immediate Live Scan Result Banner */}
          {lastScanResult && (
            <div className="border-t border-slate-200 bg-slate-50 px-6 py-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3.5">
                <div className={`h-9 w-9 rounded-lg flex items-center justify-center ${lastScanResult.ignored
                  ? 'bg-slate-200 text-slate-700'
                  : lastScanResult.success
                    ? 'bg-emerald-50 text-primary'
                    : 'bg-rose-50 text-rose-700'
                  }`}>
                  {lastScanResult.ignored ? (
                    <Clock className="h-5 w-5" />
                  ) : lastScanResult.success ? (
                    lastScanResult.type === 'clock_in' ? <LogIn className="h-5 w-5" /> : <LogOut className="h-5 w-5" />
                  ) : (
                    <AlertTriangle className="h-5 w-5" />
                  )}
                </div>
                <div className="text-left">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-bold text-[15px] text-slate-800">{lastScanResult.staffName}</h3>
                    <span className="font-mono text-xs text-slate-500 font-semibold">[{lastScanResult.staffId}]</span>
                    {lastScanResult.ignored && (
                      <span className="rounded-full bg-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-700">
                        3rd scan ignored (L11)
                      </span>
                    )}
                  </div>
                  <p className={`text-[13px] mt-0.5 ${lastScanResult.success || lastScanResult.ignored ? 'text-slate-600' : 'text-rose-700'}`}>
                    {lastScanResult.message}
                  </p>
                </div>
              </div>

              <div className="text-right">
                {!lastScanResult.ignored && lastScanResult.punctuality && (
                  <span className={punctualityPill(lastScanResult.punctuality)}>
                    Provisional: {lastScanResult.punctuality === 'on-time' ? 'on time' : 'late'}
                  </span>
                )}
                <p className="font-mono text-xs text-slate-600 mt-1.5 font-semibold">{formatTime(lastScanResult.timestamp)}</p>
                <span className="text-[11px] text-slate-500">
                  {lastScanResult.ignored ? 'Not Logged (L11)' : 'Provisional (Server Authoritative)'}
                </span>
              </div>
            </div>
          )}
        </Card>

        {/* Local Turnstile Feed (Today's local verified scans) */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-primary" />
              <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Recent terminal verifications
              </h3>
            </div>
            <span className="text-xs text-slate-500">
              {recentTerminalScans.length} events recorded
            </span>
          </div>

          {recentTerminalScans.length === 0 ? (
            <div className="text-center py-6 border border-dashed border-slate-300 rounded-lg text-xs text-slate-500">
              No scans captured on this terminal yet today. Press "Scan Fingerprint to Clock In / Out" above to record attendance.
            </div>
          ) : (
            <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg overflow-hidden">
              {recentTerminalScans.map((scan) => (
                <div key={scan.id} className="px-3.5 py-3 flex items-center justify-between gap-3 text-xs hover:bg-slate-50">
                  <div className="flex items-center gap-3">
                    <div className={`h-8 w-8 rounded-lg flex items-center justify-center ${scan.type === 'clock_in' ? 'bg-emerald-50 text-primary' : 'bg-slate-100 text-slate-600'}`}>
                      {scan.type === 'clock_in' ? <LogIn className="h-4 w-4" /> : <LogOut className="h-4 w-4" />}
                    </div>
                    <div>
                      <p className="font-semibold text-[13px] text-slate-800">{scan.staffName}</p>
                      <p className="text-[11px] text-slate-500 font-mono">{scan.staffId}</p>
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    {scan.punctuality ? (
                      <span className={punctualityPill(scan.punctuality)}>
                        Provisional: {scan.punctuality === 'on-time' ? 'on time' : 'late'}
                      </span>
                    ) : (
                      scan.type === 'clock_out' && (
                        <span className="shrink-0 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-600">
                          Clock out
                        </span>
                      )
                    )}
                    <span className="font-mono text-xs text-slate-500">
                      {formatTime(scan.timestamp)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}