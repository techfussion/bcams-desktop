/**
 * BCAMS Desktop — Shared Issue Code Dialog
 *
 * Implements single code issuance for SUPER_ADMINISTRATOR and HOD:
 * - Issues an activation code (for INVITED/new account) or reset code (for ACTIVE account)
 * - Requires Step-Up authentication (invokes StepUpModal if elevated token missing)
 * - HOD is restricted to own department and cannot select Super Admin, HOD or out-of-department users
 * - Displays the issued 12-character code ONCE with Copy Code and Print Slip
 * - Memory isolation: Code is kept strictly in component state and cleared upon modal close
 * - Never written to localStorage, sessionStorage, IndexedDB, IPC, or logger
 */

import React, { useState, useEffect, useRef } from 'react';
import { api } from '@/api';
import { printCurrentView } from '@/lib/print';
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
  FamsasLetterhead,
  FamsasDocumentWatermark,
  FamsasLetterheadFooter,
} from '@/components/common/famsas-letterhead';
import {
  Copy,
  Check,
  Printer,
  ShieldAlert,
  Loader2,
  AlertTriangle,
  UserCheck,
  Search,
  X,
} from 'lucide-react';
import { User } from '@/types';
import { copyToClipboard } from '@/lib/clipboard';
import { formatDisplayUsername } from '@/lib/username';

export interface TargetAccountInfo {
  accountId?: string;
  personId?: string;
  username?: string;
  displayUsername?: string;
  identifier?: string;
  role?: string;
  fullName?: string;
  status?: string;
  departmentId?: string;
  departmentName?: string;
}

export interface CandidateItem {
  personId?: string;
  accountId?: string;
  username?: string;
  displayUsername?: string;
  fullName: string;
  identifier: string;
  departmentName?: string;
  departmentId?: string;
  role: string;
  status: string;
  hasActiveCode: boolean;
  eligible: boolean;
  ineligibilityReason?: string;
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
  const [targetRole, setTargetRole] = useState(targetAccount?.role || 'STUDENT');

  // Paginated candidate search state (Batch 6 C3)
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [candidatePage, setCandidatePage] = useState(1);
  const [candidateTotalPages, setCandidateTotalPages] = useState(1);
  const [candidateTotal, setCandidateTotal] = useState(0);
  const [searchResults, setSearchResults] = useState<CandidateItem[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [selectedCandidate, setSelectedCandidate] = useState<CandidateItem | null>(null);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [issuedResult, setIssuedResult] = useState<{
    code: string;
    expiresAt: string;
    isReset: boolean;
    role: string;
    username: string;
    displayUsername?: string;
    identifier?: string;
    status: string;
  } | null>(null);

  const [copied, setCopied] = useState(false);
  const [showStepUp, setShowStepUp] = useState(false);

  const searchTimerRef = useRef<NodeJS.Timeout | null>(null);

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
    setSelectedCandidate(null);
    setSearchQuery('');
    setIsSearchOpen(false);
    setCandidatePage(1);
    setCandidateTotalPages(1);
    setCandidateTotal(0);
    setSearchResults([]);
    onClose();
  };

  // Debounced / focus-triggered candidate search (Batch 6 C3)
  useEffect(() => {
    if (!isOpen || targetAccount) {
      return;
    }

    const trimmed = searchQuery.trim();
    if (!trimmed && !isSearchOpen) {
      setSearchResults([]);
      setIsSearching(false);
      return;
    }

    if (searchTimerRef.current) {
      clearTimeout(searchTimerRef.current);
    }

    setIsSearching(true);
    const delayMs = trimmed ? 250 : 0;
    searchTimerRef.current = setTimeout(async () => {
      try {
        const res = await api.searchCandidates({
          q: trimmed || undefined,
          role: targetRole === 'STUDENT' ? 'CAPTURER' : targetRole,
          departmentId: isHod ? currentUser?.departmentId : undefined,
          page: candidatePage,
          limit: 10,
        });
        setSearchResults(res?.results || []);
        setCandidateTotal(typeof res?.total === 'number' ? res.total : (res?.results?.length || 0));
        setCandidateTotalPages(res?.totalPages || 1);
      } catch {
        setSearchResults([]);
      } finally {
        setIsSearching(false);
      }
    }, delayMs);

    return () => {
      if (searchTimerRef.current) {
        clearTimeout(searchTimerRef.current);
      }
    };
  }, [searchQuery, isSearchOpen, candidatePage, targetRole, isOpen, targetAccount, isHod, currentUser?.departmentId]);

