/**
 * BCAMS Desktop — Access Codes Administration Page (Chunk I1b / Decision B1a)
 *
 * Provides single and bulk access-code issuance workflows for SUPER_ADMINISTRATOR and HOD:
 * - Single Issue: Issue individual activation or reset code with Copy and Print slip.
 * - Bulk Issue: Issue codes in batch up to 500 accounts per operation under one step-up.
 * - Strict Scoping: HOD is fixed to own department and cannot select administrative roles.
 * - Printable Sheet: High-legibility printable credential roster with security warnings.
 * - Zero Storage Persistence: Codes exist strictly in component memory and are purged on navigation.
 * - Route Guards: Non-administrative roles (LECTURER, STAFF, STUDENT) are refused access.
 */

import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuthStore } from '@/stores/auth-store';
import { api } from '@/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { StepUpModal } from '@/components/auth/step-up-modal';
import { IssueCodeDialog } from '@/components/auth/issue-code-dialog';
import {
  KeyRound,
  ShieldAlert,
  Loader2,
  Printer,
  Copy,
  Check,
  AlertTriangle,
  UserCheck,
  Users,
  Building2,
  Trash2,
  Lock,
} from 'lucide-react';
import { isSuperAdmin as checkIsSuperAdmin, isHOD as checkIsHod } from '@/lib/permissions';
import { Department } from '@/types';

