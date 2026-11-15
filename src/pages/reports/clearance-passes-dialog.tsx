/**
 * BCAMS Desktop — Clearance Passes Management & Batch Print Dialog (D4)
 *
 * Allows Super Admin and HOD to:
 * - View existing clearance passes and their statuses (DRAFT, APPROVED, REVOKED).
 * - Generate drafts for all qualified students for a course offering.
 * - Batch-approve draft clearance passes with Step-Up verification.
 * - Batch-print approved clearance passes into official PDF with embedded HOD signature and QR codes.
 */

import React, { useState, useEffect, useCallback } from 'react';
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
import { StepUpModal } from '@/components/auth/step-up-modal';
import { api } from '@/api';
import type { ClearancePass, CourseOffering } from '@/types';
import { useToast } from '@/hooks';
import {
  FileCheck,
  Printer,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  RefreshCw,
  Plus,
  ShieldCheck,
  Download,
} from 'lucide-react';

interface ClearancePassesDialogProps {
  isOpen: boolean;
  onClose: () => void;
  offering: CourseOffering | null;
  departmentId?: string;
  isSuperAdmin?: boolean;
}

export function ClearancePassesDialog({
  isOpen,
  onClose,
  offering,
  departmentId,
  isSuperAdmin = false,
}: ClearancePassesDialogProps) {
  const { toast } = useToast();

  const [passes, setPasses] = useState<ClearancePass[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [isApproving, setIsApproving] = useState<boolean>(false);
  const [isPrinting, setIsPrinting] = useState<boolean>(false);
  const [isStepUpOpen, setIsStepUpOpen] = useState<boolean>(false);

  const loadPasses = useCallback(async () => {
    if (!offering) return;
    setIsLoading(true);
    try {
      const res = await api.getClearancePasses({
        courseOfferingId: offering.id,
        departmentId: departmentId !== 'all' ? departmentId : undefined,
      });
      setPasses(res?.entries || []);
      setSelectedIds(new Set());
    } catch (err: any) {
      toast.error(err?.message || 'Failed to load clearance passes.');
    } finally {
      setIsLoading(false);
    }
  }, [offering, departmentId, toast]);

  useEffect(() => {
    if (isOpen) {
      loadPasses();
    }
  }, [isOpen, loadPasses]);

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
    const targets = passes.filter((p) => (!statusFilter || p.status === statusFilter));
    setSelectedIds(new Set(targets.map((p) => p.id)));
  };

  const clearSelection = () => {
    setSelectedIds(new Set());
  };

  // Generate Drafts for Qualified Students
  const handleGenerateDrafts = async () => {
    if (!offering) return;
    setIsGenerating(true);
    try {
      const res = await api.generateClearanceDrafts({
        courseOfferingId: offering.id,
        departmentId: departmentId !== 'all' ? departmentId : undefined,
      });
      toast.success(`Generated ${res.generatedCount} clearance pass draft(s).`);
      await loadPasses();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to generate clearance drafts.');
    } finally {
      setIsGenerating(false);
    }
  };

  // Batch Approve (Requires Step-Up)
  const handleStartApprove = () => {
    const draftCount = Array.from(selectedIds).filter(
      (id) => passes.find((p) => p.id === id)?.status === 'DRAFT'
    ).length;

    if (draftCount === 0) {
      toast.warning('Please select at least one DRAFT clearance pass to approve.');
      return;
    }

    setIsStepUpOpen(true);
  };

  const handleStepUpApproveSuccess = async () => {
    setIsStepUpOpen(false);
    const draftIds = Array.from(selectedIds).filter(
      (id) => passes.find((p) => p.id === id)?.status === 'DRAFT'
    );
    if (draftIds.length === 0) return;

    setIsApproving(true);
    try {
      const res = await api.approveClearanceBatch({ passIds: draftIds });
      toast.success(`Approved ${res.approvedCount} examination clearance pass(es).`);
      await loadPasses();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to approve clearance passes.');
    } finally {
      setIsApproving(false);
    }
  };

  // Batch Print
  const handleBatchPrint = async () => {
    const approvedIds = Array.from(selectedIds).filter(
      (id) => passes.find((p) => p.id === id)?.status === 'APPROVED'
    );

    if (approvedIds.length === 0) {
      toast.warning('Please select at least one APPROVED clearance pass to print.');
      return;
    }

    setIsPrinting(true);
    try {
      const pdfBlob = await api.printClearanceBatch({ passIds: approvedIds });
      const blobUrl = URL.createObjectURL(pdfBlob);

      // Create download link
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = `Clearance_Passes_${offering?.courseCode || 'Batch'}.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);

      toast.success(`Generated official print batch for ${approvedIds.length} pass(es).`);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to generate batch print PDF.');
    } finally {
      setIsPrinting(false);
    }
  };

  const draftPasses = passes.filter((p) => p.status === 'DRAFT');
  const approvedPasses = passes.filter((p) => p.status === 'APPROVED');

  return (
    <>
      <Dialog open={isOpen && !isStepUpOpen} onOpenChange={(open) => !open && onClose()}>
        <DialogContent className="max-w-3xl max-h-[85vh] flex flex-col">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <FileCheck className="h-5 w-5 text-primary" />
              Examination Clearance Passes — {offering?.courseCode}
            </DialogTitle>
            <DialogDescription className="text-xs">
              Manage official examination clearance passes, approve drafts, and batch-print signed certificates.
            </DialogDescription>
          </DialogHeader>

          {/* Action Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3 pt-1">
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={handleGenerateDrafts}
                disabled={isGenerating || isLoading}
                className="gap-1.5 text-xs h-8"
              >
                {isGenerating ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Plus className="h-3.5 w-3.5 text-primary" />
                )}
                Generate Drafts
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => selectAll('DRAFT')}
                disabled={draftPasses.length === 0}
                className="text-xs h-8"
              >
                Select Drafts ({draftPasses.length})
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
                onClick={handleStartApprove}
                disabled={isApproving || selectedIds.size === 0}
                className="gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs h-8 shadow-sm font-semibold"
              >
                {isApproving ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ShieldCheck className="h-3.5 w-3.5" />
                )}
                Approve Selected
              </Button>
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
          <div className="flex-1 overflow-y-auto min-h-[300px] border rounded-lg bg-white">
            {isLoading ? (
              <div className="flex flex-col items-center justify-center py-16 text-muted-foreground">
                <Loader2 className="h-8 w-8 animate-spin mb-2" />
                <p className="text-xs">Loading clearance passes...</p>
              </div>
            ) : passes.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-16 text-muted-foreground text-center p-4">
                <FileCheck className="h-10 w-10 text-muted-foreground/40 mb-2" />
                <p className="text-sm font-semibold text-foreground">No Clearance Passes Issued Yet</p>
                <p className="text-xs text-muted-foreground max-w-sm mt-1">
                  Click "Generate Drafts" above to evaluate attendance qualification and issue clearance passes for qualified students.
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
                    <th className="p-3">Serial / Code</th>
                    <th className="p-3">Student Name</th>
                    <th className="p-3">Matric No.</th>
                    <th className="p-3">Attendance Rate</th>
                    <th className="p-3">Status</th>
                    <th className="p-3">Approved By</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {passes.map((pass) => {
                    const isSelected = selectedIds.has(pass.id);
                    return (
                      <tr
                        key={pass.id}
                        className={`hover:bg-slate-50/80 transition-colors ${
                          isSelected ? 'bg-primary/5' : ''
                        }`}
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
                          <span className="block text-muted-foreground text-[10px]">
                            {pass.verificationCode.slice(0, 12)}...
                          </span>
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
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>

          <DialogFooter className="border-t pt-3 flex items-center justify-between">
            <span className="text-xs text-muted-foreground font-mono">
              Total: {passes.length} passes ({draftPasses.length} drafts, {approvedPasses.length} approved)
            </span>
            <Button variant="outline" size="sm" onClick={onClose}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <StepUpModal
        isOpen={isStepUpOpen}
        actionTitle="Clearance Pass Batch Approval"
        onSuccess={handleStepUpApproveSuccess}
        onCancel={() => setIsStepUpOpen(false)}
      />
    </>
  );
}
