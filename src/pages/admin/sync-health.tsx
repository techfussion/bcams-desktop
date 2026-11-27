/**
 * BCAMS Desktop — Edge Sync Health & Fleet Anomaly Monitoring (C2.8)
 *
 * Provides real-time fleet synchronization health, outbox queue diagnostics,
 * and edge anomaly detection for silent devices, repeated chain breaks, and
 * verification failure thresholds.
 */

import React, { useState, useEffect, useCallback } from 'react';
import { Header } from '@/components/layout/header';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { OfflineNotice } from '@/components/common/offline-notice';
import { PageSkeleton, ErrorState, EmptyState } from '@/components/common/empty-error-states';
import { api } from '@/api';
import { useSyncStore } from '@/stores/sync-store';
import { formatDateTime } from '@/lib/utils';
import {
  Activity, RefreshCw, AlertTriangle, ShieldAlert,
  CheckCircle2, Clock, Laptop, Monitor,
  Zap, HardDrive, Wifi, WifiOff,
} from 'lucide-react';

interface FleetOverview {
  totalDevices: number;
  onlineDevices: number;
  totalPendingEvents: number;
  averageLatencyMs: number | null;
  anomalousDevicesCount: number;
  devices?: DeviceSyncMetric[];
}

interface DeviceSyncMetric {
  deviceId: string;
  humanDeviceId: string;
  role: 'WORKSTATION' | 'GATE_TERMINAL' | 'MOBILE_CAPTURE';
  assignedLocation?: string;
  pendingOutboxCount: number;
  lastSyncAt?: string;
  lastHeartbeatAt?: string;
  neverReported?: boolean;
  monotonicOffsetMs?: number | null;
  status: 'HEALTHY' | 'LAGGING' | 'OFFLINE' | 'ANOMALOUS' | 'REVOKED' | 'PENDING' | 'EXPIRED' | 'SUSPENDED';
}

interface FleetAlert {
  id: string;
  type: 'SILENT_DEVICE' | 'REPEATED_CHAIN_BREAKS' | 'VERIFICATION_FAILURES';
  severity: 'CRITICAL' | 'HIGH' | 'WARNING' | 'INFO';
  deviceId: string;
  humanDeviceId?: string;
  title: string;
  message: string;
  detectedAt: string;
}