export function AccessCodesPage() {
  const navigate = useNavigate();
  const { user } = useAuthStore();

  const isSuperAdmin = Boolean(
    checkIsSuperAdmin(user) ||
    user?.role?.toUpperCase() === 'SUPER_ADMINISTRATOR' ||
    (user as any)?.roles?.includes('SUPER_ADMINISTRATOR')
  );

  const isHod = Boolean(
    checkIsHod(user) ||
    user?.role?.toUpperCase() === 'HOD' ||
    (user as any)?.roles?.includes('HOD')
  );

  // Route Guard: Refuse non-administrative roles
  useEffect(() => {
    if (user && !isSuperAdmin && !isHod) {
      navigate('/', { replace: true });
    }
  }, [user, isSuperAdmin, isHod, navigate]);

  // Tab State
  const [activeTab, setActiveTab] = useState<'single' | 'bulk'>('single');

  // Single Issue Dialog Trigger
  const [isSingleDialogOpen, setIsSingleDialogOpen] = useState(false);

  // Departments for Super Admin Scope Selector
  const [departments, setDepartments] = useState<Department[]>([]);

  // Bulk Issuance Form State
  const [bulkDepartmentId, setBulkDepartmentId] = useState<string>('');
  const [bulkRole, setBulkRole] = useState<string>('ALL');
  const [bulkOnlyInvited, setBulkOnlyInvited] = useState<boolean>(true);

  // In-Memory Bulk Results (Zero storage persistence - purged on unmount)
  const [bulkResults, setBulkResults] = useState<{
    count: number;
    results: Array<{
      accountId: string;
      username: string;
      identifier: string;
      code: string;
      expiresAt: string;
      status: string;
    }>;
  } | null>(null);

  const [isBulkSubmitting, setIsBulkSubmitting] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [showBulkStepUp, setShowBulkStepUp] = useState(false);
  const [copiedCodeIndex, setCopiedCodeIndex] = useState<number | null>(null);

  // Clean memory on unmount
  useEffect(() => {
    return () => {
      setBulkResults(null);
    };
  }, []);

  // Load departments for Super Admin
  useEffect(() => {
    if (isSuperAdmin) {
      api.getDepartments().then(setDepartments).catch(() => {});
    } else if (isHod && user?.departmentId) {
      setBulkDepartmentId(user.departmentId);
    }
  }, [isSuperAdmin, isHod, user]);

  // Execute Bulk Issuance
  const executeBulkIssue = async () => {
    setBulkError(null);
    setIsBulkSubmitting(true);

    try {
      const payload: {
        departmentId?: string;
        role?: string;
        onlyInvited?: boolean;
      } = {
        onlyInvited: bulkOnlyInvited,
      };

      if (isHod) {
        payload.departmentId = user?.departmentId || undefined;
      } else if (bulkDepartmentId) {
        payload.departmentId = bulkDepartmentId;
      }

      if (bulkRole && bulkRole !== 'ALL') {
        payload.role = bulkRole;
      }

      const res = await api.bulkIssueCodes(payload);
      setBulkResults(res);
    } catch (err: any) {
      if (err?.message?.includes('STEP_UP_REQUIRED') || (err?.status === 403 && err?.message?.toLowerCase().includes('step-up'))) {
        setShowBulkStepUp(true);
        return;
      }

      setBulkError(err?.message || 'Failed to issue bulk codes. Server refused request.');
    } finally {
      setIsBulkSubmitting(false);
    }
  };

  const handleCopyCode = async (code: string, index: number) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCodeIndex(index);
      setTimeout(() => setCopiedCodeIndex(null), 2000);
    } catch {
      // Fallback
    }
  };

  const handlePrintSheet = () => {
    window.print();
  };

  const handleClearBulkSheet = () => {
    setBulkResults(null);
    setBulkError(null);
  };

  if (!isSuperAdmin && !isHod) {
    return (
      <div className="p-8 text-center text-slate-400">
        <Lock className="w-12 h-12 mx-auto mb-3 text-red-500/50" />
        <h2 className="text-lg font-semibold text-white">Access Denied</h2>
        <p className="text-sm mt-1">This page requires Super Administrator or Head of Department privileges.</p>
      </div>
    );
  }

  return (
    <div className="p-6 space-y-6 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center space-x-3">
            <div className="p-2.5 rounded-xl bg-primary/10 text-primary">
              <KeyRound className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-white">Access Codes & Credentials</h1>
              <p className="text-sm text-slate-400">
                {isSuperAdmin
                  ? 'Issue and manage one-time activation and password reset codes for institution personnel.'
                  : `Issue access codes for students, lecturers, and staff in your department.`}
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button
            onClick={() => setIsSingleDialogOpen(true)}
            className="bg-primary hover:bg-primary/90 text-white text-xs h-9"
          >
            <UserCheck className="w-4 h-4 mr-1.5" />
            <span>Issue Single Code</span>
          </Button>
        </div>
      </div>

      {/* Main Tabs */}
      <Tabs value={activeTab} onValueChange={(val) => setActiveTab(val as 'single' | 'bulk')}>
        <TabsList className="bg-slate-900 border border-slate-800 p-1">
          <TabsTrigger value="single" className="text-xs data-[state=active]:bg-slate-800 text-slate-300">
            <UserCheck className="w-3.5 h-3.5 mr-1.5" />
            Single Issuance
          </TabsTrigger>
          <TabsTrigger value="bulk" className="text-xs data-[state=active]:bg-slate-800 text-slate-300">
            <Users className="w-3.5 h-3.5 mr-1.5" />
            Bulk Issuance & Printable Sheet
          </TabsTrigger>
        </TabsList>

        {/* TAB 1: SINGLE ISSUANCE */}
        <TabsContent value="single" className="mt-4 space-y-4">
          <Card className="bg-slate-900 border-slate-800 text-slate-100">
            <CardHeader>
              <CardTitle className="text-base text-white">Single Account Access Code</CardTitle>
              <CardDescription className="text-xs text-slate-400">
                Generate a single-use 12-character code (Crockford Base32) for account activation or password reset.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="p-4 bg-slate-950 border border-slate-800 rounded-xl space-y-3">
                <div className="flex items-center gap-3">
                  <div className="p-2 rounded-lg bg-emerald-500/10 text-emerald-400">
                    <KeyRound className="w-5 h-5" />
                  </div>
                  <div>
                    <h4 className="text-sm font-semibold text-white">Direct Individual Issuance</h4>
                    <p className="text-xs text-slate-400">
                      Issue a code by entering a student matric number, staff number, or username.
                    </p>
                  </div>
                </div>

                <div className="pt-2">
                  <Button
                    onClick={() => setIsSingleDialogOpen(true)}
                    variant="outline"
                    className="border-slate-700 bg-slate-800 hover:bg-slate-700 text-white text-xs h-9"
                  >
                    Open Single Issuance Dialog
                  </Button>
                </div>
              </div>

              {isHod && (
                <div className="p-3 bg-slate-950 border border-slate-800 rounded-lg text-xs text-slate-400 flex items-start space-x-2">
                  <Building2 className="w-4 h-4 text-primary flex-shrink-0 mt-0.5" />
                  <span>
                    Departmental Scope Enforced: You can only issue codes for students, lecturers, and staff
                    within your department. Requests for Super Administrators, other HODs, or other departments are
                    strictly rejected by the server.
                  </span>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* TAB 2: BULK ISSUANCE */}
        <TabsContent value="bulk" className="mt-4 space-y-4">
          {!bulkResults ? (
            /* BULK CONFIGURATION FORM */
            <Card className="bg-slate-900 border-slate-800 text-slate-100">
              <CardHeader>
                <CardTitle className="text-base text-white">Bulk Code Issuance</CardTitle>
                <CardDescription className="text-xs text-slate-400">
                  Generate one-time access codes in batch for an entire department or role group under a single step-up.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {bulkError && (
                  <div className="p-3 bg-red-950/60 border border-red-800 rounded-lg text-red-200 text-xs flex items-start space-x-2">
                    <ShieldAlert className="w-4 h-4 text-red-400 flex-shrink-0 mt-0.5" />
                    <div>
                      <p className="font-semibold">Server Refusal:</p>
                      <p>{bulkError}</p>
                    </div>
                  </div>
                )}

                {/* 500 Limit Warning Banner */}
                <div className="p-3 bg-amber-950/40 border border-amber-900/60 rounded-lg text-amber-200 text-xs flex items-start space-x-2">
                  <AlertTriangle className="w-4 h-4 text-amber-400 flex-shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold">Bulk Batch Limit: Maximum 500 accounts per operation</p>
                    <p className="text-[11px] text-amber-300/80 mt-0.5">
                      All codes in the batch are generated atomically inside one database transaction under a single
                      audit entry and single step-up elevation. Codes are never stored or logged and will only be shown
                      once on the resulting sheet.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* Scope / Department */}
                  <div className="space-y-1.5">
                    <label htmlFor="bulk-department" className="text-xs font-medium text-slate-300">
                      Department Scope
                    </label>
                    {isHod ? (
                      <Input
                        id="bulk-department"
                        value={user?.departmentId || 'Own Department'}
                        disabled
                        className="bg-slate-950 border-slate-800 text-slate-400 text-xs h-9 cursor-not-allowed"
                      />
                    ) : (
                      <select
                        id="bulk-department"
                        value={bulkDepartmentId}
                        onChange={(e) => setBulkDepartmentId(e.target.value)}
                        className="w-full bg-slate-950 border border-slate-800 text-white text-xs h-9 rounded-md px-3 py-1 focus:outline-none focus:ring-1 focus:ring-primary"
                      >
                        <option value="">All Departments (Institution-Wide)</option>
                        {departments.map((dept) => (
                          <option key={dept.id} value={dept.id}>
                            {dept.name} ({dept.code})
                          </option>
                        ))}
                      </select>
                    )}
                  </div>

                  {/* Role Filter */}
                  <div className="space-y-1.5">
                    <label htmlFor="bulk-role" className="text-xs font-medium text-slate-300">
                      Target Role
                    </label>
                    <select
                      id="bulk-role"
                      value={bulkRole}
                      onChange={(e) => setBulkRole(e.target.value)}
                      className="w-full bg-slate-950 border border-slate-800 text-white text-xs h-9 rounded-md px-3 py-1 focus:outline-none focus:ring-1 focus:ring-primary"
                    >
                      <option value="ALL">All Authorized Personnel</option>
                      <option value="STUDENT">Students Only</option>
                      <option value="LECTURER">Lecturers Only</option>
                      <option value="STAFF">Staff Only</option>
                      {isSuperAdmin && <option value="HOD">Heads of Department Only</option>}
                    </select>
                  </div>
                </div>

                {/* Status Filter */}
                <div className="flex items-center space-x-2 pt-2">
                  <input
                    type="checkbox"
                    id="bulk-only-invited"
                    checked={bulkOnlyInvited}
                    onChange={(e) => setBulkOnlyInvited(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-800 bg-slate-950 text-primary focus:ring-primary"
                  />
                  <label htmlFor="bulk-only-invited" className="text-xs text-slate-300 cursor-pointer">
                    Only issue codes for <strong>INVITED</strong> accounts (pending initial activation)
                  </label>
                </div>

                <div className="pt-4 flex justify-end">
                  <Button
                    onClick={executeBulkIssue}
                    disabled={isBulkSubmitting}
                    className="bg-primary hover:bg-primary/90 text-white text-xs h-9"
                  >
                    {isBulkSubmitting ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                        <span>Generating Codes...</span>
                      </>
                    ) : (
                      <>
                        <Users className="w-3.5 h-3.5 mr-1.5" />
                        <span>Generate Bulk Access Codes</span>
                      </>
                    )}
                  </Button>
                </div>
              </CardContent>
            </Card>
          ) : (
            /* BULK PRINTABLE SHEET VIEW */
            <div className="space-y-4">
              <div className="flex items-center justify-between bg-slate-900 border border-slate-800 p-4 rounded-xl print:hidden">
                <div>
                  <h3 className="text-sm font-semibold text-white">
                    Bulk Access Codes Generated: {bulkResults.count} Account(s)
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Print this sheet or copy individual codes. Codes are stored only in volatile memory and will
                    be purged once cleared or upon leaving this page.
                  </p>
                </div>

                <div className="flex gap-2">
                  <Button
                    onClick={handlePrintSheet}
                    className="bg-primary hover:bg-primary/90 text-white text-xs h-9"
                  >
                    <Printer className="w-3.5 h-3.5 mr-1.5" />
                    <span>Print Sheet</span>
                  </Button>
                  <Button
                    onClick={handleClearBulkSheet}
                    variant="outline"
                    className="border-slate-700 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs h-9"
                  >
                    <Trash2 className="w-3.5 h-3.5 mr-1.5 text-red-400" />
                    <span>Clear & Close</span>
                  </Button>
                </div>
              </div>

              {/* Security Banner */}
              <div className="p-3 bg-amber-950/40 border border-amber-900/60 rounded-lg text-amber-200 text-xs flex items-start space-x-2 print:hidden">
                <AlertTriangle className="w-4 h-4 text-amber-400 flex-shrink-0 mt-0.5" />
                <p>
                  <strong>Single-Use Policy:</strong> Each access code is valid for 48 hours (activation) or 24 hours
                  (password reset) and burns after 5 incorrect redemption attempts. Codes are never stored in browser
                  storage or backend audit trails.
                </p>
              </div>

              {/* Roster Table (Print-Ready) */}
              <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden print:bg-white print:text-black print:border-black">
                <div className="p-4 border-b border-slate-800 print:border-black">
                  <h2 className="text-base font-bold text-white print:text-black">
                    BCAMS — Authorized Access Codes Roster
                  </h2>
                  <div className="flex justify-between text-xs text-slate-400 print:text-gray-600 mt-1">
                    <span>Generated on: {new Date().toLocaleString()}</span>
                    <span>Total Records: {bulkResults.count}</span>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-950 text-slate-300 border-b border-slate-800 print:bg-gray-100 print:text-black print:border-black font-semibold">
                      <tr>
                        <th className="p-3">#</th>
                        <th className="p-3">Identifier</th>
                        <th className="p-3">Username</th>
                        <th className="p-3 font-mono">One-Time Code</th>
                        <th className="p-3">Expires At</th>
                        <th className="p-3">Status</th>
                        <th className="p-3 text-right print:hidden">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800 print:divide-black">
                      {bulkResults.results.map((item, idx) => (
                        <tr key={item.accountId} className="hover:bg-slate-800/40 print:hover:bg-transparent">
                          <td className="p-3 text-slate-500 print:text-black">{idx + 1}</td>
                          <td className="p-3 font-medium text-white print:text-black">{item.identifier}</td>
                          <td className="p-3 text-slate-400 print:text-black font-mono">{item.username}</td>
                          <td className="p-3 font-mono text-sm font-bold text-emerald-400 print:text-black select-all">
                            {item.code}
                          </td>
                          <td className="p-3 text-slate-400 print:text-black">
                            {new Date(item.expiresAt).toLocaleString(undefined, {
                              dateStyle: 'short',
                              timeStyle: 'short',
                            })}
                          </td>
                          <td className="p-3">
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-slate-800 text-slate-300 print:border print:border-black print:bg-transparent print:text-black">
                              {item.status}
                            </span>
                          </td>
                          <td className="p-3 text-right print:hidden">
                            <Button
                              onClick={() => handleCopyCode(item.code, idx)}
                              variant="ghost"
                              className="h-7 px-2 text-xs text-slate-400 hover:text-white"
                            >
                              {copiedCodeIndex === idx ? (
                                <Check className="w-3.5 h-3.5 text-emerald-400" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="p-3 bg-slate-950 border-t border-slate-800 text-[11px] text-slate-500 print:bg-white print:text-gray-600 print:border-black">
                  Notice: Distribute individual codes securely to authorized account owners only. Account redemption
                  is performed at the BCAMS Desktop terminal under &apos;Activate my account&apos; or &apos;Forgot password?&apos;.
                </div>
              </div>
            </div>
          )}
        </TabsContent>
      </Tabs>

      {/* Shared Issue Code Dialog */}
      <IssueCodeDialog
        isOpen={isSingleDialogOpen}
        onClose={() => setIsSingleDialogOpen(false)}
        currentUser={user}
      />

      {/* Step-Up Modal for Bulk Action */}
      <StepUpModal
        isOpen={showBulkStepUp}
        onCancel={() => setShowBulkStepUp(false)}
        actionTitle="Generate Bulk Access Codes"
        onSuccess={() => {
          setShowBulkStepUp(false);
          executeBulkIssue();
        }}
      />
    </div>
  );
}

export default AccessCodesPage;