  const executeIssueCode = async () => {
    setError(null);
    setIsSubmitting(true);

    try {
      const payload: {
        accountId?: string;
        personId?: string;
      } = {};

      if (targetAccount?.accountId && targetAccount?.personId) {
        payload.accountId = targetAccount.accountId;
        payload.personId = targetAccount.personId;
      } else if (targetAccount?.accountId) {
        payload.accountId = targetAccount.accountId;
      } else if (targetAccount?.personId) {
        payload.personId = targetAccount.personId;
      } else if (selectedCandidate) {
        if (!selectedCandidate.eligible) {
          setError(selectedCandidate.ineligibilityReason || 'Candidate is not eligible for access code issuance.');
          setIsSubmitting(false);
          return;
        }
        if (selectedCandidate.accountId && selectedCandidate.personId) {
          payload.accountId = selectedCandidate.accountId;
          payload.personId = selectedCandidate.personId;
        } else if (selectedCandidate.accountId) {
          payload.accountId = selectedCandidate.accountId;
        } else if (selectedCandidate.personId) {
          payload.personId = selectedCandidate.personId;
        }
      } else if (searchQuery.trim()) {
        const query = searchQuery.trim();
        const queryLower = query.toLowerCase();
        const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(query);

        if (isUuid) {
          payload.accountId = query;
        } else {
          let candidateMatch: CandidateItem | null = null;
          try {
            const candidateRes = await api.searchCandidates({
              q: query,
              role: targetRole === 'STUDENT' ? 'CAPTURER' : targetRole,
              departmentId: isHod ? currentUser?.departmentId : undefined,
              page: 1,
              limit: 10,
            });
            const matches = candidateRes?.results || [];
            const exactMatches = matches.filter(
              (m) =>
                m.identifier?.toLowerCase() === queryLower ||
                m.username?.toLowerCase() === queryLower ||
                m.fullName?.toLowerCase() === queryLower
            );

            if (exactMatches.length === 1) {
              candidateMatch = exactMatches[0];
            } else if (exactMatches.length > 1 || matches.length > 1) {
              setError(`Multiple records match identifier "${query}". Please contact an administrator.`);
              setIsSubmitting(false);
              return;
            } else if (matches.length === 1) {
              candidateMatch = matches[0];
            }
          } catch {
            candidateMatch = null;
          }

          if (candidateMatch) {
            if (!candidateMatch.eligible) {
              setError(candidateMatch.ineligibilityReason || 'Candidate is not eligible for access code issuance.');
              setIsSubmitting(false);
              return;
            }
            if (candidateMatch.accountId) {
              payload.accountId = candidateMatch.accountId;
            } else if (candidateMatch.personId) {
              payload.personId = candidateMatch.personId;
            }
          } else {
            const roleFetchers: Record<string, () => Promise<any[]>> = {
              CAPTURER: () => api.getStudents().catch(() => []),
              STUDENT: () => api.getStudents().catch(() => []),
              LECTURER: () => api.getLecturers().catch(() => []),
              STAFF: () => api.getStaff().catch(() => []),
            };
            const fetchRecords = roleFetchers[targetRole];
            if (fetchRecords) {
              const records = await fetchRecords();
              const matches = records.filter((rec: any) =>
                [rec.matricNumber, rec.staffNumber, rec.fullName].some(
                  (v) => typeof v === 'string' && v.trim().toLowerCase() === queryLower
                )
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
              if (match.personId) {
                payload.personId = match.personId;
              } else if (match.id) {
                payload.accountId = match.id;
              }
            }
          }
        }
      }

      if (!payload.accountId && !payload.personId) {
        setError('Please search for and select an eligible account holder.');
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
        displayUsername: (res as any).displayUsername,
        identifier: (res as any).identifier || selectedCandidate?.identifier || targetAccount?.identifier,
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
    const ok = await copyToClipboard(issuedResult.code);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const handlePrintSlip = () => {
    void printCurrentView('One-Time Access Code Slip');
  };

  const roleOptions = [
    { value: 'STUDENT', label: 'Session Capturer' },
    { value: 'LECTURER', label: 'Lecturer' },
    { value: 'STAFF', label: 'Staff' },
  ];

  return (
    <>
      <Dialog open={isOpen} onOpenChange={(open) => { if (!open) handleClose(); }}>
        <DialogContent className="max-w-md rounded-lg bg-background border-border text-foreground p-6 print:border-none print:shadow-none print:p-0">
          <DialogHeader className="print:hidden">
            <div className="flex items-center gap-3">
              <div className="text-left">
                <DialogTitle className="text-base font-semibold text-foreground">
                  {issuedResult ? 'Access Code Generated' : 'Issue One-Time Access Code'}
                </DialogTitle>
                <DialogDescription className="text-muted-foreground text-xs mt-0.5">
                  {issuedResult
                    ? 'Provide this one-time access code to the authorized account holder.'
                    : 'Generates a secure 12-character one-time access code.'}
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>

          {error && (
            <div className="p-3 bg-destructive/10 border border-destructive/20 rounded-md text-destructive text-xs flex items-start gap-2 my-2 print:hidden">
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
                <div className="p-5 bg-muted/40 border border-border rounded-md text-center space-y-3">
                  <div className="flex items-center justify-center gap-2">
                    <span className="text-xs uppercase font-semibold tracking-wide text-muted-foreground">
                      {issuedResult.isReset ? 'Password Reset Code' : 'Activation Code'}
                    </span>
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-primary/10 text-primary font-mono font-medium">
                      {issuedResult.role}
                    </span>
                  </div>

                  {/* Code is rendered exactly as issued by the server — never reformatted */}
                  <div className="py-1">
                    <span className="font-mono text-2xl font-bold tracking-widest text-primary select-all break-all">
                      {issuedResult.code}
                    </span>
                  </div>

                  <div className="flex items-center justify-between text-xs text-muted-foreground border-t border-border pt-3">
                    <span>
                      Account:{' '}
                      <span className="font-mono text-foreground font-semibold">
                        {formatDisplayUsername(
                          issuedResult.displayUsername || issuedResult.username,
                          issuedResult.identifier,
                          issuedResult.role,
                        )}
                      </span>
                    </span>
                    <span>
                      Expires:{' '}
                      <span className="text-foreground font-semibold">
                        {new Date(issuedResult.expiresAt).toLocaleString(undefined, {
                          dateStyle: 'medium',
                          timeStyle: 'short',
                        })}
                      </span>
                    </span>
                  </div>
                </div>

                <div className="p-3 bg-warning-50 border border-warning-200 rounded-md text-warning-800 text-xs flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-warning-600 flex-shrink-0 mt-0.5" />
                  <p>
                    <strong>Single-Use Security Notice:</strong> This code is shown only once and will never be
                    displayed again. It is cancelled automatically after 5 incorrect redemption attempts.
                  </p>
                </div>

                <div className="flex gap-2 pt-1">
                  <Button onClick={handleCopyCode} variant="outline" className="flex-1 text-sm h-10">
                    {copied ? (
                      <>
                        <Check className="w-4 h-4 mr-1.5 text-emerald-600" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-4 h-4 mr-1.5" />
                        <span>Copy Code</span>
                      </>
                    )}
                  </Button>

                  <Button onClick={handlePrintSlip} variant="outline" className="flex-1 text-sm h-10">
                    <Printer className="w-4 h-4 mr-1.5" />
                    <span>Print Slip</span>
                  </Button>
                </div>
              </div>

              {/* Printable Slip (visible only during window.print()) */}
              <div className="hidden print:block text-black p-4 font-sans relative">
                <FamsasDocumentWatermark />
                <FamsasLetterhead docTitle="Access Credential Slip" />
                <div className="my-4 space-y-1 text-sm relative z-10">
                  <p>
                    <strong>Account:</strong>{' '}
                    {formatDisplayUsername(
                      issuedResult.displayUsername || issuedResult.username,
                      issuedResult.identifier,
                      issuedResult.role,
                    )}
                  </p>
                  <p><strong>Role:</strong> {issuedResult.role}</p>
                  <p><strong>Type:</strong> {issuedResult.isReset ? 'Password Reset' : 'Initial Activation'}</p>
                  <p className="text-2xl font-mono font-bold my-4 p-2 border bg-gray-50">{issuedResult.code}</p>
                  <p><strong>Valid Until:</strong> {new Date(issuedResult.expiresAt).toLocaleString()}</p>
                  <p className="text-xs text-gray-600 mt-4">
                    Instructions: Open the BCAMS desktop application and select &apos;Activate my account&apos;
                    or &apos;Forgot password?&apos; to redeem this code. This code is single-use and valid once.
                  </p>
                </div>
                <FamsasLetterheadFooter
                  docId={`CRED-${formatDisplayUsername(
                    issuedResult.displayUsername || issuedResult.username,
                    issuedResult.identifier,
                    issuedResult.role,
                  )}`}
                  verifyRef="Single-use credential verification"
                />
              </div>
            </div>
          ) : (
            /* ISSUANCE INPUT FORM */
            <div className="space-y-4 my-2">
              {targetAccount ? (
                <div className="p-3 bg-muted/40 border border-border rounded-md space-y-1 text-xs">
                  <div className="text-muted-foreground">Target User:</div>
                  <div className="text-sm font-semibold text-foreground">
                    {targetAccount.fullName ||
                      formatDisplayUsername(
                        targetAccount.displayUsername || targetAccount.username,
                        targetAccount.identifier,
                        targetAccount.role,
                      )}
                  </div>
                  <div className="text-[11px] text-muted-foreground flex flex-wrap gap-3">
                    <span>Role: <strong className="text-foreground">{targetAccount.role}</strong></span>
                    {targetAccount.departmentName && (
                      <span>Department: <strong className="text-foreground">{targetAccount.departmentName}</strong></span>
                    )}
                    <span>Status: <strong className="text-foreground">{targetAccount.status || 'INVITED'}</strong></span>
                  </div>
                </div>
              ) : (
                <>
                  <div className="space-y-1.5">
                    <span className="text-xs font-medium text-foreground">Account Role</span>
                    <div
                      role="group"
                      aria-label="Account role"
                      className="flex gap-1 p-1 bg-muted rounded-md"
                    >
                      {roleOptions.map((opt) => {
                        const active = targetRole === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            aria-pressed={active}
                            onClick={() => {
                              setTargetRole(opt.value);
                              setSelectedCandidate(null);
                              setSearchQuery('');
                              setCandidatePage(1);
                              if (error) setError(null);
                            }}
                            className={`flex-1 h-9 rounded text-xs transition-colors ${active
                              ? 'bg-background text-primary font-semibold shadow-sm'
                              : 'text-muted-foreground font-medium hover:text-foreground'
                              }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {selectedCandidate ? (
                    /* SELECTED CANDIDATE CARD */
                    <div className="p-3 bg-muted/50 border border-border rounded-lg space-y-2 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-foreground text-sm">
                          {selectedCandidate.fullName}
                        </span>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setSelectedCandidate(null)}
                          className="h-6 px-2 text-xs text-muted-foreground hover:text-foreground"
                        >
                          <X className="w-3.5 h-3.5 mr-1" />
                          Change
                        </Button>
                      </div>

                      <div className="text-muted-foreground space-y-0.5 text-[11px]">
                        <div>
                          Identifier:{' '}
                          <strong className="text-foreground">
                            {formatDisplayUsername(
                              selectedCandidate.displayUsername || selectedCandidate.identifier,
                              selectedCandidate.identifier,
                              selectedCandidate.role,
                            )}
                          </strong>
                        </div>
                        <div>Department: <strong className="text-foreground">{selectedCandidate.departmentName || 'None'}</strong></div>
                        <div>Role: <strong className="text-foreground">{selectedCandidate.role}</strong></div>
                      </div>

                      {selectedCandidate.hasActiveCode && (
                        <div className="p-2 bg-amber-500/10 border border-amber-500/20 text-amber-700 text-[11px] rounded flex items-center gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-600" />
                          <span>This account already has an active access code. Issuing will replace it.</span>
                        </div>
                      )}
                    </div>
                  ) : (
                    /* PAGINATED CANDIDATE SEARCH INPUT */
                    <div className="space-y-1.5">
                      <label htmlFor="candidate-search" className="text-xs font-medium text-foreground block">
                        Find Candidate Account
                      </label>

                      <div className="relative">
                        <Search className="w-4 h-4 absolute left-3 top-3 text-muted-foreground" />
                        <Input
                          id="candidate-search"
                          placeholder="e.g. CSC/2023/001, STF-102, or username"
                          value={searchQuery}
                          onFocus={() => setIsSearchOpen(true)}
                          onClick={() => setIsSearchOpen(true)}
                          onChange={(e) => {
                            setSearchQuery(e.target.value);
                            setCandidatePage(1);
                            setIsSearchOpen(true);
                            if (selectedCandidate) setSelectedCandidate(null);
                            if (error) setError(null);
                          }}
                          className="text-sm h-10 pl-9 pr-8"
                        />
                        {isSearching && (
                          <Loader2 className="w-4 h-4 absolute right-3 top-3 text-muted-foreground animate-spin" />
                        )}
                      </div>

                      {/* CANDIDATE RESULTS DROPDOWN (Focus-loaded paginated list + search results) */}
                      {(isSearchOpen || searchQuery.trim().length > 0) && (
                        <div className="border border-border rounded-md bg-card max-h-56 overflow-y-auto divide-y divide-border shadow-sm text-xs mt-1">
                          {searchResults.length === 0 && !isSearching ? (
                            <div className="p-3 text-center text-muted-foreground text-[11px]">
                              No matching candidates found.
                            </div>
                          ) : (
                            <>
                              {searchResults.map((cand) => {
                                const key = cand.accountId || cand.personId || cand.identifier;
                                const candDisplayId = formatDisplayUsername(
                                  cand.displayUsername || cand.username || cand.identifier,
                                  cand.identifier,
                                  cand.role,
                                );
                                return (
                                  <div
                                    key={key}
                                    onClick={() => {
                                      if (cand.eligible) {
                                        setSelectedCandidate(cand);
                                        setSearchQuery('');
                                        setIsSearchOpen(false);
                                        setSearchResults([]);
                                        setError(null);
                                      }
                                    }}
                                    className={`p-2.5 flex items-center justify-between transition-colors ${cand.eligible
                                        ? 'hover:bg-muted cursor-pointer'
                                        : 'opacity-50 bg-muted/20 cursor-not-allowed'
                                      }`}
                                    title={cand.ineligibilityReason}
                                  >
                                    <div className="space-y-0.5 pr-2">
                                      <div className="font-semibold text-foreground">
                                        {cand.fullName} — <span className="font-mono text-primary">{candDisplayId}</span>
                                      </div>
                                      <div className="text-[11px] text-muted-foreground">
                                        {cand.departmentName || 'No Department'} • {cand.role}
                                      </div>
                                    </div>

                                    <div className="shrink-0 flex items-center gap-1.5">
                                      {cand.hasActiveCode && (
                                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-600 border border-amber-500/20">
                                          Active Code
                                        </span>
                                      )}
                                      {!cand.eligible ? (
                                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-destructive/10 text-destructive border border-destructive/20">
                                          {cand.ineligibilityReason || 'Ineligible'}
                                        </span>
                                      ) : (
                                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-600 border border-emerald-500/20">
                                          Select
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                );
                              })}
                              {(candidateTotalPages > 1 || candidatePage > 1) && (
                                <div className="flex items-center justify-between px-2.5 py-1.5 bg-muted/30 text-[11px] text-muted-foreground sticky bottom-0">
                                  <span>
                                    Page {candidatePage} of {candidateTotalPages} ({candidateTotal} total)
                                  </span>
                                  <div className="flex items-center gap-1">
                                    <Button
                                      type="button"
                                      variant="outline"
                                      size="sm"
                                      className="h-6 px-2 text-[11px]"
                                      disabled={candidatePage <= 1 || isSearching}
                                      onClick={() => setCandidatePage((p) => Math.max(1, p - 1))}
                                    >
                                      Prev
                                    </Button>
                                    <Button
                                      type="button"
                                      variant="outline"
                                      size="sm"
                                      className="h-6 px-2 text-[11px]"
                                      disabled={candidatePage >= candidateTotalPages || isSearching}
                                      onClick={() => setCandidatePage((p) => Math.min(candidateTotalPages, p + 1))}
                                    >
                                      Next
                                    </Button>
                                  </div>
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      )}

                      <p className="text-[11px] text-muted-foreground">
                        {isHod
                          ? 'Department Heads can issue codes for lecturers, staff, and session capturers in their own department.'
                          : 'Access codes can be issued for lecturers, staff members, and designated student session capturers.'}
                      </p>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          <DialogFooter className="pt-2 print:hidden">
            {issuedResult ? (
              <Button onClick={handleClose} className="w-full text-sm h-10">
                Done
              </Button>
            ) : (
              <div className="flex gap-2 w-full justify-end">
                <Button
                  onClick={handleClose}
                  variant="outline"
                  disabled={isSubmitting}
                  className="text-sm h-10 px-5"
                >
                  Cancel
                </Button>
                <Button
                  onClick={executeIssueCode}
                  disabled={isSubmitting || (!targetAccount && !selectedCandidate && !searchQuery.trim())}
                  className="bg-primary hover:bg-primary/90 text-white text-sm h-10 px-5"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
                      <span>Issuing...</span>
                    </>
                  ) : (
                    <>
                      <UserCheck className="w-4 h-4 mr-1.5" />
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