export function SyncHealthPage() {
  const connection = useSyncStore((s) => s.connection);
  const isOffline = connection === 'offline' || (typeof navigator !== 'undefined' && !navigator.onLine);

  const [overview, setOverview] = useState<FleetOverview | null>(null);
  const [alerts, setAlerts] = useState<FleetAlert[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const [overviewData, alertsData] = await Promise.all([
        api.getSyncHealthOverview(),
        api.getAlerts().catch(() => []),
      ]);

      setOverview(overviewData);
      const alertItems = Array.isArray(alertsData) ? alertsData : ((alertsData as any)?.alerts || []);
      setAlerts(alertItems);
    } catch (err: any) {
      setError(err?.message || 'Failed to retrieve sync health telemetry from central server.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const devicesList = overview?.devices || [];

  return (
    <div className="flex flex-col min-h-full">
      <Header title="Sync Health & Fleet Telemetry" />

      <div className="flex-1 p-6 space-y-6">
        <OfflineNotice message="Fleet sync telemetry and edge device anomaly alerts require a live connection to the sync orchestrator." />

        {/* Toolbar */}
        <div className="flex items-center justify-between">
          <div className="space-y-0.5">
            <h2 className="text-base font-bold text-foreground flex items-center gap-2">
              <Activity className="w-4 h-4 text-primary" />
              Edge Fleet Health Dashboard
            </h2>
            <p className="text-xs text-muted-foreground">
              Live status of distributed outbox queues, synchronization heartbeats, and cryptographic anomalies.
            </p>
          </div>

          <Button
            variant="outline"
            size="sm"
            onClick={loadData}
            disabled={isLoading || isOffline}
            className="gap-1.5 h-8 text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            Refresh Telemetry
          </Button>
        </div>

        {/* Overview Stats Cards */}
        {isLoading ? (
          <PageSkeleton />
        ) : error ? (
          <ErrorState message={error} onRetry={loadData} />
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
              <Card className="border border-border shadow-xs">
                <CardContent className="p-4 space-y-1">
                  <span className="text-[11px] text-muted-foreground font-medium flex items-center gap-1.5">
                    <HardDrive className="w-3.5 h-3.5 text-primary" /> Registered Fleet
                  </span>
                  <div className="text-2xl font-bold font-mono text-foreground">
                    {overview?.totalDevices ?? 0}
                  </div>
                  <p className="text-[10px] text-muted-foreground">Terminals & workstations</p>
                </CardContent>
              </Card>

              <Card className="border border-border shadow-xs">
                <CardContent className="p-4 space-y-1">
                  <span className="text-[11px] text-muted-foreground font-medium flex items-center gap-1.5">
                    <Wifi className="w-3.5 h-3.5 text-emerald-600" /> Synced Devices
                  </span>
                  <div className="text-2xl font-bold font-mono text-emerald-600">
                    {overview?.onlineDevices ?? 0}
                  </div>
                  <p className="text-[10px] text-muted-foreground">Active in past 10 minutes</p>
                </CardContent>
              </Card>

              <Card className="border border-border shadow-xs">
                <CardContent className="p-4 space-y-1">
                  <span className="text-[11px] text-muted-foreground font-medium flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-amber-600" /> Fleet Pending Events
                  </span>
                  <div className="text-2xl font-bold font-mono text-amber-600">
                    {overview?.totalPendingEvents ?? 0}
                  </div>
                  <p className="text-[10px] text-muted-foreground">Buffered outbox items</p>
                </CardContent>
              </Card>

              <Card className="border border-border shadow-xs">
                <CardContent className="p-4 space-y-1">
                  <span className="text-[11px] text-muted-foreground font-medium flex items-center gap-1.5">
                    <Zap className="w-3.5 h-3.5 text-primary" /> Average Latency
                  </span>
                  <div className="text-2xl font-bold font-mono text-foreground">
                    {overview?.averageLatencyMs !== null && overview?.averageLatencyMs !== undefined ? (
                      <>
                        {overview.averageLatencyMs} <span className="text-xs font-normal">ms</span>
                      </>
                    ) : (
                      '—'
                    )}
                  </div>
                  <p className="text-[10px] text-muted-foreground">End-to-end sync roundtrip</p>
                </CardContent>
              </Card>

              <Card className="border border-border shadow-xs">
                <CardContent className="p-4 space-y-1">
                  <span className="text-[11px] text-muted-foreground font-medium flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 text-rose-600" /> Anomaly Alerts
                  </span>
                  <div className="text-2xl font-bold font-mono text-rose-600">
                    {overview?.anomalousDevicesCount ?? 0}
                  </div>
                  <p className="text-[10px] text-muted-foreground">Devices requiring review</p>
                </CardContent>
              </Card>
            </div>

            {/* Anomaly Alerts Section */}
            {alerts.length > 0 && (
              <div className="space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                  <ShieldAlert className="w-3.5 h-3.5 text-rose-500" />
                  Active Fleet Anomaly Warnings ({alerts.length})
                </h3>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {alerts.map((alert) => (
                    <div
                      key={alert.id}
                      className="p-3.5 bg-rose-50/60 border border-rose-200/80 rounded-xl space-y-2 text-xs"
                    >
                      <div className="flex items-center justify-between">
                        <Badge
                          variant="destructive"
                          className="text-[9px] uppercase tracking-wider font-mono px-1.5 py-0"
                        >
                          {alert.type}
                        </Badge>
                        <span className="text-[10px] text-rose-700/80 font-mono">
                          {formatDateTime(alert.detectedAt)}
                        </span>
                      </div>
                      <div>
                        <h4 className="font-semibold text-rose-950 text-xs">{alert.title}</h4>
                        <p className="text-[11px] text-rose-800/90 mt-0.5">{alert.message}</p>
                      </div>
                      <div className="text-[10px] font-mono text-rose-700 pt-1 border-t border-rose-200/60">
                        Device: {alert.humanDeviceId || alert.deviceId}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Per-Device Outbox & Sync Table */}
            <div className="space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                Per-Device Synchronization Telemetry
              </h3>

              {devicesList.length === 0 ? (
                <EmptyState
                  title="No Edge Devices"
                  description="No registered devices are currently transmitting sync health telemetry."
                />
              ) : (
                <div className="bg-white border border-border rounded-xl shadow-xs overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 border-b border-border text-muted-foreground font-medium">
                        <tr>
                          <th className="py-3 px-4">Terminal Identifier</th>
                          <th className="py-3 px-4">Role</th>
                          <th className="py-3 px-4">Location</th>
                          <th className="py-3 px-4">Outbox Pending</th>
                          <th className="py-3 px-4">Clock Offset</th>
                          <th className="py-3 px-4">Last Sync Timestamp</th>
                          <th className="py-3 px-4 text-right">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {devicesList.map((device) => (
                          <tr key={device.deviceId} className="hover:bg-slate-50/50 transition-colors">
                            <td className="py-3.5 px-4 font-semibold text-foreground flex items-center gap-2">
                              {device.role === 'GATE_TERMINAL' ? (
                                <Monitor className="w-3.5 h-3.5 text-primary" />
                              ) : (
                                <Laptop className="w-3.5 h-3.5 text-primary" />
                              )}
                              {device.humanDeviceId}
                            </td>
                            <td className="py-3.5 px-4">
                              <Badge variant="outline" className="text-[10px] font-mono">
                                {device.role}
                              </Badge>
                            </td>
                            <td className="py-3.5 px-4 text-muted-foreground">
                              {device.assignedLocation || 'Unassigned'}
                            </td>
                            <td className="py-3.5 px-4 font-mono text-[11px]">
                              <span
                                className={`font-semibold ${
                                  device.pendingOutboxCount > 0 ? 'text-amber-600' : 'text-slate-600'
                                }`}
                              >
                                {device.pendingOutboxCount} items
                              </span>
                            </td>
                            <td className="py-3.5 px-4 font-mono text-[11px] text-muted-foreground">
                              {device.monotonicOffsetMs !== null && device.monotonicOffsetMs !== undefined
                                ? `${device.monotonicOffsetMs} ms`
                                : '—'}
                            </td>
                            <td className="py-3.5 px-4 font-mono text-[11px] text-muted-foreground whitespace-nowrap">
                              {device.lastSyncAt ? formatDateTime(device.lastSyncAt) : 'Never'}
                            </td>
                            <td className="py-3.5 px-4 text-right">
                              <span
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                                  device.status === 'HEALTHY'
                                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                    : device.status === 'LAGGING'
                                    ? 'bg-amber-50 text-amber-700 border border-amber-200'
                                    : device.status === 'ANOMALOUS'
                                    ? 'bg-rose-50 text-rose-700 border border-rose-200'
                                    : 'bg-slate-100 text-slate-700 border border-slate-200'
                                }`}
                              >
                                {device.status === 'HEALTHY' && <CheckCircle2 className="w-3 h-3" />}
                                {device.status === 'LAGGING' && <Clock className="w-3 h-3" />}
                                {device.status === 'ANOMALOUS' && <AlertTriangle className="w-3 h-3" />}
                                {device.status === 'OFFLINE' && <WifiOff className="w-3 h-3" />}
                                {device.status}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export default SyncHealthPage;

