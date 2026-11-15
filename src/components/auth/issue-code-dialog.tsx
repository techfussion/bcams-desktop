/**
 * BCAMS Desktop — Shared Issue Code Dialog (Chunk I1b / Decision B1a)
 *
 * Implements single code issuance for SUPER_ADMINISTRATOR and HOD:
 * - Issues an activation code (for INVITED/new account) or reset code (for ACTIVE account)
 * - Requires Step-Up authentication (invokes StepUpModal if elevated token missing)
 * - HOD is restricted to own department and cannot select Super Admin, HOD or out-of-department users
 * - Displays the issued 12-character code ONCE with Copy Code and Print Slip
 * - Memory isolation: Code is kept strictly in component state and cleared upon modal close
 * - Never written to localStorage, sessionStorage, IndexedDB, IPC, or logger
 */

import React, { useState } from 'react';
import { api } from '@/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { StepUpModal } from '@/components/auth/step-up-modal';
import {
  KeyRound,
  Copy,
  Check,
  Printer,
  ShieldAlert,
  Loader2,
  AlertTriangle,
  UserCheck,
} from 'lucide-react';
import { User } from '@/types';

export interface TargetAccountInfo {
  accountId?: string;
  personId?: string;
  username?: string;
  role?: string;
  fullName?: string;
  status?: string;
  departmentId?: string;
}

export interface IssueCodeDialogProps {
  isOpen: boolean;
  onClose: () => void;
  targetAccount?: TargetAccountInfo | null;
  currentUser?: User | null;
  onSuccess?: () => void;
}

