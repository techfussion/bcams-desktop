/**
 * Academia — Academic Sessions & Annual Bulk Progression Tab
 */
import React, { useState, useEffect } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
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
import { api } from '@/api';
import { useToast } from '@/hooks';
import type {
  AcademicSession,
  BulkProgressionPreview,
  BulkProgressionResult,
  Student,
} from '@/types';
import {
  CheckCircle2, ArrowRight,
  Plus, Play, Loader2, Edit2,
} from 'lucide-react';

interface SessionsProgressionTabProps {
  sessions: AcademicSession[];
  students: Student[];
  onRefresh: () => Promise<void>;
}

export function SessionsProgressionTab({
  sessions,
  students: _students,
  onRefresh,
}: SessionsProgressionTabProps) {
  const { toast } = useToast();

  // Active current session
  const currentSession = sessions.find((s) => s.isCurrent) || sessions[0];

  // Create Session dialog state
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [newSessionName, setNewSessionName] = useState('');
  const [newStartDate, setNewStartDate] = useState('');
  const [newEndDate, setNewEndDate] = useState('');
  const [newIsCurrent, setNewIsCurrent] = useState(false);
  const [isCreatingSession, setIsCreatingSession] = useState(false);

  // Edit Session dialog state
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [editingSession, setEditingSession] = useState<AcademicSession | null>(null);
  const [editName, setEditName] = useState('');
  const [editStartDate, setEditStartDate] = useState('');
  const [editEndDate, setEditEndDate] = useState('');
  const [isUpdatingSession, setIsUpdatingSession] = useState(false);

  // Bulk Progression State (Annual progression between academic sessions)
  // Authoritative rule: target session MUST be chronologically SUBSEQUENT to currentSession
  const parseStartYear = (name: string): number => {
    const match = name?.match(/^(\d{4})\/\d{4}/);
    return match ? parseInt(match[1], 10) : 0;
  };

  const currentStartYear = currentSession ? parseStartYear(currentSession.name) : 0;
  const candidateTargets = sessions
    .filter((s) => {
      if (s.id === currentSession?.id || s.name === currentSession?.name) return false;
      const sessYear = parseStartYear(s.name);
      if (currentStartYear > 0 && sessYear > 0) {
        return sessYear > currentStartYear;
      }
      if (s.startDate && currentSession?.startDate) {
        return new Date(s.startDate).getTime() > new Date(currentSession.startDate).getTime();
      }
      return false;
    })
    .sort((a, b) => {
      const yA = parseStartYear(a.name) || (a.startDate ? new Date(a.startDate).getTime() : 0);
      const yB = parseStartYear(b.name) || (b.startDate ? new Date(b.startDate).getTime() : 0);
      return yA - yB;
    });

  const targets = candidateTargets;
  const [targetSessionId, setTargetSessionId] = useState<string>(
    targets[0]?.id || targets[0]?.name || ''
  );

  useEffect(() => {
    if (targets.length > 0 && (!targetSessionId || !targets.some(t => t.id === targetSessionId || t.name === targetSessionId))) {
      setTargetSessionId(targets[0].id || targets[0].name);
    }
  }, [targets, targetSessionId]);
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [previewData, setPreviewData] = useState<BulkProgressionPreview | null>(null);
  const [isExecuting, setIsExecuting] = useState(false);
  const [executionResult, setExecutionResult] = useState<BulkProgressionResult | null>(null);

  const formatErrorMessage = (err: any): string => {
    if (err?.data?.message) {
      return Array.isArray(err.data.message) ? err.data.message.join('; ') : String(err.data.message);
    }
    if (err?.message) return String(err.message);
    return 'Operation failed';
  };

  // Open Edit Modal for a session
  const openEditModal = (session: AcademicSession) => {
    setEditingSession(session);
    setEditName(session.name);
    setEditStartDate(session.startDate ? session.startDate.split('T')[0] : '');
    setEditEndDate(session.endDate ? session.endDate.split('T')[0] : '');
    setIsEditModalOpen(true);
  };

  // Create Academic Session
  const handleCreateSession = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = newSessionName.trim();
    if (!trimmedName) {
      toast({
        title: 'Validation Error',
        description: 'Session name is required.',
        variant: 'destructive',
      });
      return;
    }

    if (!/^\d{4}\/\d{4}$/.test(trimmedName)) {
      toast({
        title: 'Invalid Format',
        description: 'Session name must be in format YYYY/YYYY (e.g. 2027/2028).',
        variant: 'destructive',
      });
      return;
    }

    const [y1, y2] = trimmedName.split('/').map(Number);
    if (y2 !== y1 + 1) {
      toast({
        title: 'Invalid Academic Year',
        description: 'Session must span consecutive years (e.g. 2027/2028).',
        variant: 'destructive',
      });
      return;
    }

    if (!newStartDate || !newEndDate) {
      toast({
        title: 'Missing Dates',
        description: 'Start date and end date are required.',
        variant: 'destructive',
      });
      return;
    }

    if (new Date(newStartDate) >= new Date(newEndDate)) {
      toast({
        title: 'Invalid Date Range',
        description: 'Start date must be before end date.',
        variant: 'destructive',
      });
      return;
    }

    setIsCreatingSession(true);
    try {
      await api.createAcademicSession({
        name: trimmedName,
        startDate: new Date(newStartDate).toISOString(),
        endDate: new Date(newEndDate).toISOString(),
        isCurrent: newIsCurrent,
      });

      toast({
        title: 'Academic Session Established',
        description: `Session ${trimmedName} created successfully. Historical student data unchanged.`,
        variant: 'success',
      });

      setIsCreateModalOpen(false);
      setNewSessionName('');
      setNewStartDate('');
      setNewEndDate('');
      setNewIsCurrent(false);
      await onRefresh();
    } catch (err: any) {
      toast({
        title: 'Creation Failed',
        description: formatErrorMessage(err),
        variant: 'destructive',
      });
    } finally {
      setIsCreatingSession(false);
    }
  };

  // Update Academic Session
  const handleUpdateSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSession) return;
    const trimmedName = editName.trim();

    if (!trimmedName) {
      toast({
        title: 'Validation Error',
        description: 'Session name is required.',
        variant: 'destructive',
      });
      return;
    }

    if (!/^\d{4}\/\d{4}$/.test(trimmedName)) {
      toast({
        title: 'Invalid Format',
        description: 'Session name must be in format YYYY/YYYY (e.g. 2027/2028).',
        variant: 'destructive',
      });
      return;
    }

    const [y1, y2] = trimmedName.split('/').map(Number);
    if (y2 !== y1 + 1) {
      toast({
        title: 'Invalid Academic Year',
        description: 'Session must span consecutive years (e.g. 2027/2028).',
        variant: 'destructive',
      });
      return;
    }

    if (!editStartDate || !editEndDate) {
      toast({
        title: 'Missing Dates',
        description: 'Start date and end date are required.',
        variant: 'destructive',
      });
      return;
    }

    if (new Date(editStartDate) >= new Date(editEndDate)) {
      toast({
        title: 'Invalid Date Range',
        description: 'Start date must be before end date.',
        variant: 'destructive',
      });
      return;
    }

    setIsUpdatingSession(true);
    try {
      await api.updateAcademicSession(editingSession.id, {
        name: trimmedName,
        startDate: new Date(editStartDate).toISOString(),
        endDate: new Date(editEndDate).toISOString(),
      });

      toast({
        title: 'Academic Session Updated',
        description: `Session ${trimmedName} updated successfully.`,
        variant: 'success',
      });

      setIsEditModalOpen(false);
      setEditingSession(null);
      await onRefresh();
    } catch (err: any) {
      toast({
        title: 'Update Failed',
        description: formatErrorMessage(err),
        variant: 'destructive',
      });
    } finally {
      setIsUpdatingSession(false);
    }
  };

  // Set Current Session
  const handleSetCurrentSession = async (session: AcademicSession) => {
    try {
      await api.setCurrentAcademicSession(session.id);
      toast({
        title: 'Active Session Updated',
        description: `${session.name} is now the active institutional session.`,
        variant: 'success',
      });
      await onRefresh();
    } catch (err: any) {
      toast({
        title: 'Error',
        description: formatErrorMessage(err),
        variant: 'destructive',
      });
    }
  };

  // Generate Progression Preview
  const handlePreviewProgression = async () => {
    if (!currentSession) {
      toast({
        title: 'No Active Session',
        description: 'An active academic session is required as the progression source.',
        variant: 'destructive',
      });
      return;
    }
    if (!targetSessionId) {
      toast({
        title: 'Target Required',
        description: 'Please select a target academic session.',
        variant: 'destructive',
      });
      return;
    }

    setIsPreviewing(true);
    setExecutionResult(null);
    try {
      const preview = await api.previewBulkProgression(currentSession.id, targetSessionId);
      setPreviewData(preview);
    } catch (err: any) {
      toast({
        title: 'Preview Failed',
        description: formatErrorMessage(err),
        variant: 'destructive',
      });
    } finally {
      setIsPreviewing(false);
    }
  };

  // Execute Bulk Progression
  const handleExecuteProgression = async () => {
    if (!previewData || !currentSession || !targetSessionId) return;
    setIsExecuting(true);
    try {
      const idempotencyKey = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `prog-${Date.now()}`;
      const result = await api.executeBulkProgression(currentSession.id, targetSessionId, idempotencyKey);
      setExecutionResult(result);
      const progressed = result.progressedCount ?? result.successfulCount ?? 0;
      const graduated = result.graduatedCount ?? 0;
      const destName = result.toSessionName || result.targetSession || targetSessionId;
      toast({
        title: 'Annual Progression Complete',
        description: `Successfully progressed ${progressed} students and graduated ${graduated} students into ${destName}.`,
        variant: 'success',
      });
      setPreviewData(null);
      await onRefresh();
    } catch (err: any) {
      toast({
        title: 'Progression Failed',
        description: formatErrorMessage(err),
        variant: 'destructive',
      });
    } finally {
      setIsExecuting(false);
    }
  };

  const selectedTarget = sessions.find((s) => s.id === targetSessionId || s.name === targetSessionId);

  return (
    <div className="space-y-8">
      {/* ─── SECTION 1: Academic Sessions Management ────────────────────── */}
      <Card className="border border-border shadow-none rounded-xl">
        <CardHeader className="pb-3 border-b border-border/50">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div>
                <CardTitle className="text-sm font-semibold flex items-center gap-2">
                  Academic Sessions & Institutional Calendar
                  {currentSession && (
                    <Badge className="bg-primary text-white text-[10px]">
                      Active: {currentSession.name}
                    </Badge>
                  )}
                </CardTitle>
                <CardDescription className="text-xs">
                  Configure institutional academic sessions. Semesters are scheduled per course offering.
                </CardDescription>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                onClick={() => setIsCreateModalOpen(true)}
                className="text-xs h-8 gap-1.5 bg-primary text-white"
              >
                <Plus className="h-4 w-4" />
                Add Session
              </Button>
            </div>
          </div>
        </CardHeader>

        <CardContent className="p-5">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-4">
            {sessions.map((sess) => (
              <div
                key={sess.id}
                className={`p-3.5 rounded-md border text-xs transition-colors ${sess.isCurrent
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-950 font-medium'
                  : 'bg-white border-border text-foreground hover:bg-slate-50'
                  }`}
              >
                <div className="flex items-center justify-between mb-1.5">
                  <span className="font-bold text-sm">{sess.name}</span>
                  <div className="flex items-center gap-1.5">
                    {sess.isCurrent ? (
                      <Badge className="bg-primary text-white text-[9px] uppercase tracking-wider">
                        Current
                      </Badge>
                    ) : (
                      <Badge variant="outline" className="text-[9px] uppercase tracking-wider">
                        {sess.status || 'Archived'}
                      </Badge>
                    )}
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => openEditModal(sess)}
                      className="h-6 w-6 p-0 text-muted-foreground hover:text-foreground"
                      title="Edit Session"
                    >
                      <Edit2 className="h-3 w-3" />
                    </Button>
                  </div>
                </div>
                <div className="text-[11px] text-muted-foreground space-y-0.5">
                  {sess.startDate && sess.endDate ? (
                    <p>{new Date(sess.startDate).toLocaleDateString()} — {new Date(sess.endDate).toLocaleDateString()}</p>
                  ) : (
                    <p>Standard Institutional Calendar</p>
                  )}
                </div>
                {!sess.isCurrent && (
                  (() => {
                    const parseStartYear = (name: string): number => {
                      const match = name?.match(/^(\d{4})\/\d{4}/);
                      return match ? parseInt(match[1], 10) : 0;
                    };
                    const currentStartYear = currentSession ? parseStartYear(currentSession.name) : 0;
                    const sessYear = parseStartYear(sess.name);
                    const isHistorical = (currentStartYear > 0 && sessYear > 0 && sessYear < currentStartYear) || sess.status?.toLowerCase() === 'archived';

                    if (isHistorical) {
                      return (
                        <div className="w-full mt-2.5 h-7 flex items-center justify-center text-[10px] font-medium text-slate-500 bg-slate-100 rounded">
                          Historical Session (Archived)
                        </div>
                      );
                    }

                    return (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleSetCurrentSession(sess)}
                        className="w-full mt-2.5 h-7 text-[11px] text-primary hover:text-primary hover:bg-emerald-50"
                      >
                        Set as Current Session
                      </Button>
                    );
                  })()
                )}
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* ─── SECTION 2: Annual Academic Progression ─────────────────────── */}
      <Card className="border border-border shadow-none rounded-xl">
        <CardHeader className="pb-3 border-b border-border/50">
          <div className="flex items-center gap-2.5">
            <div>
              <CardTitle className="text-sm font-semibold flex items-center gap-1.5">
                <span>Annual Academic Progression</span>
                <span className="text-xs font-normal text-muted-foreground">(Controlled Bulk Semester Progression)</span>
              </CardTitle>
              <CardDescription className="text-xs">
                Advance active student cohorts into the next academic session. Level advances by +100L or marks final-level students as graduated.
              </CardDescription>
            </div>
          </div>
        </CardHeader>

        <CardContent className="p-5 space-y-5">
          {/* Step 1: Target Selection */}
          <div className="p-4 rounded-md bg-slate-50/70 border border-slate-200/80 space-y-3">
            <span className="font-semibold text-xs text-foreground block">
              1. Select Progression Sessions
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div>
                <label className="text-[11px] font-medium text-foreground block mb-1">
                  Source Academic Session (Active)
                </label>
                <div className="h-8 px-3 rounded-md border border-slate-200 bg-slate-100 flex items-center text-xs text-foreground font-semibold">
                  {currentSession ? `${currentSession.name} (Active)` : 'None'}
                </div>
              </div>

              <div>
                <label className="text-[11px] font-medium text-foreground block mb-1">
                  Target Academic Session *
                </label>
                {targets.length > 0 ? (
                  <Select value={targetSessionId} onValueChange={setTargetSessionId}>
                    <SelectTrigger className="h-8 text-xs bg-white">
                      <SelectValue placeholder="Select target session" />
                    </SelectTrigger>
                    <SelectContent className="text-xs">
                      {targets.map((s) => (
                        <SelectItem key={s.id} value={s.id}>
                          {s.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <div className="h-8 px-3 rounded-md border border-amber-200 bg-amber-50/70 flex items-center text-[11px] text-amber-800">
                    No subsequent session found
                  </div>
                )}
              </div>

              <div className="flex items-end">
                <Button
                  size="sm"
                  onClick={handlePreviewProgression}
                  disabled={isPreviewing || !targetSessionId || !currentSession || targets.length === 0}
                  className="w-full h-8 text-xs gap-1.5 bg-primary text-white"
                >
                  {isPreviewing ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spinner" /> Analyzing...
                    </>
                  ) : (
                    <>
                      <Play className="h-3.5 w-3.5" /> Analyze Progression Impact
                    </>
                  )}
                </Button>
              </div>
            </div>

            <div className="p-2.5 rounded bg-white border border-slate-200 text-muted-foreground text-[11px] space-y-0.5">
              <p className="font-medium text-foreground">Authoritative Institutional Progression Rule:</p>
              <p>• Progression is evaluated annually between academic sessions. Prior enrollments are marked completed. Historical course enrollments and attendance records remain untouched.</p>
            </div>
          </div>

          {/* Step 2: Impact Analysis Preview */}
          {previewData && (
            <div className="space-y-4 pt-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-xs text-foreground">
                  2. Progression Preview Analysis ({currentSession?.name} → {selectedTarget?.name || previewData.toSessionName || targetSessionId})
                </span>
                <Badge variant="outline" className="text-[10px]">
                  Annual Session Evaluation
                </Badge>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="p-3 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-950">
                  <span className="text-[10px] text-emerald-800 uppercase font-semibold block">Eligible to Progress (+100L)</span>
                  <span className="text-xl font-bold text-emerald-700 mt-0.5 block">
                    {previewData.advancingCount ?? previewData.eligibleCount ?? 0}
                  </span>
                </div>
                <div className="p-3 rounded-md bg-blue-50 border border-blue-200 text-blue-950">
                  <span className="text-[10px] text-blue-800 uppercase font-semibold block">Graduating</span>
                  <span className="text-xl font-bold text-blue-700 mt-0.5 block">
                    {previewData.graduatingCount ?? 0}
                  </span>
                </div>
                <div className="p-3 rounded-md bg-white border border-slate-200 text-slate-950">
                  <span className="text-[10px] text-slate-600 uppercase font-semibold block">Already Enrolled</span>
                  <span className="text-xl font-bold text-slate-700 mt-0.5 block">
                    {previewData.alreadyEnrolledCount ?? previewData.alreadyProgressedCount ?? 0}
                  </span>
                </div>
                <div className="p-3 rounded-md bg-slate-50 border border-slate-200 text-foreground">
                  <span className="text-[10px] text-muted-foreground uppercase font-semibold block">Total Registry</span>
                  <span className="text-xl font-bold text-foreground mt-0.5 block">
                    {previewData.totalEvaluated ?? previewData.totalStudents ?? 0}
                  </span>
                </div>
              </div>

              {/* Preview Table of Students */}
              <div className="rounded-md border border-border overflow-hidden max-h-56 overflow-y-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 border-b border-border text-[10px] text-muted-foreground uppercase">
                    <tr>
                      <th className="py-2 px-3">Student</th>
                      <th className="py-2 px-3">Matric No.</th>
                      <th className="py-2 px-3">Level Change</th>
                      <th className="py-2 px-3">Progression Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {previewData.students.map((item) => {
                      const isGraduating = item.action === 'GRADUATED' || item.targetStatus === 'GRADUATED' || item.newStatus === 'GRADUATED';
                      const isProgressed = item.action === 'PROGRESSED' || item.status === 'eligible';
                      const isEnrolled = item.action === 'SKIPPED_ALREADY_ENROLLED' || item.status === 'already_progressed';
                      const fromLevel = item.previousLevel ?? item.currentLevel;
                      const toLevel = item.newLevel ?? item.targetLevel;

                      return (
                        <tr key={item.studentId} className="hover:bg-slate-50">
                          <td className="py-2 px-3 font-medium text-foreground">{item.fullName || item.studentName}</td>
                          <td className="py-2 px-3 font-mono text-muted-foreground">{item.matricNumber}</td>
                          <td className="py-2 px-3">
                            <span className="text-muted-foreground">{fromLevel !== undefined ? `${fromLevel}L` : '—'}</span>
                            <ArrowRight className="inline h-3 w-3 mx-1 text-muted-foreground" />
                            <span className={`font-semibold ${isGraduating ? 'text-blue-600' : 'text-emerald-600'}`}>
                              {isGraduating ? 'Graduated' : toLevel !== undefined ? `${toLevel}L` : '—'}
                            </span>
                          </td>
                          <td className="py-2 px-3">
                            {isGraduating ? (
                              <Badge className="bg-blue-100 text-blue-800 border-blue-200 text-[10px]">
                                Graduating
                              </Badge>
                            ) : isProgressed ? (
                              <Badge className="bg-emerald-100 text-emerald-800 border-emerald-200 text-[10px]">
                                Advance +100L
                              </Badge>
                            ) : isEnrolled ? (
                              <Badge variant="outline" className="bg-slate-100 text-slate-700 border-slate-200 text-[10px]">
                                Already Enrolled
                              </Badge>
                            ) : (
                              <Badge variant="outline" className="bg-amber-50 text-amber-800 border-amber-200 text-[10px]">
                                {item.reason || 'Excluded'}
                              </Badge>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Execution Action */}
              <div className="p-4 rounded-md bg-emerald-50/60 border border-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                <div>
                  <span className="font-semibold text-emerald-950 block">Ready to Execute Bulk Progression</span>
                  <p className="text-[11px] text-emerald-800/90 mt-0.5">
                    Will advance eligible cohorts and establish academic enrollments for {selectedTarget?.name || previewData.toSessionName || targetSessionId}.
                  </p>
                </div>
                <Button
                  size="sm"
                  onClick={handleExecuteProgression}
                  disabled={isExecuting || ((previewData.advancingCount ?? previewData.eligibleCount ?? 0) === 0 && (previewData.graduatingCount ?? 0) === 0)}
                  className="bg-primary hover:bg-primary/90 text-white text-xs gap-1.5 shadow-sm"
                >
                  {isExecuting ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spinner" /> Executing Progression...
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="h-3.5 w-3.5" /> Execute Progression
                    </>
                  )}
                </Button>
              </div>
            </div>
          )}

          {/* Execution Result Summary Card */}
          {executionResult && (
            <div className="p-4 rounded-md bg-slate-50 border border-slate-200 space-y-3 text-xs">
              <div className="flex items-center gap-2 text-emerald-700 font-semibold">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                Annual Academic Progression Successfully Executed
              </div>
              <div className="grid grid-cols-4 gap-2 text-center text-xs">
                <div className="p-2.5 rounded bg-emerald-50 border border-emerald-200">
                  <span className="text-[10px] text-emerald-800 uppercase font-semibold block">Progressed</span>
                  <span className="text-lg font-bold text-emerald-700 mt-0.5 block">
                    {executionResult.progressedCount ?? executionResult.successfulCount ?? 0}
                  </span>
                </div>
                <div className="p-2.5 rounded bg-blue-50 border border-blue-200">
                  <span className="text-[10px] text-blue-800 uppercase font-semibold block">Graduated</span>
                  <span className="text-lg font-bold text-blue-700 mt-0.5 block">
                    {executionResult.graduatedCount ?? 0}
                  </span>
                </div>
                <div className="p-2.5 rounded bg-white border border-slate-200">
                  <span className="text-[10px] text-slate-600 uppercase font-semibold block">Skipped</span>
                  <span className="text-lg font-bold text-slate-700 mt-0.5 block">{executionResult.skippedCount ?? 0}</span>
                </div>
                <div className="p-2.5 rounded bg-slate-100 border border-slate-200">
                  <span className="text-[10px] text-muted-foreground uppercase font-semibold block">Failed</span>
                  <span className="text-lg font-bold text-foreground mt-0.5 block">{executionResult.failedCount ?? 0}</span>
                </div>
              </div>
              <p className="text-[11px] text-muted-foreground">
                Destination Session: {executionResult.toSessionName || executionResult.targetSession}. Student current levels and academic enrollments have been synchronized.
              </p>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Create Session Dialog */}
      <Dialog open={isCreateModalOpen} onOpenChange={setIsCreateModalOpen}>
        <DialogContent className="sm:max-w-[460px]">
          <form onSubmit={handleCreateSession}>
            <DialogHeader>
              <DialogTitle>Add Academic Session</DialogTitle>
              <DialogDescription className="text-xs">
                Establish a new institutional calendar period (e.g. 2027/2028).
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-3.5 py-3 text-xs">
              <div>
                <label className="font-medium text-foreground block mb-1">
                  Session Name (YYYY/YYYY) *
                </label>
                <Input
                  placeholder="e.g. 2027/2028"
                  value={newSessionName}
                  onChange={(e) => setNewSessionName(e.target.value)}
                  className="font-mono text-xs"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-medium text-foreground block mb-1">Start Date *</label>
                  <Input
                    type="date"
                    value={newStartDate}
                    onChange={(e) => setNewStartDate(e.target.value)}
                    className="text-xs"
                    required
                  />
                </div>
                <div>
                  <label className="font-medium text-foreground block mb-1">End Date *</label>
                  <Input
                    type="date"
                    value={newEndDate}
                    onChange={(e) => setNewEndDate(e.target.value)}
                    className="text-xs"
                    required
                  />
                </div>
              </div>

              <div className="flex items-center gap-2 pt-1">
                <input
                  type="checkbox"
                  id="set-as-current"
                  checked={newIsCurrent}
                  onChange={(e) => setNewIsCurrent(e.target.checked)}
                  className="h-4 w-4 rounded border-border text-primary focus:ring-primary"
                />
                <label htmlFor="set-as-current" className="text-xs text-foreground cursor-pointer">
                  Set immediately as active institutional session
                </label>
              </div>
            </div>

            <DialogFooter>
              <Button variant="outline" size="sm" type="button" onClick={() => setIsCreateModalOpen(false)}>
                Cancel
              </Button>
              <Button size="sm" type="submit" disabled={isCreatingSession || !newSessionName} className="bg-primary text-white">
                {isCreatingSession ? 'Creating...' : 'Create Session'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Edit Session Dialog */}
      <Dialog open={isEditModalOpen} onOpenChange={setIsEditModalOpen}>
        <DialogContent className="sm:max-w-[460px]">
          <form onSubmit={handleUpdateSession}>
            <DialogHeader>
              <DialogTitle>Edit Academic Session</DialogTitle>
              <DialogDescription className="text-xs">
                Update academic calendar dates or designation for {editingSession?.name}.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-3.5 py-3 text-xs">
              <div>
                <label className="font-medium text-foreground block mb-1">
                  Session Name (YYYY/YYYY) *
                </label>
                <Input
                  placeholder="e.g. 2027/2028"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="font-mono text-xs"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-medium text-foreground block mb-1">Start Date *</label>
                  <Input
                    type="date"
                    value={editStartDate}
                    onChange={(e) => setEditStartDate(e.target.value)}
                    className="text-xs"
                    required
                  />
                </div>
                <div>
                  <label className="font-medium text-foreground block mb-1">End Date *</label>
                  <Input
                    type="date"
                    value={editEndDate}
                    onChange={(e) => setEditEndDate(e.target.value)}
                    className="text-xs"
                    required
                  />
                </div>
              </div>
            </div>

            <DialogFooter>
              <Button variant="outline" size="sm" type="button" onClick={() => setIsEditModalOpen(false)}>
                Cancel
              </Button>
              <Button size="sm" type="submit" disabled={isUpdatingSession || !editName} className="bg-primary text-white">
                {isUpdatingSession ? 'Saving...' : 'Save Changes'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
