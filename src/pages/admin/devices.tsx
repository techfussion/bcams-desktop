/**
 * BCAMS Desktop — Device Fleet Console (C2.8)
 *
 * Super Administrator console for edge device fleet management, enrollment code
 * generation, approval, suspension, telemetry inspection, and step-up protected revocation.
 */

import React, { useState, useEffect, useCallback } from 'react';
import { Header } from '@/components/layout/header';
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
import { StepUpModal } from '@/components/auth/step-up-modal';
import { OfflineNotice } from '@/components/common/offline-notice';
import { PageSkeleton, ErrorState, EmptyState } from '@/components/common/empty-error-states';
import { api } from '@/api';
import { useToast } from '@/hooks';
import { useSyncStore } from '@/stores/sync-store';
import { formatDateTime } from '@/lib/utils';
import {
  Laptop, Monitor, Plus, RefreshCw, Search,
  CheckCircle2, AlertTriangle, PowerOff, Copy, Check,
  Fingerprint, Clock, Loader2,
} from 'lucide-react';

interface DeviceRecord {
  id: string;
  humanDeviceId: string;
  deviceRole: 'WORKSTATION' | 'GATE_TERMINAL' | 'MOBILE_CAPTURE';
  assignedLocation?: string;
  scannerSerial?: string;
  appVersion?: string;
  lastHeartbeat?: string;
  status: 'ENROLLED' | 'PENDING' | 'SUSPENDED' | 'REVOKED';
  publicKeyFingerprint?: string;
  createdAt?: string;
}

