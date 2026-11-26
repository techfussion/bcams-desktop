/**
 * BCAMS Desktop — HOD Signature Upload Modal (D4 / CR1 Item 5)
 *
 * Allows Head of Department (HOD) to upload their official signature image
 * for inclusion on examination clearance passes.
 * - Enforces step-up authentication.
 * - Pure raster PNG/JPEG only (< 500 KB).
 * - SVG, XML, and scripts are strictly rejected.
 */

import React, { useState, useEffect, useRef } from 'react';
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
import { useToast } from '@/hooks';
import {
  Upload,
  Loader2,
} from 'lucide-react';

interface HodSignatureModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function HodSignatureModal({ isOpen, onClose }: HodSignatureModalProps) {
  const { toast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [hasSignature, setHasSignature] = useState<boolean>(false);
  const [existingSignatureUrl, setExistingSignatureUrl] = useState<string | null>(null);
  const [isLoadingStatus, setIsLoadingStatus] = useState<boolean>(true);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [isStepUpOpen, setIsStepUpOpen] = useState<boolean>(false);

  // Fetch current signature status + active image preview on open
  useEffect(() => {
    if (!isOpen) return;

    let mounted = true;
    async function checkStatus() {
      setIsLoadingStatus(true);
      try {
        const res = await api.getHodSignatureStatus();
        if (mounted) {
          setHasSignature(!!res?.hasSignature);
          setExistingSignatureUrl(res?.imageDataUrl || null);
        }
      } catch {
        if (mounted) {
          setHasSignature(false);
          setExistingSignatureUrl(null);
        }
      } finally {
        if (mounted) setIsLoadingStatus(false);
      }
    }

    checkStatus();
    return () => {
      mounted = false;
    };
  }, [isOpen]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setValidationError(null);
    const file = e.target.files?.[0];
    if (!file) return;

    // Reject non-raster or dangerous formats
    const mime = file.type.toLowerCase();
    if (mime.includes('svg') || mime.includes('xml') || mime.includes('html') || mime.includes('script')) {
      setValidationError('SVG and vector formats are strictly prohibited. Please upload a PNG or JPEG raster image.');
      setSelectedFile(null);
      setPreviewUrl(null);
      return;
    }

    if (!['image/png', 'image/jpeg', 'image/jpg'].includes(mime)) {
      setValidationError('Invalid format. Only PNG and JPEG formats are supported.');
      setSelectedFile(null);
      setPreviewUrl(null);
      return;
    }

    // Size limit: 500 KB
    if (file.size > 500 * 1024) {
      setValidationError(`Image exceeds maximum allowed size of 500 KB (${Math.round(file.size / 1024)} KB selected).`);
      setSelectedFile(null);
      setPreviewUrl(null);
      return;
    }

    setSelectedFile(file);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string' && reader.result.startsWith('data:')) {
        setPreviewUrl(reader.result);
      } else {
        setPreviewUrl(`data:${mime};base64,`);
      }
    };
    reader.onerror = () => {
      try {
        setPreviewUrl(URL.createObjectURL(file));
      } catch {
        setPreviewUrl(null);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleStartUpload = () => {
    if (!selectedFile) {
      setValidationError('Please select an official signature image first.');
      return;
    }
    // Require Step-Up verification before upload
    setIsStepUpOpen(true);
  };

  const handleStepUpSuccess = async () => {
    setIsStepUpOpen(false);
    if (!selectedFile) return;

    setIsSubmitting(true);
    setValidationError(null);

    try {
      const mimeType = selectedFile.type || 'image/png';
      let base64Data = previewUrl || '';
      if (!base64Data.startsWith('data:') || base64Data.endsWith(',')) {
        base64Data = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve((reader.result as string) || '');
          reader.onerror = () => reject(new Error('Failed to read selected signature image'));
          reader.readAsDataURL(selectedFile);
        });
      }

      await api.uploadHodSignature({
        imageBase64: base64Data,
        mimeType,
      });

      toast.success('Official HOD signature uploaded and encrypted successfully.');
      setHasSignature(true);
      setExistingSignatureUrl(base64Data.startsWith('data:') ? base64Data : null);
      setSelectedFile(null);
      setPreviewUrl(null);
      onClose();
    } catch (err: any) {
      setValidationError(err?.message || 'Failed to upload HOD signature image.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <>
      <Dialog open={isOpen && !isStepUpOpen} onOpenChange={(open) => !open && onClose()}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              Department HOD Official Signature
            </DialogTitle>
            <DialogDescription className="text-xs">
              Upload your official digital signature for embedding into approved Examination Clearance Passes.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            {/* Current Status Banner */}
            <div className="p-3 rounded-lg border bg-slate-50 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium">Signature Status:</span>
              </div>
              {isLoadingStatus ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
              ) : hasSignature ? (
                <Badge variant="outline" className="bg-emerald-50 text-emerald-700 border-emerald-300 text-xs gap-1">
                  Active Signature On File
                </Badge>
              ) : (
                <Badge variant="outline" className="bg-amber-50 text-amber-700 border-amber-300 text-xs gap-1">
                  No Signature Uploaded
                </Badge>
              )}
            </div>

            {/* Existing Active Signature Preview when uploaded */}
            {!previewUrl && hasSignature && existingSignatureUrl && (
              <div className="border rounded-lg p-3 bg-slate-50/70 flex flex-col items-center">
                <span className="text-[11px] font-medium text-muted-foreground mb-1.5">Current Active Signature</span>
                <img
                  src={existingSignatureUrl}
                  alt="Active HOD Signature Preview"
                  className="max-h-20 max-w-full object-contain border rounded p-1 bg-white"
                />
              </div>
            )}

            {/* File Selection Box */}
            <div
              onClick={() => fileInputRef.current?.click()}
              className="border-2 border-dashed border-slate-300 hover:border-primary/50 rounded-xl p-5 text-center cursor-pointer transition-colors bg-white"
            >
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/jpg"
                className="hidden"
                onChange={handleFileChange}
              />
              {previewUrl ? (
                <div className="flex flex-col items-center">
                  <img
                    src={previewUrl}
                    alt="Signature Preview"
                    className="max-h-24 max-w-full object-contain border rounded p-1 bg-white shadow-sm"
                  />
                  <p className="text-[11px] text-muted-foreground mt-2 font-mono">
                    {selectedFile?.name} ({Math.round((selectedFile?.size || 0) / 1024)} KB)
                  </p>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="text-xs text-muted-foreground hover:text-foreground mt-1 h-7"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedFile(null);
                      setPreviewUrl(null);
                    }}
                  >
                    Change Image
                  </Button>
                </div>
              ) : (
                <div className="flex flex-col items-center py-2">
                  <Upload className="h-8 w-8 text-muted-foreground mb-2" />
                  <p className="text-xs font-semibold text-foreground">
                    {hasSignature ? 'Click to replace signature image' : 'Click to upload signature'}
                  </p>
                  <p className="text-[11px] text-muted-foreground mt-0.5">PNG or JPEG format (max 500 KB)</p>
                </div>
              )}
            </div>

            {validationError && (
              <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center gap-2">
                <span>{validationError}</span>
              </div>
            )}

            <div className="text-[11px] text-muted-foreground space-y-1">
              <p>• Signature images are encrypted at rest with envelope encryption.</p>
              <p>• Only Head of Department (HOD) is authorized to upload this credential.</p>
            </div>
          </div>

          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" size="sm" onClick={onClose} disabled={isSubmitting}>
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={handleStartUpload}
              disabled={!selectedFile || isSubmitting}
              className="gap-2 bg-primary hover:bg-primary-600 text-white text-xs font-semibold"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Uploading...
                </>
              ) : (
                <>
                  Verify & Upload Signature
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <StepUpModal
        isOpen={isStepUpOpen}
        actionTitle="HOD Signature Upload"
        onSuccess={handleStepUpSuccess}
        onCancel={() => setIsStepUpOpen(false)}
      />
    </>
  );
}
