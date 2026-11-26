/**
 * BCAMS Desktop — Account Management Console
 *
 * Super Administrator workspace for administrative user accounts, invitations,
 * role assignment, session revocation, and step-up protected deactivation.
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
import { IssueCodeDialog } from '@/components/auth/issue-code-dialog';
import { OfflineNotice } from '@/components/common/offline-notice';
import { PageSkeleton, ErrorState, EmptyState } from '@/components/common/empty-error-states';
import { api } from '@/api';
import type { AdminUserItem as AdminUser } from '@/api/types';
import { useToast } from '@/hooks';
import { useSyncStore } from '@/stores/sync-store';
import { copyToClipboard } from '@/lib/clipboard';
import { formatDisplayUsername } from '@/lib/username';
import {
  Mail, KeyRound, RefreshCw,
  Search, CheckCircle2, AlertTriangle, ShieldCheck,
  PowerOff, Copy, Check, UserPlus
} from 'lucide-react';

export function AccountManagementPage() {
  const { toast } = useToast();
  const connection = useSyncStore((s) => s.connection);
  const isOffline = connection === 'offline' || (typeof navigator !== 'undefined' && !navigator.onLine);

  const [users, setUsers] = useState<AdminUser[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [superAdminCap, setSuperAdminCap] = useState<{ max: number; current: number; remaining: number } | null>(null);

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

  // Super Admin Creation Modal & Step-Up
  const [isInviteSuperAdminOpen, setIsInviteSuperAdminOpen] = useState(false);
  const [inviteForm, setInviteForm] = useState({ firstName: '', lastName: '', email: '', phone: '' });
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [isSubmittingInvite, setIsSubmittingInvite] = useState(false);
  const [stepUpForInviteOpen, setStepUpForInviteOpen] = useState(false);

  // Newly Issued Code Display Dialog
  const [newlyIssuedAdminCode, setNewlyIssuedAdminCode] = useState<{
    code: string;
    username: string;
    email: string;
    expiresAt: string;
  } | null>(null);
  const [isCodeResultOpen, setIsCodeResultOpen] = useState(false);
  const [codeCopied, setCodeCopied] = useState(false);

  const isSuperAdminRole = (role?: string) => {
    const r = (role || '').toUpperCase();
    return r === 'SUPER_ADMINISTRATOR' || r === 'SUPER_ADMIN';
  };

  const superAdminCount = superAdminCap?.current ?? users.filter(
    (u) => isSuperAdminRole(u.role) && u.status !== 'DEACTIVATED'
  ).length;
  const maxSuperAdmins = superAdminCap?.max ?? 4;
  const isSuperAdminCapped = superAdminCap ? superAdminCap.remaining <= 0 : superAdminCount >= maxSuperAdmins;

  const handleOpenInviteDialog = () => {
    if (isSuperAdminCapped) {
      toast({
        title: 'Super Administrator Limit Reached',
        description: `Maximum ${maxSuperAdmins} Super Administrator accounts permitted. Deactivate or revoke an existing administrator before adding another.`,
        variant: 'destructive',
      });
      return;
    }
    setInviteForm({ firstName: '', lastName: '', email: '', phone: '' });
    setInviteError(null);
    setIsInviteSuperAdminOpen(true);
  };

  const handleInviteSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteForm.firstName.trim() || !inviteForm.lastName.trim() || !inviteForm.email.trim()) {
      setInviteError('First Name, Last Name, and Email are required.');
      return;
    }
    setInviteError(null);
    setIsInviteSuperAdminOpen(false);
    setStepUpForInviteOpen(true);
  };

  const handleStepUpInviteConfirmed = async () => {
    setStepUpForInviteOpen(false);
    setIsSubmittingInvite(true);
    try {
      const res = await api.inviteSuperAdmin(inviteForm);
      setNewlyIssuedAdminCode({
        code: res.activationCode,
        username: res.username,
        email: res.email,
        expiresAt: res.expiresAt,
      });
      setIsCodeResultOpen(true);
      toast({
        title: 'Super Administrator Invited',
        description: `Account created for ${res.email}. Single-use activation code generated.`,
        variant: 'success',
      });
      await loadData();
    } catch (err: any) {
      toast({
        title: 'Failed to Create Super Administrator',
        description: err?.message || 'Server rejected creation request.',
        variant: 'destructive',
      });
    } finally {
      setIsSubmittingInvite(false);
    }
  };

  const handleCopyIssuedCode = async () => {
    if (!newlyIssuedAdminCode?.code) return;
    const ok = await copyToClipboard(newlyIssuedAdminCode.code);
    if (ok) {
      setCodeCopied(true);
      setTimeout(() => setCodeCopied(false), 2000);
      toast({
        title: 'Activation Code Copied',
        description: 'Code copied to clipboard.',
      });
    }
  };

  const loadData = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const [adminUsersRes, deptList] = await Promise.all([
        api.getAdminUsers(),
        api.getDepartments().catch(() => []),
      ]);
      const userItems = Array.isArray(adminUsersRes) ? adminUsersRes : (adminUsersRes.items || []);
      setUsers(userItems);
      if (!Array.isArray(adminUsersRes) && adminUsersRes.superAdminCap) {
        setSuperAdminCap(adminUsersRes.superAdminCap);
      } else {
        setSuperAdminCap(null);
      }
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
    const displayUser = formatDisplayUsername(u.displayUsername || u.username, u.identifier, u.role).toLowerCase();
    const matchQuery =
      u.email.toLowerCase().includes(q) ||
      (u.fullName && u.fullName.toLowerCase().includes(q)) ||
      (u.username && u.username.toLowerCase().includes(q)) ||
      displayUser.includes(q) ||
      (u.departmentName && u.departmentName.toLowerCase().includes(q)) ||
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
            <div className={`px-2.5 py-1 rounded-md text-xs font-medium border flex items-center gap-1.5 ${isSuperAdminCapped
              ? 'bg-amber-50 text-amber-800 border-amber-200'
              : 'bg-slate-50 text-slate-700 border-slate-200'
              }`}>
              <ShieldCheck className="h-3.5 w-3.5 text-muted-foreground" />
              <span>Super Admin Seats: <strong className="font-semibold">{superAdminCount} / {maxSuperAdmins} Occupied</strong></span>
              {isSuperAdminCapped && (
                <Badge variant="destructive" className="text-[10px] h-4 px-1 py-0 ml-1">Capped</Badge>
              )}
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
            <Button
              size="sm"
              onClick={handleOpenInviteDialog}
              disabled={isOffline || isSubmittingInvite || isSuperAdminCapped}
              title={isSuperAdminCapped ? `Super Administrator limit reached (${superAdminCount}/${maxSuperAdmins} seats occupied). Revoke or deactivate an existing administrator before adding another.` : undefined}
              className="gap-1.5 h-9 text-xs bg-primary text-white"
            >
              <UserPlus className="h-3.5 w-3.5" />
              Create Super Administrator
            </Button>
            <Button
              size="sm"
              onClick={() => {
                setIssueCodeTarget(null);
                setIsIssueCodeOpen(true);
              }}
              disabled={isOffline}
              variant="outline"
              className="gap-1.5 h-9 text-xs"
            >
              <KeyRound className="h-3.5 w-3.5" />
              Issue Access Code
            </Button>
          </div>
        </div>

        {/* Super Admin Seat Cap Warning Banner */}
        {isSuperAdminCapped && (
          <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-xs text-amber-800 flex items-start gap-2.5">
            <div>
              <span className="font-semibold">Super Administrator limit reached ({superAdminCount}/{maxSuperAdmins} seats occupied).</span> Revoke or deactivate an existing administrator before adding another. Institutional security policy strictly limits the platform to a maximum of 4 concurrent Super Administrator accounts.
            </div>
          </div>
        )}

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
                    const displayUser = formatDisplayUsername(user.displayUsername || user.username, user.identifier, user.role);
                    return (
                      <tr key={user.id} className="hover:bg-slate-50/50 transition-colors">
                        <td className="py-3.5 px-4">
                          <div className="font-semibold text-foreground">{user.fullName || '—'}</div>
                          <div className="text-[11px] text-muted-foreground font-mono flex items-center gap-1.5 mt-0.5">
                            <Mail className="w-3 h-3 text-muted-foreground" />
                            <span>{user.email || displayUser || '—'}</span>
                            {user.email && displayUser && displayUser !== user.email && (
                              <>
                                <span className="text-slate-400">•</span>
                                <span className="text-slate-400">{displayUser}</span>
                              </>
                            )}
                          </div>
                        </td>
                        <td className="py-3.5 px-4 font-mono text-[11px]">
                          <Badge variant="outline" className="font-mono text-[10px]">
                            {user.role}
                          </Badge>
                        </td>
                        <td className="py-3.5 px-4 text-muted-foreground">
                          {user.departmentName || '—'}
                        </td>
                        <td className="py-3.5 px-4">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold ${user.status === 'ACTIVE'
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
              username: formatDisplayUsername(issueCodeTarget.displayUsername || issueCodeTarget.username || issueCodeTarget.email, issueCodeTarget.identifier, issueCodeTarget.role),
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

      {/* Create Super Administrator Modal */}
      <Dialog open={isInviteSuperAdminOpen} onOpenChange={setIsInviteSuperAdminOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base font-semibold">
              Create Super Administrator
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Invite a new Super Administrator account. Institutional seat capacity is capped at 4 seats. Requires step-up re-authentication.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleInviteSubmit} className="space-y-4 py-2">
            {isSuperAdminCapped && (
              <div className="p-3 bg-destructive/10 border border-destructive/20 rounded-md text-destructive text-xs flex items-center gap-2">
                <span>Super Administrator seat limit reached ({superAdminCount}/{maxSuperAdmins}). Deactivate an existing administrator before creating another.</span>
              </div>
            )}

            {inviteError && (
              <div className="p-3 bg-destructive/10 border border-destructive/20 rounded-md text-destructive text-xs">
                {inviteError}
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-foreground">First Name *</label>
                <Input
                  required
                  placeholder="e.g. John"
                  value={inviteForm.firstName}
                  onChange={(e) => setInviteForm({ ...inviteForm, firstName: e.target.value })}
                  className="h-9 text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-foreground">Last Name *</label>
                <Input
                  required
                  placeholder="e.g. Doe"
                  value={inviteForm.lastName}
                  onChange={(e) => setInviteForm({ ...inviteForm, lastName: e.target.value })}
                  className="h-9 text-xs"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-foreground">Official Email Address *</label>
              <Input
                required
                type="email"
                placeholder="superadmin@institution.edu"
                value={inviteForm.email}
                onChange={(e) => setInviteForm({ ...inviteForm, email: e.target.value })}
                className="h-9 text-xs font-mono"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-foreground">Phone Number (Optional)</label>
              <Input
                type="tel"
                placeholder="+234..."
                value={inviteForm.phone}
                onChange={(e) => setInviteForm({ ...inviteForm, phone: e.target.value })}
                className="h-9 text-xs"
              />
            </div>

            <DialogFooter className="gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setIsInviteSuperAdminOpen(false)}
                className="text-xs"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={isSuperAdminCapped}
                className="text-xs bg-primary text-white"
              >
                Continue to Re-Authenticate
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Step-Up Re-Authentication Modal for Super Admin Creation */}
      <StepUpModal
        isOpen={stepUpForInviteOpen}
        actionTitle={`Create Super Administrator: ${inviteForm.email}`}
        onSuccess={handleStepUpInviteConfirmed}
        onCancel={() => setStepUpForInviteOpen(false)}
      />

      {/* Issued Activation Code Display Dialog */}
      <Dialog open={isCodeResultOpen} onOpenChange={setIsCodeResultOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base font-semibold">
              Super Administrator Account Created
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Provide this code securely to the invited Super Administrator.
            </DialogDescription>
          </DialogHeader>

          {newlyIssuedAdminCode && (
            <div className="space-y-4 py-2">
              <div className="bg-slate-50 border border-border rounded-xl p-4 text-center space-y-2">
                <span className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider">
                  Activation Code
                </span>
                <div className="text-2xl font-mono font-bold tracking-widest text-foreground select-all py-1">
                  {newlyIssuedAdminCode.code}
                </div>
                <div className="text-[11px] text-muted-foreground">
                  Valid for 72 hours (expires {new Date(newlyIssuedAdminCode.expiresAt).toLocaleDateString()})
                </div>
              </div>

              <div className="bg-slate-50 border border-border rounded-lg p-3 text-xs space-y-1 font-mono">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Username:</span>
                  <span className="font-semibold">
                    {formatDisplayUsername(newlyIssuedAdminCode.username, undefined, 'SUPER_ADMINISTRATOR')}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Email:</span>
                  <span className="font-semibold">{newlyIssuedAdminCode.email}</span>
                </div>
              </div>

              <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-amber-900 text-xs flex items-start gap-2">
                <p>
                  <strong>Single-Use Security Notice:</strong> This code is shown only once and will never be displayed again. The administrator can activate their account using their email or username and this code.
                </p>
              </div>

              <div className="flex gap-2 pt-2">
                <Button
                  onClick={handleCopyIssuedCode}
                  variant="outline"
                  className="flex-1 text-xs h-9 gap-1.5"
                >
                  {codeCopied ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                      Copied!
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      Copy Code
                    </>
                  )}
                </Button>
                <Button
                  onClick={() => setIsCodeResultOpen(false)}
                  className="flex-1 text-xs h-9 bg-primary text-white"
                >
                  Done
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default AccountManagementPage;

