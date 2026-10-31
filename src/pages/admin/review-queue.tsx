/**
 * BCAMS Desktop — Flagged-Event Review Queue (C2.8 / L12)
 *
 * Implements Locked Decision L12 (Attendance Immutability):
 * - Strictly READ AND ACKNOWLEDGE ONLY.
 * - Under NO circumstances can attendance events be edited, marked present, or manually overridden.
 * - Covers the 7 statutory issue types:
 *   1. CLOCK_SKEW_DETECTED
 *   2. GEOFENCE_VIOLATION
 *   3. DUPLICATE_CAPTURE_WINDOW
 *   4. UNVERIFIED_HASH_CHAIN
 *   5. QUALITY_BELOW_THRESHOLD
 *   6. OUTBOX_QUARANTINE
 *   7. DEVICE_MISMATCH
 */

import React, { useState, useEffect, useCallback } from 'react';
import { Header } from '@/components/layout/header';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { OfflineNotice } from '@/components/common/offline-notice';
import { PageSkeleton, ErrorState, EmptyState } from '@/components/common/empty-error-states';
import { api } from '@/api';
import { useToast } from '@/hooks';
import { useAuthStore } from '@/stores/auth-store';
import { useSyncStore } from '@/stores/sync-store';
import { formatDateTime } from '@/lib/utils';
import {
  ShieldAlert, Eye, CheckCircle2, Clock, MapPin,
  Fingerprint, AlertTriangle, RefreshCw, Search,
  FileCheck, Shield, Loader2,
} from 'lucide-react';

export type FlaggedIssueType =
  | 'CLOCK_SKEW_DETECTED'
  | 'GEOFENCE_VIOLATION'
  | 'DUPLICATE_CAPTURE_WINDOW'
  | 'UNVERIFIED_HASH_CHAIN'
  | 'QUALITY_BELOW_THRESHOLD'
  | 'OUTBOX_QUARANTINE'
  | 'DEVICE_MISMATCH';

interface FlaggedEvent {
  id: string;
  eventType: string;
  issueType: FlaggedIssueType;
  personId?: string;
  personName?: string;
  personIdentifier?: string; // Matric or Staff ID
  sessionId?: string;
  sessionName?: string;
  courseCode?: string;
  deviceId?: string;
  humanDeviceId?: string;
  timestamp: string;
  status: 'FLAGGED' | 'ACKNOWLEDGED';
  notes?: string;
  acknowledgedBy?: string;
  acknowledgedAt?: string;
  evidence?: {
    clockSkewMs?: number;
    latitude?: number;
    longitude?: number;
    distanceMeters?: number;
    maxAllowedMeters?: number;
    biometricScore?: number;
    minRequiredScore?: number;
    previousHash?: string;
    expectedHash?: string;
    rawPayload?: any;
  };
}

const ISSUE_TYPE_CONFIG: Record<
  FlaggedIssueType,
  { label: string; description: string; variant: 'destructive' | 'warning' | 'default' }
> = {
  CLOCK_SKEW_DETECTED: {
    label: 'Clock Skew Detected',
    description: 'Device monotonic clock diverged from server wall clock beyond threshold.',
    variant: 'warning',
  },
  GEOFENCE_VIOLATION: {
    label: 'Geofence Violation',
    description: 'Scan occurred outside authorized classroom venue perimeter.',
    variant: 'destructive',
  },
  DUPLICATE_CAPTURE_WINDOW: {
    label: 'Duplicate Capture Window',
    description: 'Repeated biometric scan for same student within lockout interval.',
    variant: 'warning',
  },
  UNVERIFIED_HASH_CHAIN: {
    label: 'Unverified Hash Chain',
    description: 'Event cryptographic hash broke chain continuity.',
    variant: 'destructive',
  },
  QUALITY_BELOW_THRESHOLD: {
    label: 'Quality Below Threshold',
    description: 'Biometric capture quality fell below statutory policy standard.',
    variant: 'warning',
  },
  OUTBOX_QUARANTINE: {
    label: 'Outbox Quarantine',
    description: 'Event quarantined at edge outbox due to signature verification failure.',
    variant: 'destructive',
  },
  DEVICE_MISMATCH: {
    label: 'Device Mismatch',
    description: 'Scan device identity differs from registered classroom terminal.',
    variant: 'destructive',
  },
};

