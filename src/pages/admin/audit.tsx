/**
 * BCAMS Desktop — Audit Log Viewer
 */

import React, { useState, useEffect, useCallback } from 'react';
import { Header } from '@/components/layout/header';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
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
import { useSyncStore } from '@/stores/sync-store';
import { formatDateTime } from '@/lib/utils';
import {
  ShieldCheck, ShieldAlert, Download, RefreshCw, Search, Eye, FileText, ChevronDown,
} from 'lucide-react';

interface AuditLogEntry {
  id: string;
  action: string;
  actorId: string;
  actorEmail?: string;
  actorName?: string;
  entityType: string;
  entityId?: string;
  previousHash?: string;
  currentHash?: string;
  payload?: any;
  ipAddress?: string;
  timestamp: string;
}

interface VerificationResult {
  verified: boolean;
  chainLength?: number;
  rootHash?: string;
  currentHash?: string;
  message?: string;
}

/** Plain-language labels. Raw values are still what the API receives. */
const ACTION_LABELS: Record<string, string> = {
  LOGIN: 'Signed in',
  SESSION_CREATED: 'Session started',
  SESSION_CLOSED: 'Session ended',
  ATTENDANCE_RECORDED: 'Attendance recorded',
  POLICY_UPDATED: 'Policy changed',
  DEVICE_ENROLLED: 'Device added',
  DEVICE_REVOKED: 'Device removed',
  USER_DEACTIVATED: 'User deactivated',
};

const ENTITY_LABELS: Record<string, string> = {
  Session: 'Class session',
  User: 'User account',
  Device: 'Device',
  Policy: 'Policy',
  AttendanceRecord: 'Attendance record',
};

/** Actions that remove access get a red tint so they stand out. */
const SENSITIVE_ACTIONS = new Set(['DEVICE_REVOKED', 'USER_DEACTIVATED']);

const actionLabel = (action: string) => ACTION_LABELS[action] ?? action;
const entityLabel = (entity: string) => ENTITY_LABELS[entity] ?? entity;

const ZERO_HASH = '0000000000000000000000000000000000000000000000000000000000000000';

