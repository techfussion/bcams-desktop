/**
 * BCAMS Desktop — Cryptographic Audit Log Viewer (C2.8)
 *
 * Super Administrator viewer for tamper-evident audit logs with cryptographic
 * hash-chain verification, action/entity filtering, checkpoints, and export.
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
import { formatDate, formatDateTime } from '@/lib/utils';
import {
  ShieldCheck, ShieldAlert, Download, RefreshCw, Search,
  Calendar, CheckCircle2, AlertTriangle, Eye, Lock,
  FileText, Link2, Hash, Database,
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

  // Cryptographic Chain Verification State
  const [isVerifying, setIsVerifying] = useState(false);
  const [verificationResult, setVerificationResult] = useState<VerificationResult | null>(null);

  // Checkpoint State
  const [latestCheckpoint, setLatestCheckpoint] = useState<any>(null);

  // Detail Modal
  const [selectedEntry, setSelectedEntry] = useState<AuditLogEntry | null>(null);

  // Export State
  const [isExporting, setIsExporting] = useState(false);

  // Chain Verification Action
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

  // Export Audit Ledger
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
        title: 'Audit Ledger Exported',
        description: 'Tamper-evident audit log ledger downloaded successfully.',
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
      (e.actorEmail && e.actorEmail.toLowerCase().includes(q)) ||
      (e.actorName && e.actorName.toLowerCase().includes(q)) ||
      e.entityType.toLowerCase().includes(q)
    );
  });

  return (
    <div className="flex flex-col min-h-full">
      <Header title="Audit Log Viewer" />

      <div className="flex-1 p-6 space-y-6">
        <OfflineNotice message="Audit ledger records and chain verification queries require a live backend connection." />

        {/* Chain Integrity & Checkpoint Summary Banner */}
        <div className="bg-slate-900 text-white rounded-xl p-5 border border-slate-800 shadow-md">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2.5">
                <div className="p-1.5 rounded-lg bg-white/10">
                  <Database className="w-4 h-4 text-emerald-400" />
                </div>
                <h3 className="text-sm font-bold tracking-tight">
                  Cryptographic Hash Chain Integrity
                </h3>
                {isVerifying ? (
                  <Badge variant="outline" className="border-white/20 text-white gap-1 text-[10px]">
                    <RefreshCw className="w-3 h-3 animate-spin" /> Verifying...
                  </Badge>
                ) : verificationResult?.verified ? (
                  <Badge className="bg-emerald-500/20 text-emerald-300 border-emerald-500/30 gap-1 text-[10px]">
                    <CheckCircle2 className="w-3 h-3 text-emerald-400" /> Tamper-Evident Chain Verified
                  </Badge>
                ) : (
                  <Badge variant="destructive" className="gap-1 text-[10px]">
                    <AlertTriangle className="w-3 h-3" /> Integrity Compromise / Unverified
                  </Badge>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-x-6 gap-y-1 text-[11px] text-slate-400 font-mono pt-1">
                <div>
                  <span className="text-slate-500">Chain Length:</span>{' '}
                  <span className="text-slate-200">{verificationResult?.chainLength ?? totalEntries} events</span>
                </div>
                <div className="truncate">
                  <span className="text-slate-500">Root Hash:</span>{' '}
                  <span className="text-slate-200">{verificationResult?.rootHash ? `${verificationResult.rootHash.slice(0, 16)}...` : '0x0000...'}</span>
                </div>
                <div className="truncate">
                  <span className="text-slate-500">Latest Checkpoint:</span>{' '}
                  <span className="text-slate-200">
                    {latestCheckpoint?.timestamp ? formatDateTime(latestCheckpoint.timestamp) : 'Genesis'}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <Button
                variant="outline"
                size="sm"
                onClick={runChainVerification}
                disabled={isVerifying || isOffline}
                className="bg-white/5 border-white/10 hover:bg-white/10 text-white text-xs h-8 gap-1.5"
              >
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                Re-Verify Chain
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={handleExport}
                disabled={isExporting || isOffline}
                className="bg-white/5 border-white/10 hover:bg-white/10 text-white text-xs h-8 gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                Export Ledger
              </Button>
            </div>
          </div>
        </div>

        {/* Filters Toolbar */}
        <div className="bg-white p-4 rounded-xl border border-border shadow-xs space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="relative">
              <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                type="text"
                placeholder="Search actor or action..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-8 h-8 text-xs"
              />
            </div>

            <Select value={actionFilter} onValueChange={setActionFilter}>
              <SelectTrigger className="h-8 text-xs">
                <SelectValue placeholder="Action Type" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Actions</SelectItem>
                <SelectItem value="LOGIN">LOGIN</SelectItem>
                <SelectItem value="SESSION_CREATED">SESSION_CREATED</SelectItem>
                <SelectItem value="SESSION_CLOSED">SESSION_CLOSED</SelectItem>
                <SelectItem value="ATTENDANCE_RECORDED">ATTENDANCE_RECORDED</SelectItem>
                <SelectItem value="POLICY_UPDATED">POLICY_UPDATED</SelectItem>
                <SelectItem value="DEVICE_ENROLLED">DEVICE_ENROLLED</SelectItem>
                <SelectItem value="DEVICE_REVOKED">DEVICE_REVOKED</SelectItem>
                <SelectItem value="USER_DEACTIVATED">USER_DEACTIVATED</SelectItem>
              </SelectContent>
            </Select>

            <Select value={entityFilter} onValueChange={setEntityFilter}>
              <SelectTrigger className="h-8 text-xs">
                <SelectValue placeholder="Entity Type" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Entities</SelectItem>
                <SelectItem value="Session">Session</SelectItem>
                <SelectItem value="User">User</SelectItem>
                <SelectItem value="Device">Device</SelectItem>
                <SelectItem value="Policy">Policy</SelectItem>
                <SelectItem value="AttendanceRecord">AttendanceRecord</SelectItem>
              </SelectContent>
            </Select>

            <div className="flex items-center gap-1.5">
              <span className="text-[11px] text-muted-foreground">From:</span>
              <Input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="h-8 text-xs font-mono"
              />
            </div>

            <div className="flex items-center gap-1.5">
              <span className="text-[11px] text-muted-foreground">To:</span>
              <Input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="h-8 text-xs font-mono"
              />
            </div>
          </div>
        </div>

        {/* Ledger Table */}
        {isLoading ? (
          <PageSkeleton />
        ) : error ? (
          <ErrorState message={error} onRetry={loadData} />
        ) : filteredEntries.length === 0 ? (
          <EmptyState
            title="No Audit Records"
            description="No audit logs matched the specified filter criteria and time window."
          />
        ) : (
          <div className="bg-white border border-border rounded-xl shadow-xs overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-border text-muted-foreground font-medium">
                  <tr>
                    <th className="py-3 px-4">Timestamp</th>
                    <th className="py-3 px-4">Action</th>
                    <th className="py-3 px-4">Actor</th>
                    <th className="py-3 px-4">Entity</th>
                    <th className="py-3 px-4">Hash Verification</th>
                    <th className="py-3 px-4 text-right">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredEntries.map((entry) => (
                    <tr key={entry.id} className="hover:bg-slate-50/50 transition-colors">
                      <td className="py-3 px-4 font-mono text-[11px] text-muted-foreground whitespace-nowrap">
                        {formatDateTime(entry.timestamp)}
                      </td>
                      <td className="py-3 px-4">
                        <Badge variant="outline" className="font-mono text-[10px]">
                          {entry.action}
                        </Badge>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-medium text-foreground">{entry.actorName || entry.actorEmail || entry.actorId}</div>
                        {entry.ipAddress && (
                          <div className="text-[10px] text-muted-foreground font-mono">{entry.ipAddress}</div>
                        )}
                      </td>
                      <td className="py-3 px-4 font-mono text-[11px] text-muted-foreground">
                        {entry.entityType} {entry.entityId ? `(#${entry.entityId.slice(0, 8)})` : ''}
                      </td>
                      <td className="py-3 px-4 font-mono text-[10px] text-slate-500">
                        {entry.currentHash ? (
                          <div className="flex items-center gap-1.5" title={`Hash: ${entry.currentHash}`}>
                            <Link2 className="w-3 h-3 text-emerald-500 shrink-0" />
                            <span className="truncate max-w-[120px]">{entry.currentHash.slice(0, 16)}...</span>
                          </div>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setSelectedEntry(entry)}
                          className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground"
                          title="Inspect raw event payload"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Pagination Controls */}
            <div className="flex items-center justify-between p-3.5 border-t border-border bg-slate-50/50 text-xs">
              <span className="text-muted-foreground">
                Showing {filteredEntries.length} of {totalEntries} events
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
                  disabled={page * limit >= totalEntries || isLoading}
                  className="h-7 text-xs px-2.5"
                >
                  Next
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Raw Payload Detail Modal */}
      <Dialog open={Boolean(selectedEntry)} onOpenChange={(open) => !open && setSelectedEntry(null)}>
        <DialogContent className="sm:max-w-[560px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-sm">
              <FileText className="w-4 h-4 text-primary" />
              Audit Log Event Detail
            </DialogTitle>
            <DialogDescription className="text-xs font-mono">
              Event ID: {selectedEntry?.id}
            </DialogDescription>
          </DialogHeader>

          {selectedEntry && (
            <div className="space-y-4 py-2 text-xs">
              <div className="grid grid-cols-2 gap-2 p-3 bg-slate-50 rounded-lg border border-slate-200">
                <div>
                  <span className="text-muted-foreground block text-[10px]">Action</span>
                  <span className="font-semibold font-mono">{selectedEntry.action}</span>
                </div>
                <div>
                  <span className="text-muted-foreground block text-[10px]">Timestamp</span>
                  <span className="font-mono">{formatDateTime(selectedEntry.timestamp)}</span>
                </div>
                <div>
                  <span className="text-muted-foreground block text-[10px]">Actor</span>
                  <span>{selectedEntry.actorEmail || selectedEntry.actorId}</span>
                </div>
                <div>
                  <span className="text-muted-foreground block text-[10px]">Entity</span>
                  <span className="font-mono">{selectedEntry.entityType} ({selectedEntry.entityId || 'N/A'})</span>
                </div>
              </div>

              {selectedEntry.currentHash && (
                <div className="space-y-1">
                  <span className="text-[11px] font-semibold text-foreground flex items-center gap-1">
                    <Hash className="w-3 h-3 text-emerald-600" />
                    Cryptographic Hash Fingerprint
                  </span>
                  <pre className="p-2.5 bg-slate-900 text-emerald-400 font-mono text-[10px] rounded-lg overflow-x-auto select-all">
                    {`Current Hash:  ${selectedEntry.currentHash}\nPrevious Hash: ${selectedEntry.previousHash || '0x0000000000000000000000000000000000000000000000000000000000000000'}`}
                  </pre>
                </div>
              )}

              <div className="space-y-1">
                <span className="text-[11px] font-semibold text-foreground">Event Payload</span>
                <pre className="p-3 bg-slate-900 text-slate-100 font-mono text-[10px] rounded-lg max-h-56 overflow-auto">
                  {JSON.stringify(selectedEntry.payload || {}, null, 2)}
                </pre>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default AuditViewerPage;