export function ReviewQueuePage() {
  const { toast } = useToast();
  const { user } = useAuthStore();
  const connection = useSyncStore((s) => s.connection);
  const isOffline = connection === 'offline' || (typeof navigator !== 'undefined' && !navigator.onLine);

  const [events, setEvents] = useState<FlaggedEvent[]>([]);
  const [total, setTotal] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [issueTypeFilter, setIssueTypeFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);
  const limit = 25;

  // Evidence Modal State
  const [selectedEvent, setSelectedEvent] = useState<FlaggedEvent | null>(null);

  // Acknowledgment Modal State
  const [acknowledgingEvent, setAcknowledgingEvent] = useState<FlaggedEvent | null>(null);
  const [acknowledgmentNotes, setAcknowledgmentNotes] = useState('');
  const [isSubmittingAck, setIsSubmittingAck] = useState(false);

  const loadData = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await api.getFlaggedEvents({
        issueType: issueTypeFilter !== 'all' ? issueTypeFilter : undefined,
        status: statusFilter !== 'all' ? statusFilter : undefined,
        departmentId: user?.role === 'hod' ? user.departmentId : undefined,
        page,
        limit,
      });

      setEvents(res?.entries || []);
      setTotal(res?.total || 0);
    } catch (err: any) {
      setError(err?.message || 'Failed to load flagged events from review queue.');
    } finally {
      setIsLoading(false);
    }
  }, [issueTypeFilter, statusFilter, user, page]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Acknowledge Flagged Event (Mandatory >= 3 chars per L12)
  const handleAcknowledge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!acknowledgingEvent || isOffline) return;
    if (acknowledgmentNotes.trim().length < 3) {
      toast({
        title: 'Review Note Required',
        description: 'Review notes must be at least 3 characters long.',
        variant: 'destructive',
      });
      return;
    }

    setIsSubmittingAck(true);
    try {
      await api.acknowledgeFlaggedEvent(acknowledgingEvent.id, acknowledgmentNotes.trim());
      toast({
        title: 'Flag Acknowledged',
        description: 'Review note recorded. Historical attendance event preserved in original state (L12).',
        variant: 'success',
      });
      setAcknowledgingEvent(null);
      setAcknowledgmentNotes('');
      await loadData();
    } catch (err: any) {
      toast({
        title: 'Acknowledgment Failed',
        description: err?.message || 'Failed to record flag acknowledgment.',
        variant: 'destructive',
      });
    } finally {
      setIsSubmittingAck(false);
    }
  };

  const filteredEvents = events.filter((e) => {
    if (!searchQuery) return true;
    const q = searchQuery.toLowerCase();
    return (
      (e.personName && e.personName.toLowerCase().includes(q)) ||
      (e.personIdentifier && e.personIdentifier.toLowerCase().includes(q)) ||
      (e.courseCode && e.courseCode.toLowerCase().includes(q)) ||
      (e.humanDeviceId && e.humanDeviceId.toLowerCase().includes(q)) ||
      e.issueType.toLowerCase().includes(q)
    );
  });

  return (
    <div className="flex flex-col min-h-full">
      <Header title="Flagged-Event Review Queue" />

      <div className="flex-1 p-6 space-y-6">
        <OfflineNotice message="Review queue acknowledgments and cryptographic evidence retrieval require an active backend connection." />

        {/* L12 Policy Information Alert */}
        <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 text-xs text-muted-foreground flex items-start gap-3">
          <Shield className="w-4 h-4 text-primary shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-semibold text-foreground">
              Statutory Attendance Immutability Policy (Decision L12)
            </p>
            <p>
              Flagged biometric events can be reviewed and acknowledged with administrative commentary.
              Attendance records cannot be manually altered, created, marked present, or expunged from the system.
            </p>
          </div>
        </div>

        {/* Toolbar */}
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="flex flex-1 items-center gap-3 w-full sm:w-auto">
            <div className="relative flex-1 max-w-sm">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                type="text"
                placeholder="Search student, course, device..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-9 h-9 text-xs"
              />
            </div>

            <div className="w-[210px]">
              <Select value={issueTypeFilter} onValueChange={setIssueTypeFilter}>
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue placeholder="All Issue Types" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Issue Types</SelectItem>
                  <SelectItem value="CLOCK_SKEW_DETECTED">Clock Skew Detected</SelectItem>
                  <SelectItem value="GEOFENCE_VIOLATION">Geofence Violation</SelectItem>
                  <SelectItem value="DUPLICATE_CAPTURE_WINDOW">Duplicate Window</SelectItem>
                  <SelectItem value="UNVERIFIED_HASH_CHAIN">Unverified Hash Chain</SelectItem>
                  <SelectItem value="QUALITY_BELOW_THRESHOLD">Quality Below Threshold</SelectItem>
                  <SelectItem value="OUTBOX_QUARANTINE">Outbox Quarantine</SelectItem>
                  <SelectItem value="DEVICE_MISMATCH">Device Mismatch</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="w-[140px]">
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue placeholder="All Status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Status</SelectItem>
                  <SelectItem value="FLAGGED">Flagged</SelectItem>
                  <SelectItem value="ACKNOWLEDGED">Acknowledged</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <Button
            variant="outline"
            size="sm"
            onClick={loadData}
            disabled={isLoading || isOffline}
            className="gap-1.5 h-9 text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        </div>

        {/* Queue Table */}
        {isLoading ? (
          <PageSkeleton />
        ) : error ? (
          <ErrorState message={error} onRetry={loadData} />
        ) : filteredEvents.length === 0 ? (
          <EmptyState
            title="Review Queue Empty"
            description="No flagged attendance events currently require review."
          />
        ) : (
          <div className="bg-white border border-border rounded-xl shadow-xs overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-border text-muted-foreground font-medium">
                  <tr>
                    <th className="py-3 px-4">Timestamp</th>
                    <th className="py-3 px-4">Subject</th>
                    <th className="py-3 px-4">Session / Course</th>
                    <th className="py-3 px-4">Issue Classification</th>
                    <th className="py-3 px-4">Terminal</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredEvents.map((event) => {
                    const cfg = ISSUE_TYPE_CONFIG[event.issueType] || {
                      label: event.issueType,
                      description: '',
                      variant: 'warning' as const,
                    };

                    return (
                      <tr key={event.id} className="hover:bg-slate-50/50 transition-colors">
                        <td className="py-3.5 px-4 font-mono text-[11px] text-muted-foreground whitespace-nowrap">
                          {formatDateTime(event.timestamp)}
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="font-semibold text-foreground">
                            {event.personName || 'Unknown Person'}
                          </div>
                          <div className="text-[10px] text-muted-foreground font-mono">
                            {event.personIdentifier || event.personId || '—'}
                          </div>
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="font-medium text-foreground">{event.courseCode || 'Course'}</div>
                          <div className="text-[10px] text-muted-foreground">{event.sessionName || event.sessionId}</div>
                        </td>
                        <td className="py-3.5 px-4">
                          <Badge
                            variant={cfg.variant}
                            className="text-[10px] gap-1 font-medium"
                            title={cfg.description}
                          >
                            <ShieldAlert className="w-3 h-3" />
                            {cfg.label}
                          </Badge>
                        </td>
                        <td className="py-3.5 px-4 font-mono text-[11px] text-muted-foreground">
                          {event.humanDeviceId || event.deviceId || '—'}
                        </td>
                        <td className="py-3.5 px-4">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                              event.status === 'ACKNOWLEDGED'
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : 'bg-rose-50 text-rose-700 border border-rose-200'
                            }`}
                          >
                            {event.status === 'ACKNOWLEDGED' ? (
                              <CheckCircle2 className="w-3 h-3" />
                            ) : (
                              <AlertTriangle className="w-3 h-3" />
                            )}
                            {event.status}
                          </span>
                        </td>
                        <td className="py-3.5 px-4 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => setSelectedEvent(event)}
                              className="h-7 text-[11px] px-2 gap-1"
                              title="Inspect biometric & telemetry evidence"
                            >
                              <Eye className="w-3 h-3" />
                              Evidence
                            </Button>

                            {event.status === 'FLAGGED' && (
                              <Button
                                size="sm"
                                onClick={() => {
                                  setAcknowledgingEvent(event);
                                  setAcknowledgmentNotes('');
                                }}
                                disabled={isOffline}
                                className="h-7 text-[11px] px-2 bg-primary text-white"
                              >
                                Acknowledge
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Pagination */}
            <div className="flex items-center justify-between p-3.5 border-t border-border bg-slate-50/50 text-xs">
              <span className="text-muted-foreground">
                Showing {filteredEvents.length} of {total} flagged events
              </span>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  disabled={page <= 1 || isLoading}
                  className="h-7 text-xs px-2.5"
                >
                  Previous
                </Button>
                <span className="font-mono text-[11px] px-2">Page {page}</span>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setPage((p) => p + 1)}
                  disabled={page * limit >= total || isLoading}
                  className="h-7 text-xs px-2.5"
                >
                  Next
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Evidence Modal */}
      <Dialog open={Boolean(selectedEvent)} onOpenChange={(open) => !open && setSelectedEvent(null)}>
        <DialogContent className="sm:max-w-[520px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-sm">
              <ShieldAlert className="w-4 h-4 text-primary" />
              Flagged Event Evidence & Telemetry
            </DialogTitle>
            <DialogDescription className="text-xs">
              Cryptographic verification and sensor telemetry recorded at time of capture.
            </DialogDescription>
          </DialogHeader>

          {selectedEvent && (
            <div className="space-y-4 py-2 text-xs">
              <div className="p-3 bg-slate-50 rounded-lg border border-slate-200 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Issue Classification:</span>
                  <Badge variant="outline" className="font-semibold">
                    {selectedEvent.issueType}
                  </Badge>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Capture Time:</span>
                  <span className="font-mono">{formatDateTime(selectedEvent.timestamp)}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Terminal ID:</span>
                  <span className="font-mono">{selectedEvent.humanDeviceId || selectedEvent.deviceId}</span>
                </div>
              </div>

              {/* Specific Evidence Diagnostics */}
              <div className="space-y-2">
                <span className="font-semibold text-foreground">Sensor Diagnostics</span>
                <div className="grid grid-cols-2 gap-2">
                  {selectedEvent.evidence?.clockSkewMs !== undefined && (
                    <div className="p-2.5 bg-slate-50 rounded border border-slate-200">
                      <span className="text-[10px] text-muted-foreground block">Clock Skew</span>
                      <span className="font-mono font-semibold text-amber-700">
                        {selectedEvent.evidence.clockSkewMs} ms
                      </span>
                    </div>
                  )}

                  {selectedEvent.evidence?.distanceMeters !== undefined && (
                    <div className="p-2.5 bg-slate-50 rounded border border-slate-200">
                      <span className="text-[10px] text-muted-foreground block">Geofence Distance</span>
                      <span className="font-mono font-semibold text-rose-700">
                        {selectedEvent.evidence.distanceMeters}m (Allowed: {selectedEvent.evidence.maxAllowedMeters}m)
                      </span>
                    </div>
                  )}

                  {selectedEvent.evidence?.biometricScore !== undefined && (
                    <div className="p-2.5 bg-slate-50 rounded border border-slate-200">
                      <span className="text-[10px] text-muted-foreground block">Biometric Score</span>
                      <span className="font-mono font-semibold">
                        {selectedEvent.evidence.biometricScore}% (Min: {selectedEvent.evidence.minRequiredScore}%)
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* Existing Acknowledgment Notes */}
              {selectedEvent.status === 'ACKNOWLEDGED' && selectedEvent.notes && (
                <div className="p-3 bg-emerald-50/50 rounded-lg border border-emerald-200 space-y-1">
                  <span className="font-semibold text-emerald-800 flex items-center gap-1.5">
                    <FileCheck className="w-3.5 h-3.5" />
                    Reviewer Acknowledgment
                  </span>
                  <p className="text-[11px] text-emerald-900">{selectedEvent.notes}</p>
                  <p className="text-[10px] text-emerald-700 font-mono mt-1">
                    Acknowledged by {selectedEvent.acknowledgedBy || 'Administrator'} at{' '}
                    {selectedEvent.acknowledgedAt ? formatDateTime(selectedEvent.acknowledgedAt) : '—'}
                  </p>
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Acknowledge Modal */}
      <Dialog
        open={Boolean(acknowledgingEvent)}
        onOpenChange={(open) => !open && setAcknowledgingEvent(null)}
      >
        <DialogContent className="sm:max-w-[460px]">
          <DialogHeader>
            <DialogTitle>Acknowledge Flagged Event</DialogTitle>
            <DialogDescription className="text-xs">
              Record a mandatory administrative review note for this exception. The attendance record remains immutable.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleAcknowledge} className="space-y-4 py-2">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-foreground">
                Review Commentary / Justification * (Min. 3 characters)
              </label>
              <Input
                type="text"
                placeholder="e.g. Verified legitimate lecture attendance via signed register roster."
                required
                minLength={3}
                value={acknowledgmentNotes}
                onChange={(e) => setAcknowledgmentNotes(e.target.value)}
                className="h-9 text-xs"
                disabled={isSubmittingAck}
              />
            </div>

            <DialogFooter className="pt-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setAcknowledgingEvent(null)}
                disabled={isSubmittingAck}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={isSubmittingAck || acknowledgmentNotes.trim().length < 3}
                className="bg-primary text-white"
              >
                {isSubmittingAck ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                    Saving...
                  </>
                ) : (
                  'Record Acknowledgment'
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default ReviewQueuePage;