export function DeviceConsolePage() {
  const { toast } = useToast();
  const connection = useSyncStore((s) => s.connection);
  const isOffline = connection === 'offline' || (typeof navigator !== 'undefined' && !navigator.onLine);

  const [devices, setDevices] = useState<DeviceRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');

  // Enrollment Code Generation Modal
  const [isEnrollModalOpen, setIsEnrollModalOpen] = useState(false);
  const [enrollRole, setEnrollRole] = useState<'WORKSTATION' | 'GATE_TERMINAL' | 'MOBILE_CAPTURE'>('WORKSTATION');
  const [enrollLocation, setEnrollLocation] = useState('');
  const [enrollScannerSerial, setEnrollScannerSerial] = useState('');
  const [isGeneratingCode, setIsGeneratingCode] = useState(false);
  const [generatedCode, setGeneratedCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  // In flight action tracker
  const [activeActionId, setActiveActionId] = useState<string | null>(null);

  // Gate Exit PIN Configuration Modal on Approval
  const [gatePinModalOpen, setGatePinModalOpen] = useState(false);
  const [deviceForPinApproval, setDeviceForPinApproval] = useState<DeviceRecord | null>(null);
  const [gateExitPin, setGateExitPin] = useState('');
  const [gatePinError, setGatePinError] = useState<string | null>(null);

  // Step-Up Modal for Critical Revocation
  const [stepUpOpen, setStepUpOpen] = useState(false);
  const [deviceToRevoke, setDeviceToRevoke] = useState<DeviceRecord | null>(null);

  const loadData = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const data = await api.getAdminDevices();
      setDevices(data || []);
    } catch (err: any) {
      setError(err?.message || 'Failed to load device fleet list from central server.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Generate Enrollment Code
  const handleGenerateCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isOffline) return;
    setIsGeneratingCode(true);
    try {
      const res = await api.createDeviceEnrollmentCode({
        role: enrollRole,
        assignedLocation: enrollLocation.trim() || undefined,
        scannerSerial: enrollScannerSerial.trim() || undefined,
      });
      setGeneratedCode({
        code: res.enrollmentCode,
        expiresAt: res.expiresAt,
      });
      toast({
        title: 'Enrollment Code Generated',
        description: 'Code active for device onboarding.',
        variant: 'success',
      });
    } catch (err: any) {
      toast({
        title: 'Generation Failed',
        description: err?.message || 'Failed to generate enrollment code.',
        variant: 'destructive',
      });
    } finally {
      setIsGeneratingCode(false);
    }
  };

  const copyCodeToClipboard = () => {
    if (!generatedCode) return;
    navigator.clipboard.writeText(generatedCode.code);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 2000);
  };

  // Device Lifecycle Actions
  const handleApprove = async (device: DeviceRecord) => {
    if (isOffline) return;
    if (device.deviceRole === 'GATE_TERMINAL') {
      setDeviceForPinApproval(device);
      setGateExitPin('');
      setGatePinError(null);
      setGatePinModalOpen(true);
      return;
    }
    await executeApprove(device);
  };

  const executeApprove = async (device: DeviceRecord, exitPin?: string) => {
    setActiveActionId(device.id);
    try {
      await api.approveDevice(device.id, exitPin ? { exitPin } : undefined);
      toast({
        title: 'Device Approved',
        description: `${device.humanDeviceId} is now authorized for attendance operations.`,
        variant: 'success',
      });
      setGatePinModalOpen(false);
      setDeviceForPinApproval(null);
      await loadData();
    } catch (err: any) {
      toast({
        title: 'Approval Failed',
        description: err?.message || 'Failed to approve device.',
        variant: 'destructive',
      });
    } finally {
      setActiveActionId(null);
    }
  };

  const handleSuspend = async (device: DeviceRecord) => {
    if (isOffline) return;
    setActiveActionId(device.id);
    try {
      await api.suspendDevice(device.id, 'Administrative suspension');
      toast({
        title: 'Device Suspended',
        description: `${device.humanDeviceId} access temporarily halted.`,
        variant: 'warning',
      });
      await loadData();
    } catch (err: any) {
      toast({
        title: 'Suspension Failed',
        description: err?.message || 'Failed to suspend device.',
        variant: 'destructive',
      });
    } finally {
      setActiveActionId(null);
    }
  };

  // Critical Action: Revocation with Step-Up
  const initiateRevoke = (device: DeviceRecord) => {
    if (isOffline) return;
    setDeviceToRevoke(device);
    setStepUpOpen(true);
  };

  const handleRevokeConfirmed = async () => {
    if (!deviceToRevoke) return;
    setStepUpOpen(false);
    const target = deviceToRevoke;
    setDeviceToRevoke(null);
    setActiveActionId(target.id);

    try {
      await api.revokeDevice(target.id, 'Super Admin Revocation');
      toast({
        title: 'Device Cryptographically Revoked',
        description: `${target.humanDeviceId} public key and credentials permanently invalidated.`,
        variant: 'success',
      });
      await loadData();
    } catch (err: any) {
      toast({
        title: 'Revocation Failed',
        description: err?.message || 'Failed to revoke device.',
        variant: 'destructive',
      });
    } finally {
      setActiveActionId(null);
    }
  };

  const filteredDevices = devices.filter((d) => {
    const q = searchQuery.toLowerCase();
    const matchQuery =
      d.humanDeviceId.toLowerCase().includes(q) ||
      (d.assignedLocation && d.assignedLocation.toLowerCase().includes(q)) ||
      (d.scannerSerial && d.scannerSerial.toLowerCase().includes(q));
    const matchRole = roleFilter === 'all' || d.deviceRole === roleFilter;
    const matchStatus = statusFilter === 'all' || d.status === statusFilter;
    return matchQuery && matchRole && matchStatus;
  });

  return (
    <div className="flex flex-col min-h-full">
      <Header title="Device Console" />

      <div className="flex-1 p-6 space-y-6">
        <OfflineNotice message="Device approvals, enrollment codes, and revocation operations require a live backend connection." />

        {/* Toolbar */}
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="flex flex-1 items-center gap-3 w-full sm:w-auto">
            <div className="relative flex-1 max-w-sm">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                type="text"
                placeholder="Search identifier, location, scanner..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-9 h-9 text-xs"
              />
            </div>
            <div className="w-[150px]">
              <Select value={roleFilter} onValueChange={setRoleFilter}>
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue placeholder="All Roles" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Roles</SelectItem>
                  <SelectItem value="WORKSTATION">Workstation</SelectItem>
                  <SelectItem value="GATE_TERMINAL">Gate Terminal</SelectItem>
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
                  <SelectItem value="ENROLLED">Enrolled</SelectItem>
                  <SelectItem value="PENDING">Pending</SelectItem>
                  <SelectItem value="SUSPENDED">Suspended</SelectItem>
                  <SelectItem value="REVOKED">Revoked</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="flex items-center gap-2">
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
            <Button
              size="sm"
              onClick={() => {
                setGeneratedCode(null);
                setIsEnrollModalOpen(true);
              }}
              disabled={isOffline}
              className="gap-1.5 h-9 text-xs bg-primary text-white"
            >
              <Plus className="h-3.5 w-3.5" />
              Generate Enrollment Code
            </Button>
          </div>
        </div>

        {/* Device Grid / Table */}
        {isLoading ? (
          <PageSkeleton />
        ) : error ? (
          <ErrorState message={error} onRetry={loadData} />
        ) : filteredDevices.length === 0 ? (
          <EmptyState
            title="No Devices Found"
            description={
              searchQuery || roleFilter !== 'all' || statusFilter !== 'all'
                ? 'No edge devices match the selected filters.'
                : 'No registered edge devices in fleet. Generate an enrollment code to enroll a device.'
            }
          />
        ) : (
          <div className="bg-white border border-border rounded-xl shadow-xs overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-border text-muted-foreground font-medium">
                  <tr>
                    <th className="py-3 px-4">Device Identifier</th>
                    <th className="py-3 px-4">Role</th>
                    <th className="py-3 px-4">Location</th>
                    <th className="py-3 px-4">Scanner Serial</th>
                    <th className="py-3 px-4">App Version</th>
                    <th className="py-3 px-4">Last Heartbeat</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredDevices.map((device) => {
                    const isActing = activeActionId === device.id;
                    return (
                      <tr key={device.id} className="hover:bg-slate-50/50 transition-colors">
                        <td className="py-3.5 px-4">
                          <div className="font-semibold text-foreground flex items-center gap-2">
                            {device.deviceRole === 'GATE_TERMINAL' ? (
                              <Monitor className="w-3.5 h-3.5 text-primary" />
                            ) : (
                              <Laptop className="w-3.5 h-3.5 text-primary" />
                            )}
                            {device.humanDeviceId}
                          </div>
                          {device.publicKeyFingerprint && (
                            <div className="text-[10px] text-muted-foreground font-mono mt-0.5">
                              {device.publicKeyFingerprint.slice(0, 16)}...
                            </div>
                          )}
                        </td>
                        <td className="py-3.5 px-4">
                          <Badge variant="outline" className="text-[10px] font-mono">
                            {device.deviceRole}
                          </Badge>
                        </td>
                        <td className="py-3.5 px-4 text-muted-foreground">
                          {device.assignedLocation || 'Unassigned'}
                        </td>
                        <td className="py-3.5 px-4 font-mono text-[11px] text-muted-foreground">
                          {device.scannerSerial ? (
                            <span className="flex items-center gap-1">
                              <Fingerprint className="w-3 h-3 text-slate-400" />
                              {device.scannerSerial}
                            </span>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="py-3.5 px-4 font-mono text-[11px] text-muted-foreground">
                          v{device.appVersion || '1.0.0'}
                        </td>
                        <td className="py-3.5 px-4 font-mono text-[11px] text-muted-foreground whitespace-nowrap">
                          {device.lastHeartbeat ? formatDateTime(device.lastHeartbeat) : 'Never'}
                        </td>
                        <td className="py-3.5 px-4">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                              device.status === 'ENROLLED'
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : device.status === 'PENDING'
                                ? 'bg-amber-50 text-amber-700 border border-amber-200'
                                : device.status === 'SUSPENDED'
                                ? 'bg-amber-100 text-amber-800 border border-amber-300'
                                : 'bg-rose-50 text-rose-700 border border-rose-200'
                            }`}
                          >
                            {device.status === 'ENROLLED' && <CheckCircle2 className="w-3 h-3" />}
                            {device.status === 'PENDING' && <AlertTriangle className="w-3 h-3" />}
                            {device.status === 'SUSPENDED' && <Clock className="w-3 h-3" />}
                            {device.status === 'REVOKED' && <PowerOff className="w-3 h-3" />}
                            {device.status}
                          </span>
                        </td>
                        <td className="py-3.5 px-4 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            {device.status === 'PENDING' && (
                              <Button
                                size="sm"
                                onClick={() => handleApprove(device)}
                                disabled={isActing || isOffline}
                                className="h-7 text-[11px] px-2 bg-emerald-600 hover:bg-emerald-700 text-white"
                              >
                                {isActing ? <Loader2 className="w-3 h-3 animate-spin" /> : 'Approve'}
                              </Button>
                            )}
                            {device.status === 'ENROLLED' && (
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => handleSuspend(device)}
                                disabled={isActing || isOffline}
                                className="h-7 text-[11px] px-2"
                              >
                                {isActing ? <Loader2 className="w-3 h-3 animate-spin" /> : 'Suspend'}
                              </Button>
                            )}
                            {device.status !== 'REVOKED' && (
                              <Button
                                variant="destructive"
                                size="sm"
                                onClick={() => initiateRevoke(device)}
                                disabled={isActing || isOffline}
                                className="h-7 text-[11px] px-2"
                              >
                                Revoke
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
          </div>
        )}
      </div>

      {/* Enrollment Code Modal */}
      <Dialog open={isEnrollModalOpen} onOpenChange={setIsEnrollModalOpen}>
        <DialogContent className="sm:max-w-[460px]">
          <DialogHeader>
            <DialogTitle>Generate Device Enrollment Code</DialogTitle>
            <DialogDescription className="text-xs">
              Generate a single-use cryptographically pinned enrollment code for a new desktop or gate terminal.
            </DialogDescription>
          </DialogHeader>

          {generatedCode ? (
            <div className="space-y-4 py-3">
              <div className="p-4 rounded-xl bg-slate-900 text-white text-center space-y-2">
                <span className="text-[11px] text-slate-400 font-medium">Device Enrollment Code</span>
                <div className="text-2xl font-mono font-bold tracking-widest text-emerald-400">
                  {generatedCode.code}
                </div>
                <p className="text-[10px] text-slate-400">
                  Expires in 15 minutes ({formatDateTime(generatedCode.expiresAt)})
                </p>
              </div>

              <div className="flex items-center justify-center gap-2">
                <Button
                  size="sm"
                  onClick={copyCodeToClipboard}
                  className="gap-1.5 text-xs bg-primary text-white"
                >
                  {copiedCode ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedCode ? 'Copied to Clipboard' : 'Copy Code'}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setIsEnrollModalOpen(false)}
                  className="text-xs"
                >
                  Close
                </Button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleGenerateCode} className="space-y-4 py-2">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-foreground">Device Role *</label>
                <Select
                  value={enrollRole}
                  onValueChange={(val: any) => setEnrollRole(val)}
                  disabled={isGeneratingCode}
                >
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="WORKSTATION">Workstation (Class Sessions & Admin)</SelectItem>
                    <SelectItem value="GATE_TERMINAL">Gate Terminal (Kiosk Clock-In)</SelectItem>
                    <SelectItem value="MOBILE_CAPTURE">Mobile Capture (Android Terminal)</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-foreground">Assigned Location</label>
                <Input
                  type="text"
                  placeholder="e.g. Main Gate West, Science Complex Room 102"
                  value={enrollLocation}
                  onChange={(e) => setEnrollLocation(e.target.value)}
                  className="h-9 text-xs"
                  disabled={isGeneratingCode}
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-foreground">Scanner Serial (Optional)</label>
                <Input
                  type="text"
                  placeholder="e.g. ZK-LIVE20R-78291"
                  value={enrollScannerSerial}
                  onChange={(e) => setEnrollScannerSerial(e.target.value)}
                  className="h-9 text-xs font-mono"
                  disabled={isGeneratingCode}
                />
              </div>

              <DialogFooter className="pt-3">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setIsEnrollModalOpen(false)}
                  disabled={isGeneratingCode}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={isGeneratingCode}
                  className="bg-primary text-white"
                >
                  {isGeneratingCode ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                      Generating...
                    </>
                  ) : (
                    'Generate Code'
                  )}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>

      {/* Gate Terminal Mandatory Exit PIN Configuration Dialog */}
      <Dialog open={gatePinModalOpen} onOpenChange={setGatePinModalOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Configure Gate Terminal Exit PIN</DialogTitle>
            <DialogDescription className="text-xs">
              Gate Terminals operate in locked kiosk mode. A mandatory minimum 6-digit numeric exit PIN is required to approve this terminal.
            </DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!/^\d{6,}$/.test(gateExitPin)) {
                setGatePinError('Exit PIN must be at least 6 numeric digits.');
                return;
              }
              if (deviceForPinApproval) executeApprove(deviceForPinApproval, gateExitPin);
            }}
            className="space-y-4 py-2"
          >
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-foreground">6-Digit Exit PIN *</label>
              <Input
                type="password"
                maxLength={10}
                placeholder="e.g. 123456"
                value={gateExitPin}
                onChange={(e) => {
                  setGateExitPin(e.target.value.replace(/\D/g, ''));
                  if (gatePinError) setGatePinError(null);
                }}
                autoFocus
                className="font-mono text-center tracking-widest text-lg h-10"
              />
              {gatePinError && <p className="text-xs text-destructive">{gatePinError}</p>}
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setGatePinModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={gateExitPin.length < 6 || activeActionId !== null}>
                {activeActionId ? <Loader2 className="w-4 h-4 animate-spin mr-1.5" /> : null}
                Approve & Set PIN
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Step-Up Re-Authentication Modal for Critical Device Revocation */}
      <StepUpModal
        isOpen={stepUpOpen}
        actionTitle={
          deviceToRevoke
            ? `Revoke Edge Device: ${deviceToRevoke.humanDeviceId}`
            : 'Revoke Device'
        }
        onSuccess={handleRevokeConfirmed}
        onCancel={() => {
          setStepUpOpen(false);
          setDeviceToRevoke(null);
        }}
      />
    </div>
  );
}

export default DeviceConsolePage;

