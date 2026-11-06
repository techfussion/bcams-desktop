/**
 * BCAMS Desktop — Account Management Console (C2.8)
 *
 * Super Administrator workspace for administrative user accounts, invitations,
 * role assignment, session revocation, and step-up protected deactivation.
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
import { StepUpModal } from '@/components/auth/step-up-modal';
import { IssueCodeDialog } from '@/components/auth/issue-code-dialog';
import { OfflineNotice } from '@/components/common/offline-notice';
import { PageSkeleton, ErrorState, EmptyState } from '@/components/common/empty-error-states';
import { api } from '@/api';
import { useToast } from '@/hooks';
import { useSyncStore } from '@/stores/sync-store';
import {
  UserPlus, Mail, ShieldAlert, KeyRound, RefreshCw,
  Search, Lock, CheckCircle2, AlertTriangle, ShieldCheck,
  RotateCcw, PowerOff, Loader2,
} from 'lucide-react';

interface AdminUser {
  id: string;
  email: string;
  fullName: string;
  role: string;
  departmentId?: string;
  departmentName?: string;
  status: 'ACTIVE' | 'PENDING' | 'DEACTIVATED' | 'SUSPENDED';
  createdAt?: string;
  lastLoginAt?: string;
}

export function AccountManagementPage() {
  const { toast } = useToast();
  const connection = useSyncStore((s) => s.connection);
  const isOffline = connection === 'offline' || (typeof navigator !== 'undefined' && !navigator.onLine);

  const [users, setUsers] = useState<AdminUser[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');

  // Departments for dropdown
  const [departments, setDepartments] = useState<{ id: string; name: string }[]>([]);

  // Action in flight trackers
  const [activeActionId, setActiveActionId] = useState<string | null>(null);

  // Step-Up Re-Authentication Modal for Critical Actions (Deactivation)
  const [stepUpOpen, setStepUpOpen] = useState(false);
  const [userToDeactivate, setUserToDeactivate] = useState<AdminUser | null>(null);

  // Access Code Issuance Modal (B1a / I1b)
  const [isIssueCodeOpen, setIsIssueCodeOpen] = useState(false);
  const [issueCodeTarget, setIssueCodeTarget] = useState<AdminUser | null>(null);

  const loadData = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const [adminUsers, deptList] = await Promise.all([
        api.getAdminUsers(),
        api.getDepartments().catch(() => []),
      ]);
      setUsers(adminUsers || []);
      setDepartments(deptList || []);
    } catch (err: any) {
      setError(err?.message || 'Failed to load user accounts from central server.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Revoke Active Sessions
  const handleRevokeSessions = async (user: AdminUser) => {
    if (isOffline) return;
    setActiveActionId(user.id);
    try {
      await api.revokeUserSessions(user.id);
      toast({
        title: 'Sessions Revoked',
        description: `All active desktop and mobile sessions for ${user.email} terminated.`,
        variant: 'success',
      });
    } catch (err: any) {
      toast({
        title: 'Revocation Failed',
        description: err?.message || 'Failed to revoke user sessions.',
        variant: 'destructive',
      });
    } finally {
      setActiveActionId(null);
    }
  };

  // Trigger Step-Up Protected Deactivation
  const initiateDeactivate = (user: AdminUser) => {
    if (isOffline) return;
    setUserToDeactivate(user);
    setStepUpOpen(true);
  };

  const handleDeactivateConfirmed = async () => {
    if (!userToDeactivate) return;
    setStepUpOpen(false);
    const target = userToDeactivate;
    setUserToDeactivate(null);
    setActiveActionId(target.id);

    try {
      await api.deactivateAdminUser(target.id);
      toast({
        title: 'Account Deactivated',
        description: `Account ${target.email} has been deactivated.`,
        variant: 'success',
      });
      await loadData();
    } catch (err: any) {
      toast({
        title: 'Deactivation Failed',
        description: err?.message || 'Failed to deactivate account.',
        variant: 'destructive',
      });
    } finally {
      setActiveActionId(null);
    }
  };

  const filteredUsers = users.filter((u) => {
    const q = searchQuery.toLowerCase();
    const matchQuery =
      u.email.toLowerCase().includes(q) ||
      (u.fullName && u.fullName.toLowerCase().includes(q)) ||
      u.role.toLowerCase().includes(q);
    const matchRole = roleFilter === 'all' || u.role.toLowerCase() === roleFilter.toLowerCase();
    return matchQuery && matchRole;
  });

  return (
    <div className="flex flex-col min-h-full">
      <Header title="Account Management" />

      <div className="flex-1 p-6 space-y-6">
        <OfflineNotice message="Account provisioning, password resets, and deactivations require a live connection to the backend authentication server." />

        {/* Toolbar */}
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="flex flex-1 items-center gap-3 w-full sm:w-auto">
            <div className="relative flex-1 max-w-sm">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                type="text"
                placeholder="Search by email, name, role..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-9 h-9 text-xs"
              />
            </div>
            <div className="w-[180px]">
              <Select value={roleFilter} onValueChange={setRoleFilter}>
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue placeholder="All Roles" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Roles</SelectItem>
                  <SelectItem value="SUPER_ADMINISTRATOR">Super Admin</SelectItem>
                  <SelectItem value="HOD">Head of Department</SelectItem>
                  <SelectItem value="LECTURER">Lecturer</SelectItem>
                  <SelectItem value="OFFLINE_SYNC_OPERATOR">Sync Operator</SelectItem>
                  <SelectItem value="STUDENT_SESSION_CAPTURER">Student Capturer</SelectItem>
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
                setIssueCodeTarget(null);
                setIsIssueCodeOpen(true);
              }}
              disabled={isOffline}
              className="gap-1.5 h-9 text-xs bg-primary text-white"
            >
              <KeyRound className="h-3.5 w-3.5" />
              Issue Access Code
            </Button>
          </div>
        </div>

        {/* Content Area */}
        {isLoading ? (
          <PageSkeleton />
        ) : error ? (
          <ErrorState message={error} onRetry={loadData} />
        ) : filteredUsers.length === 0 ? (
          <EmptyState
            title="No Accounts Found"
            description={
              searchQuery || roleFilter !== 'all'
                ? 'No user accounts match the current filter criteria.'
                : 'No administrative user accounts exist. Issue an access code to get started.'
            }
          />
        ) : (
          <div className="bg-white border border-border rounded-xl shadow-xs overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-border text-muted-foreground font-medium">
                  <tr>
                    <th className="py-3 px-4">User</th>
                    <th className="py-3 px-4">Role</th>
                    <th className="py-3 px-4">Department</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredUsers.map((user) => {
                    const isActing = activeActionId === user.id;
                    return (
                      <tr key={user.id} className="hover:bg-slate-50/50 transition-colors">
                        <td className="py-3.5 px-4">
                          <div className="font-semibold text-foreground">{user.fullName || '—'}</div>
                          <div className="text-[11px] text-muted-foreground font-mono flex items-center gap-1.5 mt-0.5">
                            <Mail className="w-3 h-3 text-muted-foreground" />
                            {user.email}
                          </div>
                        </td>
                        <td className="py-3.5 px-4 font-mono text-[11px]">
                          <Badge variant="outline" className="font-mono text-[10px]">
                            {user.role}
                          </Badge>
                        </td>
                        <td className="py-3.5 px-4 text-muted-foreground">
                          {user.departmentName || user.departmentId || 'All Departments'}
                        </td>
                        <td className="py-3.5 px-4">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                              user.status === 'ACTIVE'
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : user.status === 'PENDING'
                                ? 'bg-amber-50 text-amber-700 border border-amber-200'
                                : 'bg-rose-50 text-rose-700 border border-rose-200'
                            }`}
                          >
                            {user.status === 'ACTIVE' && <CheckCircle2 className="w-3 h-3" />}
                            {user.status === 'PENDING' && <AlertTriangle className="w-3 h-3" />}
                            {user.status !== 'ACTIVE' && user.status !== 'PENDING' && <PowerOff className="w-3 h-3" />}
                            {user.status}
                          </span>
                        </td>
                        <td className="py-3.5 px-4 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            {user.status === 'PENDING' && (
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => {
                                  setIssueCodeTarget(user);
                                  setIsIssueCodeOpen(true);
                                }}
                                disabled={isActing || isOffline}
                                className="h-7 text-[11px] px-2"
                              >
                                Issue Code
                              </Button>
                            )}
                            {user.status === 'ACTIVE' && (
                              <>
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => {
                                    setIssueCodeTarget(user);
                                    setIsIssueCodeOpen(true);
                                  }}
                                  disabled={isActing || isOffline}
                                  className="h-7 text-[11px] px-2"
                                  title="Issue one-time password reset code"
                                >
                                  Reset Code
                                </Button>
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => handleRevokeSessions(user)}
                                  disabled={isActing || isOffline}
                                  className="h-7 text-[11px] px-2"
                                  title="Terminate all active user sessions"
                                >
                                  Revoke Sessions
                                </Button>
                                <Button
                                  variant="destructive"
                                  size="sm"
                                  onClick={() => initiateDeactivate(user)}
                                  disabled={isActing || isOffline}
                                  className="h-7 text-[11px] px-2"
                                >
                                  Deactivate
                                </Button>
                              </>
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

      {/* Access Code Issuance Modal (B1a / I1b) */}
      <IssueCodeDialog
        isOpen={isIssueCodeOpen}
        onClose={() => {
          setIsIssueCodeOpen(false);
          setIssueCodeTarget(null);
        }}
        targetAccount={
          issueCodeTarget
            ? {
                accountId: issueCodeTarget.id,
                username: issueCodeTarget.email,
                role: issueCodeTarget.role,
                status: issueCodeTarget.status,
                fullName: issueCodeTarget.fullName,
              }
            : null
        }
        currentUser={{ role: 'SUPER_ADMINISTRATOR', isSuperAdmin: true } as any}
        onSuccess={() => loadData()}
      />

      {/* Step-Up Re-Authentication Modal for Critical Account Deactivation */}
      <StepUpModal
        isOpen={stepUpOpen}
        actionTitle={
          userToDeactivate
            ? `Deactivate account: ${userToDeactivate.email}`
            : 'Deactivate Administrative Account'
        }
        onSuccess={handleDeactivateConfirmed}
        onCancel={() => {
          setStepUpOpen(false);
          setUserToDeactivate(null);
        }}
      />
    </div>
  );
}

export default AccountManagementPage;

