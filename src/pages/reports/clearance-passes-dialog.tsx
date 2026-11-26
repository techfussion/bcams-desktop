/**
 * BCAMS Desktop — Clearance Passes Management & Print Dialog (Batch 6 E4, E5, E6, E8)
 *
 * Allows Super Admin and HOD to:
 * - Select a specific course offering when opened from "All Courses".
 * - Generate auto-signed clearance passes for qualified students when active HOD signature exists.
 * - Print an individual student's pass PDF or batch-print multiple approved passes.
 */

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { api } from '@/api';
import { printPdfBlob } from '@/lib/print';
import type { ClearancePass, CourseOffering } from '@/types';
import { useToast } from '@/hooks';
import {
  FileCheck,
  Printer,
  CheckCircle2,
  Loader2,
  Plus,
  PenTool,
} from 'lucide-react';

interface ClearancePassesDialogProps {
  isOpen: boolean;
  onClose: () => void;
  offering: CourseOffering | null;
  availableOfferings?: CourseOffering[];
  departmentId?: string;
  isSuperAdmin?: boolean;
  onOpenSignatureModal?: () => void;
}

export function ClearancePassesDialog({
  isOpen,
  onClose,
  offering,
  availableOfferings = [],
  departmentId,
  isSuperAdmin = false,
  onOpenSignatureModal,
}: ClearancePassesDialogProps) {
  const { toast } = useToast();

  const [passes, setPasses] = useState<ClearancePass[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [selectedCourseOfferingId, setSelectedCourseOfferingId] = useState<string>(offering?.id || '');
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [isPrinting, setIsPrinting] = useState<boolean>(false);
  const [printingPassId, setPrintingPassId] = useState<string | null>(null);
  const [hasSignature, setHasSignature] = useState<boolean | null>(null);
  const [blockMessage, setBlockMessage] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setSelectedCourseOfferingId(offering?.id || '');
      setBlockMessage(null);
    }
  }, [isOpen, offering?.id]);

  const activeOffering = useMemo(() => {
    if (offering) return offering;
    if (!selectedCourseOfferingId) return null;
    return availableOfferings.find((o) => o.id === selectedCourseOfferingId) || null;
  }, [offering, availableOfferings, selectedCourseOfferingId]);

  const loadPasses = useCallback(async () => {
    if (!activeOffering) {
      setPasses([]);
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    try {
      const res = await api.getClearancePasses({
        courseOfferingId: activeOffering.id,
        departmentId: departmentId !== 'all' ? departmentId : undefined,
      });
      setPasses(res.items);
      setSelectedIds(new Set());
    } catch (err: any) {
      toast.error(err?.message || 'Failed to load clearance passes.');
    } finally {
      setIsLoading(false);
    }
  }, [activeOffering, departmentId, toast]);

  useEffect(() => {
    if (!isOpen) return;
    loadPasses();

    if (!isSuperAdmin && typeof api.getHodSignatureStatus === 'function') {
      api.getHodSignatureStatus()
        .then((res) => setHasSignature(!!res?.hasSignature))
        .catch(() => setHasSignature(null));
    } else {
      setHasSignature(null);
    }
  }, [isOpen, loadPasses, isSuperAdmin]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const selectAll = (statusFilter?: 'DRAFT' | 'APPROVED') => {
    const targets = passes.filter((p) => !statusFilter || p.status === statusFilter);
    setSelectedIds(new Set(targets.map((p) => p.id)));
  };

  const clearSelection = () => {
    setSelectedIds(new Set());
  };

  // Generate auto-signed clearance passes for qualified students
  const handleGeneratePasses = async () => {
    if (!activeOffering) {
      const msg = 'Please select a specific course offering before generating clearance passes.';
      setBlockMessage(msg);
      toast.warning(msg);
      return;
    }
    if (!isSuperAdmin && hasSignature === false) {
      const msg = 'No active HOD signature uploaded. Please upload an official HOD signature using "HOD Signature" before generating clearance passes.';
      setBlockMessage(msg);
      toast.error(msg);
      return;
    }

    setBlockMessage(null);
    setIsGenerating(true);
    try {
      const res = await api.generateClearanceDrafts({
        courseOfferingId: activeOffering.id,
        departmentId: departmentId !== 'all' ? departmentId : undefined,
      });
      const count = Number(
        (res as any)?.generatedCount ??
        (res as any)?.draftsCreated ??
        (res as any)?.approvedCount ??
        res?.drafts?.length ??
        0,
      );
      const safeCount = Number.isFinite(count) ? count : 0;

      if (safeCount > 0) {
        toast.success(`Generated and signed ${safeCount} examination clearance ${safeCount === 1 ? 'pass' : 'passes'}.`);
      } else if ((res as any)?.existingApprovedCount > 0) {
        toast.info('All qualified students already have signed clearance passes.');
      } else {
        toast.info('No newly qualified students eligible for clearance pass generation.');
      }
      await loadPasses();
    } catch (err: any) {
      const msg = err?.message || 'Failed to generate clearance passes.';
      if (msg.toLowerCase().includes('signature')) {
        setBlockMessage(msg);
      }
      toast.error(msg);
    } finally {
      setIsGenerating(false);
    }
  };

  // Single-student Print
  const handlePrintSinglePass = async (pass: ClearancePass) => {
    if (pass.status !== 'APPROVED') {
      toast.warning('Only signed/approved clearance passes can be printed.');
      return;
    }
    setPrintingPassId(pass.id);
    try {
      const pdfBlob = await api.printClearancePass(pass.id);
      const safeMatric = pass.matricNumber.replace(/[^a-zA-Z0-9]/g, '_');
      const res = await printPdfBlob(
        pdfBlob,
        `Clearance_Pass_${activeOffering?.courseCode || pass.courseCode || 'Course'}_${safeMatric}.pdf`,
        `Clearance Pass — ${pass.studentName}`,
      );
      if (res.success) {
        toast.success(`Prepared clearance pass print for ${pass.studentName}.`);
      } else if (!res.cancelled) {
        toast.error(res.reason || 'Failed to print clearance pass.');
      }
    } catch (err: any) {
      toast.error(err?.message || 'Failed to print clearance pass PDF.');
    } finally {
      setPrintingPassId(null);
    }
  };

  // Batch Print (supports 1 or many selected passes)
  const handleBatchPrint = async () => {
    const approvedIds = Array.from(selectedIds).filter(
      (id) => passes.find((p) => p.id === id)?.status === 'APPROVED',
    );

    if (approvedIds.length === 0) {
      toast.warning('Please select at least one APPROVED clearance pass to print.');
      return;
    }

    setIsPrinting(true);
    try {
      const pdfBlob =
        approvedIds.length === 1 && typeof api.printClearancePass === 'function'
          ? await api.printClearancePass(approvedIds[0])
          : await api.printClearanceBatch({ passIds: approvedIds });
      const res = await printPdfBlob(
        pdfBlob,
        `Clearance_Passes_${activeOffering?.courseCode || 'Batch'}.pdf`,
        `Clearance Passes — ${activeOffering?.courseCode || 'Batch'}`,
      );
      if (res.success) {
        toast.success(`Sent ${approvedIds.length} clearance ${approvedIds.length === 1 ? 'pass' : 'passes'} to print.`);
      } else if (!res.cancelled) {
        toast.error(res.reason || 'Failed to print clearance passes.');
      }
    } catch (err: any) {
      toast.error(err?.message || 'Failed to generate batch print PDF.');
    } finally {
      setIsPrinting(false);
    }
  };

  const approvedPasses = passes.filter((p) => p.status === 'APPROVED');

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-3xl max-h-[85vh] flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            Examination Clearance Passes{activeOffering ? ` — ${activeOffering.courseCode}` : ''}
          </DialogTitle>
          <DialogDescription className="text-xs">
            Generate HOD-signed clearance passes for qualified students and print individual or batch PDFs.
          </DialogDescription>
        </DialogHeader>

        {/* Course Selector when opened from All Courses */}
        {!offering && (
          <div className="space-y-1.5 border rounded-lg p-3 bg-slate-50/70">
            <label className="text-xs font-semibold text-foreground block">
              Select Course Offering (Required)
            </label>
            <Select value={selectedCourseOfferingId} onValueChange={setSelectedCourseOfferingId}>
              <SelectTrigger className="h-9 text-xs bg-white">
                <SelectValue placeholder="Choose a specific course offering..." />
              </SelectTrigger>
              <SelectContent>
                {availableOfferings.map((o) => (
                  <SelectItem key={o.id} value={o.id}>
                    {o.courseCode} — {o.courseTitle}{o.academicSession ? ` (${o.academicSession})` : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        {/* Missing HOD Signature Guidance Alert (E6) */}
        {(blockMessage || (!isSuperAdmin && hasSignature === false)) && (
          <div className="p-3 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 text-xs flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <span>
                {blockMessage || 'No active HOD signature uploaded. Please upload an official HOD signature before generating clearance passes.'}
              </span>
            </div>
            {onOpenSignatureModal && !isSuperAdmin && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  onClose();
                  onOpenSignatureModal();
                }}
                className="h-7 text-xs gap-1.5 shrink-0 bg-white"
              >
                <PenTool className="h-3 w-3" />
                Upload HOD Signature
              </Button>
            )}
          </div>
        )}

        {/* Action Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3 pt-1">
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={handleGeneratePasses}
              disabled={!activeOffering || isGenerating || isLoading}
              className="gap-1.5 text-xs h-8"
            >
              {isGenerating ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Plus className="h-3.5 w-3.5 text-primary" />
              )}
              Generate Clearance Passes
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => selectAll('APPROVED')}
              disabled={approvedPasses.length === 0}
              className="text-xs h-8"
            >
              Select Approved ({approvedPasses.length})
            </Button>
            {selectedIds.size > 0 && (
              <Button
                size="sm"
                variant="ghost"
                onClick={clearSelection}
                className="text-xs h-8 text-muted-foreground hover:text-foreground"
              >
                Clear Selection ({selectedIds.size})
              </Button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <Button
              size="sm"
              onClick={handleBatchPrint}
              disabled={isPrinting || selectedIds.size === 0}
              className="gap-1.5 bg-primary hover:bg-primary-600 text-white text-xs h-8 shadow-sm font-semibold"
            >
              {isPrinting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Printer className="h-3.5 w-3.5" />
              )}
              Batch Print Passes
            </Button>
          </div>
        </div>

        {/* Passes List Table */}
        <div className="flex-1 overflow-y-auto min-h-[280px] border rounded-lg bg-white">
          {!activeOffering ? (
            <div className="flex flex-col items-center justify-center py-16 text-muted-foreground text-center p-4">
              <FileCheck className="h-10 w-10 text-muted-foreground/40 mb-2" />
              <p className="text-sm font-semibold text-foreground">Select a Course Offering</p>
              <p className="text-xs text-muted-foreground max-w-sm mt-1">
                Please choose a specific course above or in the Reports filter before generating clearance passes.
              </p>
            </div>
          ) : isLoading ? (
            <div className="flex flex-col items-center justify-center py-16 text-muted-foreground">
              <Loader2 className="h-8 w-8 animate-spin mb-2" />
              <p className="text-xs">Loading clearance passes...</p>
            </div>
          ) : passes.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 text-muted-foreground text-center p-4">
              <FileCheck className="h-10 w-10 text-muted-foreground/40 mb-2" />
              <p className="text-sm font-semibold text-foreground">No Clearance Passes Issued Yet</p>
              <p className="text-xs text-muted-foreground max-w-sm mt-1">
                Click "Generate Clearance Passes" above to evaluate attendance qualification and issue HOD-signed clearance passes for eligible students.
              </p>
            </div>
          ) : (
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b text-[11px] font-semibold text-muted-foreground uppercase tracking-wider sticky top-0">
                <tr>
                  <th className="p-3 w-10 text-center">
                    <input
                      type="checkbox"
                      checked={selectedIds.size === passes.length && passes.length > 0}
                      onChange={(e) => {
                        if (e.target.checked) selectAll();
                        else clearSelection();
                      }}
                      className="rounded border-slate-300"
                    />
                  </th>
                  <th className="p-3">Serial Number</th>
                  <th className="p-3">Student Name</th>
                  <th className="p-3">Matric No.</th>
                  <th className="p-3">Attendance Rate</th>
                  <th className="p-3">Status</th>
                  <th className="p-3">Signed By</th>
                  <th className="p-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {passes.map((pass) => {
                  const isSelected = selectedIds.has(pass.id);
                  return (
                    <tr
                      key={pass.id}
                      className={`hover:bg-slate-50/80 transition-colors ${isSelected ? 'bg-primary/5' : ''}`}
                    >
                      <td className="p-3 text-center">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleSelect(pass.id)}
                          className="rounded border-slate-300"
                        />
                      </td>
                      <td className="p-3 font-mono text-[11px]">
                        <span className="font-semibold text-foreground">{pass.serialNumber}</span>
                      </td>
                      <td className="p-3 font-semibold text-foreground">{pass.studentName}</td>
                      <td className="p-3 font-mono text-muted-foreground">{pass.matricNumber}</td>
                      <td className="p-3 font-mono font-semibold">
                        <span className={pass.attendanceRate >= pass.threshold ? 'text-emerald-700' : 'text-rose-700'}>
                          {pass.attendanceRate}%
                        </span>
                        <span className="text-[10px] text-muted-foreground font-normal ml-1">
                          (min {pass.threshold}%)
                        </span>
                      </td>
                      <td className="p-3">
                        {pass.status === 'APPROVED' ? (
                          <Badge variant="outline" className="bg-emerald-50 text-emerald-700 border-emerald-300 text-[10px] gap-1">
                            <CheckCircle2 className="h-2.5 w-2.5" />
                            Approved
                          </Badge>
                        ) : pass.status === 'DRAFT' ? (
                          <Badge variant="outline" className="bg-amber-50 text-amber-700 border-amber-300 text-[10px]">
                            Draft
                          </Badge>
                        ) : (
                          <Badge variant="outline" className="bg-rose-50 text-rose-700 border-rose-300 text-[10px]">
                            Revoked
                          </Badge>
                        )}
                      </td>
                      <td className="p-3 text-muted-foreground text-[11px]">
                        {pass.approvedBy || '—'}
                      </td>
                      <td className="p-3 text-right">
                        {pass.status === 'APPROVED' && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handlePrintSinglePass(pass)}
                            disabled={printingPassId === pass.id}
                            className="h-7 px-2.5 text-[11px] gap-1"
                          >
                            {printingPassId === pass.id ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <Printer className="h-3 w-3" />
                            )}
                            Print
                          </Button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        <DialogFooter className="border-t pt-3 flex items-center justify-between">
          <span className="text-xs text-muted-foreground font-mono">
            Total: {passes.length} {passes.length === 1 ? 'pass' : 'passes'} ({approvedPasses.length} signed)
          </span>
          <Button variant="outline" size="sm" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