export function IssueCodeDialog({
  isOpen,
  onClose,
  targetAccount,
  currentUser,
  onSuccess,
}: IssueCodeDialogProps) {
  // Input fields when targetAccount is not pre-provided
  const [identifier, setIdentifier] = useState(targetAccount?.username || '');
  const [targetRole, setTargetRole] = useState(targetAccount?.role || 'STUDENT');

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [issuedResult, setIssuedResult] = useState<{
    code: string;
    expiresAt: string;
    isReset: boolean;
    role: string;
    username: string;
    status: string;
  } | null>(null);

  const [copied, setCopied] = useState(false);
  const [showStepUp, setShowStepUp] = useState(false);

  const isHod = Boolean(
    currentUser?.isHOD ||
    currentUser?.role?.toUpperCase() === 'HOD' ||
    currentUser?.roles?.includes('HOD')
  );

  // Close and wipe code from memory immediately
  const handleClose = () => {
    setIssuedResult(null);
    setError(null);
    setCopied(false);
    onClose();
  };

  const executeIssueCode = async () => {
    setError(null);
    setIsSubmitting(true);

    try {
      const payload: {
        accountId?: string;
        personId?: string;
      } = {};

      if (targetAccount?.accountId) {
        payload.accountId = targetAccount.accountId;
      } else if (targetAccount?.personId) {
        payload.personId = targetAccount.personId;
      } else {
        const query = identifier.trim();
        if (!query) {
          setError('Identifier is required. Please provide a matric number or staff number.');
          setIsSubmitting(false);
          return;
        }

        const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(query);
        if (isUuid) {
          payload.accountId = query;
        } else {
          const queryLower = query.toLowerCase();
          if (targetRole === 'CAPTURER' || targetRole === 'STUDENT') {
            const students = await api.getStudents();
            const matches = students.filter(
              (s) =>
                s.matricNumber?.trim().toLowerCase() === queryLower ||
                s.fullName?.trim().toLowerCase() === queryLower
            );
            if (matches.length === 0) {
              setError(`No person found matching identifier "${query}"`);
              setIsSubmitting(false);
              return;
            }
            if (matches.length > 1) {
              setError(`Multiple records match identifier "${query}". Please contact an administrator.`);
              setIsSubmitting(false);
              return;
            }
            const match = matches[0];
            if (targetRole === 'CAPTURER' && match.captureCapability !== 'session_capture') {
              setError(`Student "${match.fullName}" is not a designated Session Capturer.`);
              setIsSubmitting(false);
              return;
            }
            if (!match.personId && !match.id) {
              setError(`No person ID found for capturer "${query}"`);
              setIsSubmitting(false);
              return;
            }
            if (match.personId) {
              payload.personId = match.personId;
            } else {
              payload.accountId = match.id;
            }
          } else if (targetRole === 'LECTURER') {
            const lecturers = await api.getLecturers();
            const matches = lecturers.filter(
              (l) => l.staffNumber?.trim().toLowerCase() === queryLower
            );
            if (matches.length === 0) {
              setError(`No person found matching identifier "${query}"`);
              setIsSubmitting(false);
              return;
            }
            if (matches.length > 1) {
              setError(`Multiple records match identifier "${query}". Please contact an administrator.`);
              setIsSubmitting(false);
              return;
            }
            const match = matches[0];
            if (!match.personId) {
              setError(`No person ID found for lecturer "${query}"`);
              setIsSubmitting(false);
              return;
            }
            payload.personId = match.personId;
          } else if (targetRole === 'STAFF') {
            const staffList = await api.getStaff();
            const matches = staffList.filter(
              (st) => st.staffNumber?.trim().toLowerCase() === queryLower
            );
            if (matches.length === 0) {
              setError(`No person found matching identifier "${query}"`);
              setIsSubmitting(false);
              return;
            }
            if (matches.length > 1) {
              setError(`Multiple records match identifier "${query}". Please contact an administrator.`);
              setIsSubmitting(false);
              return;
            }
            const match = matches[0];
            if (!match.personId) {
              setError(`No person ID found for staff member "${query}"`);
              setIsSubmitting(false);
              return;
            }
            payload.personId = match.personId;
          } else {
            interface AdminUserRecord {
              id?: string;
              username?: string;
              email?: string;
              personId?: string;
            }
            let admins: AdminUserRecord[] = [];
            try {
              admins = await api.getAdminUsers();
            } catch {
              admins = [];
            }
            const matches = admins.filter(
              (a) => a.username?.trim().toLowerCase() === queryLower
            );
            if (matches.length === 0) {
              setError(`No person found matching identifier "${query}"`);
              setIsSubmitting(false);
              return;
            }
            if (matches.length > 1) {
              setError(`Multiple records match identifier "${query}". Please contact an administrator.`);
              setIsSubmitting(false);
              return;
            }
            const match = matches[0];
            if (match.id) {
              payload.accountId = match.id;
            } else if (match.personId) {
              payload.personId = match.personId;
            } else {
              setError(`No account or person ID found for "${query}"`);
              setIsSubmitting(false);
              return;
            }
          }
        }
      }

      if (!payload.accountId && !payload.personId) {
        setError(`No person found matching identifier "${identifier.trim()}"`);
        setIsSubmitting(false);
        return;
      }

      const res = await api.issueCode(payload);

      setIssuedResult({
        code: res.code,
        expiresAt: res.expiresAt,
        isReset: res.isReset,
        role: res.role,
        username: res.username,
        status: res.status,
      });

      if (onSuccess) onSuccess();
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : String(err);
      const errObj = typeof err === 'object' && err !== null ? (err as Record<string, unknown>) : null;
      const status = errObj ? errObj.status : undefined;
      if (
        errMsg.includes('STEP_UP_REQUIRED') ||
        (status === 403 && errMsg.toLowerCase().includes('step-up'))
      ) {
        setShowStepUp(true);
        return;
      }

      setError(errMsg || 'Failed to issue code. Server refused request.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCopyCode = async () => {
    if (!issuedResult?.code) return;
    try {
      await navigator.clipboard.writeText(issuedResult.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback
    }
  };

  const handlePrintSlip = () => {
    window.print();
  };

  return (
    <>
      <Dialog open={isOpen} onOpenChange={(open) => { if (!open) handleClose(); }}>
        <DialogContent className="max-w-md bg-background border-border text-foreground p-6 print:border-none print:shadow-none print:p-0">
          <DialogHeader className="print:hidden">
            <div className="flex items-center space-x-2">
              <div className="p-2 rounded-lg bg-primary/10 text-primary">
                <KeyRound className="w-5 h-5" />
              </div>
              <div>
                <DialogTitle className="text-lg font-bold text-foreground">
                  {issuedResult ? 'Access Code Generated' : 'Issue One-Time Access Code'}
                </DialogTitle>
                <DialogDescription className="text-muted-foreground text-xs mt-0.5">
                  {issuedResult
                    ? 'Provide this one-time access code to the authorized account holder.'
                    : 'Generates a secure 12-character Crockford Base32 one-time access code.'}
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>

          {error && (
            <div className="p-3 bg-destructive/10 border border-destructive/20 rounded-lg text-destructive text-xs flex items-start space-x-2 my-2 print:hidden">
              <ShieldAlert className="w-4 h-4 text-destructive flex-shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-semibold">Server Refusal:</p>
                <p>{error}</p>
              </div>
            </div>
          )}

          {issuedResult ? (
            /* ISSUED RESULT VIEW */
            <div className="my-2">
              <div className="space-y-4 print:hidden">
                <div className="p-4 bg-muted/40 border border-border rounded-xl text-center space-y-2">
                  <div className="flex items-center justify-center gap-2">
                    <span className="text-xs uppercase font-semibold text-muted-foreground">
                      {issuedResult.isReset ? 'Password Reset Code' : 'Activation Code'}
                    </span>
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-primary-50 text-primary-700 font-mono font-medium">
                      {issuedResult.role}
                    </span>
                  </div>

                  <div className="py-2">
                    <span className="font-mono text-2xl font-bold tracking-widest text-primary select-all">
                      {issuedResult.code}
                    </span>
                  </div>

                  <div className="text-[11px] text-muted-foreground">
                    Target Account:{' '}
                    <span className="font-mono text-foreground font-semibold">{issuedResult.username}</span>
                  </div>

                  <div className="text-[11px] text-muted-foreground">
                    Expires:{' '}
                    {new Date(issuedResult.expiresAt).toLocaleString(undefined, {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    })}
                  </div>
                </div>

                <div className="p-3 bg-warning-50 border border-warning-200 rounded-lg text-warning-800 text-xs flex items-start space-x-2">
                  <AlertTriangle className="w-4 h-4 text-warning-600 flex-shrink-0 mt-0.5" />
                  <p>
                    <strong>Single-Use Security Notice:</strong> This code is shown only once and will never be
                    displayed again. It is cancelled automatically after 5 incorrect redemption attempts.
                  </p>
                </div>

                <div className="flex gap-2 pt-2">
                  <Button
                    onClick={handleCopyCode}
                    variant="outline"
                    className="flex-1 text-xs h-9"
                  >
                    {copied ? (
                      <>
                        <Check className="w-3.5 h-3.5 mr-1.5 text-emerald-600" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 mr-1.5" />
                        <span>Copy Code</span>
                      </>
                    )}
                  </Button>

                  <Button
                    onClick={handlePrintSlip}
                    variant="outline"
                    className="flex-1 text-xs h-9"
                  >
                    <Printer className="w-3.5 h-3.5 mr-1.5" />
                    <span>Print Slip</span>
                  </Button>
                </div>
              </div>

              {/* Printable Slip (visible only during window.print()) */}
              <div className="hidden print:block text-black p-4 font-sans">
                <h2 className="text-xl font-bold border-b pb-2">BCAMS — Access Credential Slip</h2>
                <div className="my-4 space-y-1 text-sm">
                  <p><strong>Account:</strong> {issuedResult.username}</p>
                  <p><strong>Role:</strong> {issuedResult.role}</p>
                  <p><strong>Type:</strong> {issuedResult.isReset ? 'Password Reset' : 'Initial Activation'}</p>
                  <p className="text-2xl font-mono font-bold my-4 p-2 border bg-gray-50">{issuedResult.code}</p>
                  <p><strong>Valid Until:</strong> {new Date(issuedResult.expiresAt).toLocaleString()}</p>
                  <p className="text-xs text-gray-600 mt-4">
                    Instructions: Open the BCAMS desktop application and select &apos;Activate my account&apos;
                    or &apos;Forgot password?&apos; to redeem this code. This code is single-use and valid once.
                  </p>
                </div>
              </div>
            </div>
          ) : (
            /* ISSUANCE INPUT FORM */
            <div className="space-y-4 my-2">
              {targetAccount ? (
                <div className="p-3 bg-muted/40 border border-border rounded-lg space-y-1 text-xs">
                  <div className="text-muted-foreground">Target User:</div>
                  <div className="text-sm font-semibold text-foreground">
                    {targetAccount.fullName || targetAccount.username}
                  </div>
                  <div className="text-[11px] text-muted-foreground flex gap-2">
                    <span>Role: <strong className="text-foreground">{targetAccount.role}</strong></span>
                    <span>Status: <strong className="text-foreground">{targetAccount.status || 'INVITED'}</strong></span>
                  </div>
                </div>
              ) : (
                <>
                  <div className="space-y-1.5">
                    <label htmlFor="issue-identifier" className="text-xs font-medium text-foreground">
                      Person Identifier (Matric Number, Staff Number, or Username)
                    </label>
                    <Input
                      id="issue-identifier"
                      placeholder="e.g. CSC/2023/001, STF-102, or username"
                      value={identifier}
                      onChange={(e) => {
                        setIdentifier(e.target.value);
                        if (error) setError(null);
                      }}
                      className="text-xs h-9"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="issue-role" className="text-xs font-medium text-foreground">
                      Account Role
                    </label>
                    <select
                      id="issue-role"
                      value={targetRole}
                      onChange={(e) => setTargetRole(e.target.value)}
                      className="w-full bg-background border border-input text-foreground text-xs h-9 rounded-md px-3 py-1 focus:outline-none focus:ring-1 focus:ring-primary"
                    >
                      <option value="STUDENT">Session Capturer</option>
                      <option value="LECTURER">Lecturer</option>
                      <option value="STAFF">Staff</option>
                    </select>
                    <p className="text-[11px] text-muted-foreground">
                      {isHod
                        ? 'Department Heads can issue codes for lecturers, staff, and session capturers in their own department.'
                        : 'Access codes can be issued for lecturers, staff members, and designated student session capturers.'}
                    </p>
                  </div>
                </>
              )}
            </div>
          )}

          <DialogFooter className="pt-2 print:hidden">
            {issuedResult ? (
              <Button
                onClick={handleClose}
                className="w-full text-xs h-9"
              >
                Done
              </Button>
            ) : (
              <div className="flex gap-2 w-full justify-end">
                <Button
                  onClick={handleClose}
                  variant="outline"
                  disabled={isSubmitting}
                  className="text-xs h-9"
                >
                  Cancel
                </Button>
                <Button
                  onClick={executeIssueCode}
                  disabled={isSubmitting || (!targetAccount && !identifier.trim())}
                  className="bg-primary hover:bg-primary/90 text-white text-xs h-9"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                      <span>Issuing...</span>
                    </>
                  ) : (
                    <>
                      <UserCheck className="w-3.5 h-3.5 mr-1.5" />
                      <span>Issue Code</span>
                    </>
                  )}
                </Button>
              </div>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Step-Up Modal when elevated authorization is required */}
      <StepUpModal
        isOpen={showStepUp}
        onCancel={() => setShowStepUp(false)}
        actionTitle="Issue Access Code"
        onSuccess={() => {
          setShowStepUp(false);
          executeIssueCode();
        }}
      />
    </>
  );
}

export default IssueCodeDialog;