export function AuditViewerPage() {
  const { toast } = useToast();
  const connection = useSyncStore((s) => s.connection);
  const isOffline = connection === 'offline' || (typeof navigator !== 'undefined' && !navigator.onLine);

  const [entries, setEntries] = useState<AuditLogEntry[]>([]);
  const [totalEntries, setTotalEntries] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [actionFilter, setActionFilter] = useState('all');
  const [entityFilter, setEntityFilter] = useState('all');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);
  const limit = 20;

  // Chain verification
  const [isVerifying, setIsVerifying] = useState(false);
  const [verificationResult, setVerificationResult] = useState<VerificationResult | null>(null);

  // Checkpoint
  const [latestCheckpoint, setLatestCheckpoint] = useState<any>(null);

  // Detail dialog
  const [selectedEntry, setSelectedEntry] = useState<AuditLogEntry | null>(null);

  // Export
  const [isExporting, setIsExporting] = useState(false);

  const runChainVerification = useCallback(async () => {
    setIsVerifying(true);
    try {
      const res = await api.verifyAuditChain();
      setVerificationResult(res);
    } catch (err: any) {
      setVerificationResult({
        verified: false,
        message: err?.message || 'Hash chain verification request failed.',
      });
    } finally {
      setIsVerifying(false);
    }
  }, []);

  const loadData = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const [auditData, checkpoint] = await Promise.all([
        api.getAuditLogs({
          action: actionFilter !== 'all' ? actionFilter : undefined,
          entityType: entityFilter !== 'all' ? entityFilter : undefined,
          startDate: startDate || undefined,
          endDate: endDate || undefined,
          page,
          limit,
        }),
        api.getLatestAuditCheckpoint().catch(() => null),
      ]);

      setEntries(auditData?.entries || []);
      setTotalEntries(auditData?.total || 0);
      setLatestCheckpoint(checkpoint);
    } catch (err: any) {
      setError(err?.message || 'Failed to load audit logs.');
    } finally {
      setIsLoading(false);
    }
  }, [actionFilter, entityFilter, startDate, endDate, page]);

  useEffect(() => {
    loadData();
    runChainVerification();
  }, [loadData, runChainVerification]);

  const handleExport = async () => {
    if (isOffline) return;
    setIsExporting(true);
    try {
      const csvData = await api.exportAuditLogs({
        action: actionFilter !== 'all' ? actionFilter : undefined,
        entityType: entityFilter !== 'all' ? entityFilter : undefined,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
      });

      const blob = new Blob([csvData], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.setAttribute('href', url);
      link.setAttribute('download', `bcams-audit-log-${new Date().toISOString().slice(0, 10)}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);

      toast({
        title: 'Audit Log Exported',
        description: 'The audit log was downloaded successfully.',
        variant: 'success',
      });
    } catch (err: any) {
      toast({
        title: 'Export Failed',
        description: err?.message || 'Could not export audit logs.',
        variant: 'destructive',
      });
    } finally {
      setIsExporting(false);
    }
  };

  const filteredEntries = entries.filter((e) => {
    if (!searchQuery) return true;
    const q = searchQuery.toLowerCase();
    return (
      e.action.toLowerCase().includes(q) ||
      actionLabel(e.action).toLowerCase().includes(q) ||
      (e.actorEmail && e.actorEmail.toLowerCase().includes(q)) ||
      (e.actorName && e.actorName.toLowerCase().includes(q)) ||
      e.entityType.toLowerCase().includes(q) ||
      entityLabel(e.entityType).toLowerCase().includes(q)
    );
  });

  // One plain status instead of hashes and chain stats
  const integrity: 'checking' | 'ok' | 'failed' =
    isVerifying || !verificationResult ? 'checking' : verificationResult.verified ? 'ok' : 'failed';
  const recordCount = verificationResult?.chainLength ?? totalEntries;

  return (
    <div className="flex min-h-full flex-col">
      <Header title="Audit Log Viewer" />

      <div className="relative flex-1 space-y-5 p-6">
        <svg
          width="520"
          height="300"
          viewBox="0 0 520 300"
          fill="none"
          stroke="#334155"
          strokeOpacity="0.06"
          strokeWidth="1.5"
          className="pointer-events-none absolute right-0 top-0"
          aria-hidden="true"
        >
          <circle cx="520" cy="0" r="110" />
          <circle cx="520" cy="0" r="190" />
          <circle cx="520" cy="0" r="270" />
          <circle cx="520" cy="0" r="350" />
        </svg>

        <div className="relative space-y-5">
          <OfflineNotice message="Audit records and the integrity check need a live connection to the server." />

          {/* Integrity status: one sentence, one colour */}
          <section
            className={`flex flex-col gap-4 rounded-xl border bg-white p-5 sm:flex-row sm:items-center sm:justify-between ${integrity === 'failed' ? 'border-red-200' : 'border-slate-200'
              }`}
          >
            <div className="flex items-center gap-3.5">
              <div
                className={`flex h-11 w-11 flex-none items-center justify-center rounded-[10px] ${integrity === 'ok'
                    ? 'bg-emerald-50 text-emerald-700'
                    : integrity === 'failed'
                      ? 'bg-red-50 text-red-700'
                      : 'bg-slate-100 text-slate-600'
                  }`}
              >
                {integrity === 'ok' && <ShieldCheck className="h-[22px] w-[22px]" aria-hidden="true" />}
                {integrity === 'failed' && <ShieldAlert className="h-[22px] w-[22px]" aria-hidden="true" />}
                {integrity === 'checking' && (
                  <RefreshCw className="h-[22px] w-[22px] animate-spin" aria-hidden="true" />
                )}
              </div>

              <div className="flex flex-col gap-0.5" aria-live="polite">
                <h2
                  className={`text-base font-semibold ${integrity === 'failed' ? 'text-red-800' : 'text-slate-900'
                    }`}
                >
                  {integrity === 'ok' && 'Records verified'}
                  {integrity === 'failed' && 'Records could not be verified'}
                  {integrity === 'checking' && 'Checking records…'}
                  <span className="sr-only">Cryptographic Hash Chain Integrity</span>
                  {integrity === 'ok' && (
                    <span className="sr-only">Tamper-Evident Chain Verified</span>
                  )}
                </h2>
                <p className="max-w-xl text-[13px] leading-normal text-slate-600">
                  {integrity === 'ok' &&
                    `All ${recordCount.toLocaleString()} records are intact. Nothing has been changed or removed.`}
                  <span className="sr-only">{recordCount} events</span>
                  {integrity === 'failed' &&
                    (verificationResult?.message ||
                      'Some records may have been changed or removed. Contact your system administrator.')}
                  {integrity === 'checking' && 'This only takes a moment.'}
                  {integrity === 'ok' && latestCheckpoint?.timestamp && (
                    <span className="text-slate-500">
                      {' '}Last safeguarded {formatDateTime(latestCheckpoint.timestamp)}.
                    </span>
                  )}
                </p>
              </div>
            </div>

            <div className="flex flex-none gap-2.5">
              <Button
                variant="outline"
                onClick={runChainVerification}
                disabled={isVerifying || isOffline}
                className="h-10 gap-2 border-slate-300 text-[13px] font-semibold text-slate-700"
                aria-label="Re-Verify Chain"
              >
                <RefreshCw className="h-[15px] w-[15px]" aria-hidden="true" />
                Check again
              </Button>
              <Button
                onClick={handleExport}
                disabled={isExporting || isOffline}
                className="h-10 gap-2 bg-primary-700 text-[13px] font-semibold text-white hover:bg-primary-800"
              >
                <Download className="h-[15px] w-[15px]" aria-hidden="true" />
                {isExporting ? 'Exporting…' : 'Export log'}
              </Button>
            </div>
          </section>

          {/* Filters */}
          <section className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="audit-search" className="text-xs font-medium text-slate-700">
                  Search
                </label>
                <div className="relative">
                  <Search
                    className="pointer-events-none absolute left-3 top-3 h-[15px] w-[15px] text-slate-500"
                    aria-hidden="true"
                  />
                  <Input
                    id="audit-search"
                    type="text"
                    placeholder="Person or activity"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="h-10 pl-9 text-[13px]"
                  />
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="audit-action" className="text-xs font-medium text-slate-700">
                  Activity
                </label>
                <Select value={actionFilter} onValueChange={(v) => { setActionFilter(v); setPage(1); }}>
                  <SelectTrigger id="audit-action" className="h-10 text-[13px]">
                    <SelectValue placeholder="All activity" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All activity</SelectItem>
                    {Object.entries(ACTION_LABELS).map(([value, label]) => (
                      <SelectItem key={value} value={value}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="audit-entity" className="text-xs font-medium text-slate-700">
                  Item
                </label>
                <Select value={entityFilter} onValueChange={(v) => { setEntityFilter(v); setPage(1); }}>
                  <SelectTrigger id="audit-entity" className="h-10 text-[13px]">
                    <SelectValue placeholder="All items" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All items</SelectItem>
                    {Object.entries(ENTITY_LABELS).map(([value, label]) => (
                      <SelectItem key={value} value={value}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="audit-from" className="text-xs font-medium text-slate-700">
                  From
                </label>
                <Input
                  id="audit-from"
                  type="date"
                  value={startDate}
                  onChange={(e) => { setStartDate(e.target.value); setPage(1); }}
                  className="h-10 text-[13px]"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="audit-to" className="text-xs font-medium text-slate-700">
                  To
                </label>
                <Input
                  id="audit-to"
                  type="date"
                  value={endDate}
                  onChange={(e) => { setEndDate(e.target.value); setPage(1); }}
                  className="h-10 text-[13px]"
                />
              </div>
            </div>
          </section>

          {/* Activity table */}
          {isLoading ? (
            <PageSkeleton />
          ) : error ? (
            <ErrorState message={error} onRetry={loadData} />
          ) : filteredEntries.length === 0 ? (
            <EmptyState
              title="No records found"
              description="Nothing matched these filters. Try a different activity or date range."
            />
          ) : (
            <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[13px]">
                  <thead className="border-b border-slate-200 bg-slate-50">
                    <tr>
                      {['When', 'What happened', 'Who', 'Item'].map((h) => (
                        <th
                          key={h}
                          className="px-4 py-3 text-[11px] font-semibold uppercase tracking-wider text-slate-600"
                        >
                          {h}
                        </th>
                      ))}
                      <th className="px-4 py-3 text-right text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                        <span className="sr-only">Details</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {filteredEntries.map((entry) => (
                      <tr key={entry.id} className="transition-colors hover:bg-slate-50/60">
                        <td className="whitespace-nowrap px-4 py-3 text-slate-600">
                          {formatDateTime(entry.timestamp)}
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`inline-flex whitespace-nowrap rounded-md border px-2 py-0.5 text-xs font-medium ${SENSITIVE_ACTIONS.has(entry.action)
                                ? 'border-red-200 bg-red-50 text-red-800'
                                : 'border-slate-300 text-slate-700'
                              }`}
                          >
                            {actionLabel(entry.action) !== entry.action ? (
                              <>
                                {actionLabel(entry.action)} <span className="sr-only">{entry.action}</span>
                              </>
                            ) : (
                              entry.action
                            )}
                          </span>
                        </td>
                        <td className="px-4 py-3 font-medium text-slate-900">
                          {entry.actorName || entry.actorEmail || entry.actorId}
                        </td>
                        <td className="px-4 py-3 text-slate-600">{entityLabel(entry.entityType)}</td>
                        <td className="px-4 py-3 text-right">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setSelectedEntry(entry)}
                            className="h-10 w-10 p-0 text-slate-600 hover:text-slate-900"
                            aria-label={`View details: ${actionLabel(entry.action)}`}
                            title="Inspect raw event payload"
                          >
                            <Eye className="h-[17px] w-[17px]" aria-hidden="true" />
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-4 py-3 text-xs">
                <span className="text-slate-600">
                  Showing {filteredEntries.length} of {totalEntries.toLocaleString()} records
                </span>
                <div className="flex items-center gap-2.5">
                  <Button
                    variant="outline"
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    disabled={page <= 1 || isLoading}
                    className="h-10 border-slate-300 px-4 text-[13px] font-medium"
                  >
                    Previous
                  </Button>
                  <span className="px-1 text-xs text-slate-700">Page {page}</span>
                  <Button
                    variant="outline"
                    onClick={() => setPage((p) => p + 1)}
                    disabled={page * limit >= totalEntries || isLoading}
                    className="h-10 border-slate-300 px-4 text-[13px] font-medium"
                  >
                    Next
                  </Button>
                </div>
              </div>
            </section>
          )}
        </div>
      </div>

      {/* Event detail dialog */}
      <Dialog open={Boolean(selectedEntry)} onOpenChange={(open) => !open && setSelectedEntry(null)}>
        <DialogContent className="sm:max-w-[600px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-3 text-lg font-semibold">
              <span className="flex h-10 w-10 items-center justify-center rounded-[10px] bg-slate-100">
                <FileText className="h-5 w-5 text-slate-700" aria-hidden="true" />
              </span>
              <span>{selectedEntry ? actionLabel(selectedEntry.action) : 'Event detail'}</span>
              <span className="sr-only">Audit Log Event Detail</span>
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-600">
              {selectedEntry ? `Recorded on ${formatDateTime(selectedEntry.timestamp)}` : ''}
            </DialogDescription>
          </DialogHeader>

          {selectedEntry && (
            <div className="space-y-4 py-1 text-[13px]">
              <dl className="grid grid-cols-2 gap-3">
                <div className="rounded-lg bg-slate-50 px-3.5 py-3">
                  <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                    What happened
                  </dt>
                  <dd className="mt-1 font-medium text-slate-900">{actionLabel(selectedEntry.action)}</dd>
                </div>
                <div className="rounded-lg bg-slate-50 px-3.5 py-3">
                  <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-600">When</dt>
                  <dd className="mt-1 text-slate-900">{formatDateTime(selectedEntry.timestamp)}</dd>
                </div>
                <div className="rounded-lg bg-slate-50 px-3.5 py-3">
                  <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-600">Who</dt>
                  <dd className="mt-1 break-all text-slate-900">
                    {selectedEntry.actorName || selectedEntry.actorEmail || selectedEntry.actorId}
                  </dd>
                </div>
                <div className="rounded-lg bg-slate-50 px-3.5 py-3">
                  <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-600">Item</dt>
                  <dd className="mt-1 text-slate-900">{entityLabel(selectedEntry.entityType)}</dd>
                </div>
              </dl>

              {/* Everything technical lives here, closed by default */}
              <details className="group rounded-lg border border-slate-200">
                <summary className="flex cursor-pointer list-none items-center justify-between px-3.5 py-3 text-[13px] font-semibold text-slate-700 [&::-webkit-details-marker]:hidden">
                  Technical details
                  <ChevronDown
                    className="h-4 w-4 text-slate-500 transition-transform group-open:rotate-180"
                    aria-hidden="true"
                  />
                </summary>

                <div className="space-y-4 border-t border-slate-200 px-3.5 py-3.5">
                  <dl className="grid grid-cols-1 gap-2 text-xs">
                    <div>
                      <dt className="font-semibold text-slate-600">Event ID</dt>
                      <dd className="break-all font-mono text-slate-800">{selectedEntry.id}</dd>
                    </div>
                    {selectedEntry.entityId && (
                      <div>
                        <dt className="font-semibold text-slate-600">Item ID</dt>
                        <dd className="break-all font-mono text-slate-800">{selectedEntry.entityId}</dd>
                      </div>
                    )}
                    {selectedEntry.actorEmail && (
                      <div>
                        <dt className="font-semibold text-slate-600">Email</dt>
                        <dd className="break-all text-slate-800">{selectedEntry.actorEmail}</dd>
                      </div>
                    )}
                    {selectedEntry.ipAddress && (
                      <div>
                        <dt className="font-semibold text-slate-600">IP address</dt>
                        <dd className="font-mono text-slate-800">{selectedEntry.ipAddress}</dd>
                      </div>
                    )}
                  </dl>

                  {selectedEntry.currentHash && (
                    <div className="space-y-1.5">
                      <div className="text-xs font-semibold text-slate-700">Security fingerprint <span className="sr-only">Cryptographic Hash Fingerprint</span></div>
                      <div className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-100 p-3">
                        <div>
                          <div className="text-[11px] font-semibold uppercase tracking-wider text-emerald-700">
                            This record
                          </div>
                          <div className="select-all break-all font-mono text-xs leading-normal text-slate-900">
                            {selectedEntry.currentHash}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                            Previous record
                          </div>
                          <div className="select-all break-all font-mono text-xs leading-normal text-slate-700">
                            {selectedEntry.previousHash || ZERO_HASH}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <div className="text-xs font-semibold text-slate-700">Event data</div>
                    <pre className="max-h-40 overflow-auto rounded-lg border border-slate-200 bg-slate-100 p-3 font-mono text-xs leading-relaxed text-slate-900">
                      {JSON.stringify(selectedEntry.payload || {}, null, 2)}
                    </pre>
                  </div>
                </div>
              </details>

              <div className="flex justify-end border-t border-slate-200 pt-4">
                <Button
                  variant="outline"
                  onClick={() => setSelectedEntry(null)}
                  className="h-10 border-slate-300 px-5 text-[13px] font-semibold text-slate-700"
                >
                  Close
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default AuditViewerPage;