/**
 * Active Attendance Capture Workspace (Online-Only Workstation)
 */
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useParams, Navigate, useNavigate } from 'react-router-dom';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { ScannerStatusIndicator } from '@/components/common/status-indicators';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { PageSkeleton } from '@/components/common/empty-error-states';
import { RoleGuard } from '@/components/common/role-guard';
import { scannerService } from '@/services/scanner-service';
import { useAuthStore } from '@/stores/auth-store';
import { useDeviceStore } from '@/stores/device-store';
import { useToast } from '@/hooks';
import { api } from '@/api';
import { formatTime, cn } from '@/lib/utils';
import { isSessionCapturer } from '@/lib/permissions';
import type { Session, CaptureResult, ScannerState, SessionAuthorizationType } from '@/types';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  Fingerprint,
  CheckCircle2,
  XCircle,
  Copy,
  StopCircle,
  RotateCcw,
  Clock,
  Plus,
  Play,
  LogOut,
} from 'lucide-react';

type CapturePhase = 'ready' | 'scanning' | 'processing' | 'result';

export interface EligibleOfferingLecturer {
  id: string;
  personId: string;
  staffNumber?: string;
  title?: string;
  fullName: string;
  departmentId?: string;
  departmentName?: string;
  isPrimary: boolean;
  isCrossDept: boolean;
  biometricEnrolled?: boolean;
  activeTemplateCount?: number;
}

export interface EligibleCourseOffering {
  id: string;
  courseId: string;
  academicSession: string;
  semester: string;
  enrolledCount: number;
  approvedLatitude?: number | null;
  approvedLongitude?: number | null;
  geofenceRadiusMeters?: number | null;
  course?: {
    id: string;
    code: string;
    title: string;
    departmentId?: string;
    department?: { id: string; name: string };
  };
  lecturers: EligibleOfferingLecturer[];
}

function decodeBase64ToBytes(b64: string): Uint8Array {
  const clean = b64.trim();
  const binStr = atob(clean);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) {
    bytes[i] = binStr.charCodeAt(i);
  }
  return bytes;
}

async function computeSha256Hex(bytes: Uint8Array): Promise<string> {
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.subtle) {
    const hashBuffer = await globalThis.crypto.subtle.digest('SHA-256', bytes as BufferSource);
    return Array.from(new Uint8Array(hashBuffer))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  throw new Error('WebCrypto SHA-256 digest unavailable in runtime');
}

function generateUuidV4(): string {
  if (typeof globalThis !== 'undefined' && typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return '00000000-0000-4000-8000-000000000000'.replace(/[0]/g, () =>
    Math.floor(Math.random() * 16).toString(16)
  );
}

/** Presentation helpers */
function HeroRings() {
  return (
    <svg
      width="560"
      height="320"
      viewBox="0 0 560 320"
      fill="none"
      stroke="#fff"
      strokeOpacity="0.08"
      strokeWidth="1.5"
      className="pointer-events-none absolute right-0 top-0"
      aria-hidden="true"
    >
      <circle cx="560" cy="0" r="120" />
      <circle cx="560" cy="0" r="210" />
      <circle cx="560" cy="0" r="300" />
      <circle cx="560" cy="0" r="390" />
    </svg>
  );
}

function BrandMark() {
  return (
    <div className="flex items-center gap-2.5">
      <span className="text-[15px] font-semibold tracking-wider text-white">BCAMS</span>
    </div>
  );
}

const initials = (name?: string) =>
  (name || '?')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('');

export function AttendanceCapturePage() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const navigate = useNavigate();
  const { user, logout } = useAuthStore();
  const { status: deviceStatus, deviceRole, hasFetchedStatus } = useDeviceStore();
  const { toast } = useToast();
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  const handleLogout = useCallback(async () => {
    if (isLoggingOut) return;
    setIsLoggingOut(true);
    try {
      await logout();
    } finally {
      setIsLoggingOut(false);
      navigate('/login', { replace: true });
    }
  }, [isLoggingOut, logout, navigate]);

  const [session, setSession] = useState<Session | null>(null);
  const [activeSessions, setActiveSessions] = useState<Session[]>([]);
  const [eligibleOfferings, setEligibleOfferings] = useState<EligibleCourseOffering[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [scannerState, setScannerState] = useState<ScannerState>('disconnected');
  const [scannerBannerNote, setScannerBannerNote] = useState<string | null>(null);
  const [capturePhase, setCapturePhase] = useState<CapturePhase>('ready');
  const [lastResult, setLastResult] = useState<CaptureResult | null>(null);
  const [captureCount, setCaptureCount] = useState(0);
  const [recentCaptures, setRecentCaptures] = useState<
    Array<{ id: string; name?: string; type: string; time: string; matric?: string }>
  >([]);

  // Close Session Modal State
  const [isCloseModalOpen, setIsCloseModalOpen] = useState(false);
  const [isClosingScanning, setIsClosingScanning] = useState(false);
  const [closeErrorMessage, setCloseErrorMessage] = useState<string | null>(null);
  const [sessionClosedSummary, setSessionClosedSummary] = useState<Session | null>(null);

  // Initiate New Session Modal State
  const [isInitiateModalOpen, setIsInitiateModalOpen] = useState(false);
  const [selectedOfferingId, setSelectedOfferingId] = useState('');
  const [initVenue, setInitVenue] = useState('');
  const [initLecturerId, setInitLecturerId] = useState('');
  const [initErrorMessage, setInitErrorMessage] = useState<string | null>(null);
  const [isAuthorizingStart, setIsAuthorizingStart] = useState(false);

  const selectedOffering = useMemo(
    () => eligibleOfferings.find((o) => o.id === selectedOfferingId) || null,
    [eligibleOfferings, selectedOfferingId]
  );

  const availableLecturers = useMemo(
    () => selectedOffering?.lecturers || [],
    [selectedOffering]
  );

  const selectedLecturer = useMemo(
    () => availableLecturers.find((l) => l.id === initLecturerId) || null,
    [availableLecturers, initLecturerId]
  );

  const initAuthRole: SessionAuthorizationType = useMemo(() => {
    if (!selectedLecturer) return 'primary';
    return selectedLecturer.isPrimary ? 'primary' : 'pre_assigned_substitute';
  }, [selectedLecturer]);

  const loadAttendanceForSession = useCallback(async (targetSession: Session) => {
    try {
      const events = await api.getAttendanceEvents(targetSession.id);
      if (Array.isArray(events)) {
        setCaptureCount(events.length);
        setRecentCaptures(
          events
            .slice()
            .reverse()
            .slice(0, 10)
            .map((ae: any) => ({
              id: ae.id,
              name: ae.studentName || ae.student?.fullName || 'Verified Student',
              matric: ae.studentMatric || ae.matricNumber || '—',
              type:
                ae.verificationStatus === 'rejected'
                  ? 'no_match'
                  : ae.verificationStatus === 'flagged'
                    ? 'duplicate'
                    : 'success',
              time: formatTime(ae.captureTimestamp || ae.timestamp),
            }))
        );
      }
    } catch {
      setRecentCaptures([]);
    }
  }, []);

  const loadData = useCallback(
    async (isInitial = false) => {
      if (isInitial) {
        setIsLoading(true);
      }
      setLoadError(null);
      try {
        const [allSessions, offerings] = await Promise.all([
          api.getSessions(),
          api.getEligibleOfferings().catch(() => [] as EligibleCourseOffering[]),
        ]);

        const sessionList = Array.isArray(allSessions) ? allSessions : [];
        const active = sessionList.filter(
          (s) =>
            s.status === 'active' ||
            s.state === 'active' ||
            (s.status as string) === 'ACTIVE' ||
            (s.state as string) === 'ACTIVE'
        );
        setActiveSessions(active);

        const offeringList = Array.isArray(offerings) ? offerings : [];
        setEligibleOfferings(offeringList);

        if (offeringList.length > 0) {
          setSelectedOfferingId((prev) =>
            prev && offeringList.some((o) => o.id === prev) ? prev : offeringList[0].id
          );
        }

        let target: Session | null = null;
        if (sessionId) {
          target = sessionList.find((s) => s.id === sessionId) || null;
        } else {
          target = active.length > 0 ? active[0] : null;
        }
        setSession(target);

        if (target) {
          await loadAttendanceForSession(target);
        } else {
          setCaptureCount(0);
          setRecentCaptures([]);
        }
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Unable to load session capture workspace';
        setLoadError(msg);
        toast.error(msg);
      } finally {
        setIsLoading(false);
      }
    },
    [sessionId, toast, loadAttendanceForSession]
  );

  useEffect(() => {
    loadData(true);
  }, [loadData]);

  // Keep lecturer selection aligned with the chosen enrolled course offering
  useEffect(() => {
    if (!selectedOffering) {
      setInitLecturerId('');
      return;
    }
    if (selectedOffering.lecturers.length === 0) {
      setInitLecturerId('');
      return;
    }
    setInitLecturerId((prev) =>
      prev && selectedOffering.lecturers.some((l) => l.id === prev)
        ? prev
        : selectedOffering.lecturers[0].id
    );
  }, [selectedOffering]);

  // Connect real workstation scanner honestly on mount
  useEffect(() => {
    const unsubscribe = scannerService.onStateChange(setScannerState);
    scannerService.connect().then(async (connected) => {
      if (!connected) {
        const desktop = typeof window !== 'undefined' ? (window as any).bcamsDesktop : null;
        const hwStatus = await desktop?.scanner?.getStatus?.().catch(() => null);
        setScannerBannerNote(
          hwStatus?.blockedReason ||
          'ZKTeco scanner unavailable (hardware & ZKFinger SDK unverified until connected).'
        );
      } else {
        setScannerBannerNote(null);
      }
    });
    return () => unsubscribe();
  }, []);

  /**
   * Shared single-use lecturer biometric verification ceremony (Part B5):
   * Challenge -> Native Scanner Capture -> SHA-256 Probe Hash -> Device ECDSA Signature -> Backend Verify.
   */
  const authorizeLecturerBiometrics = useCallback(
    async (params: {
      purpose: 'SESSION_CREATE' | 'SESSION_CLOSE';
      lecturerId: string;
      courseOfferingId?: string;
      targetSessionId?: string;
    }): Promise<string> => {
      const challenge = await api.requestBiometricChallenge({
        purpose: params.purpose,
        lecturerId: params.lecturerId,
        courseOfferingId: params.courseOfferingId,
        sessionId: params.targetSessionId,
      });

      const desktop = typeof window !== 'undefined' ? (window as any).bcamsDesktop : null;
      let capRes: any = null;
      if (desktop?.scanner?.capture) {
        capRes = await desktop.scanner.capture({
          timeoutMs: 15000,
          purpose: params.purpose,
          lecturerId: params.lecturerId,
        });
      } else {
        capRes = await scannerService.startCapture();
      }

      if (!capRes || capRes.success === false || capRes.type === 'error' || !capRes.probeMinutiae) {
        throw new Error(
          capRes?.errorMessage ||
          capRes?.message ||
          'Lecturer fingerprint capture failed (ZKTeco hardware & ZKFinger SDK are unverified until connected).'
        );
      }

      const probeB64 = String(capRes.probeMinutiae).trim();
      const probeBytes = decodeBase64ToBytes(probeB64);
      const probeHash = await computeSha256Hex(probeBytes);
      const eventId = generateUuidV4();
      const claimedTime = new Date().toISOString();
      const eventType = params.purpose === 'SESSION_CLOSE' ? 'SESSION_CLOSE' : 'SESSION_AUTHORIZE';

      if (!desktop?.device?.signEvent) {
        throw new Error(
          'Workstation cryptographic signing bridge unavailable; cannot sign biometric probe event.'
        );
      }

      const signed = await desktop.device.signEvent({
        eventId,
        eventType,
        lecturerId: challenge.lecturerId || params.lecturerId,
        challengeId: challenge.challengeId,
        claimedTime,
        probeHash,
      });

      const verification = await api.verifyBiometricChallenge({
        challengeToken: challenge.challengeToken,
        eventId,
        probe: probeB64,
        probeHash,
        claimedTime,
        signature: signed.signature,
        scannerSerial: signed.scannerSerial || undefined,
        qualityScore: typeof capRes.qualityScore === 'number' ? capRes.qualityScore : undefined,
      });

      return verification.biometricVerificationToken;
    },
    []
  );

  // Initiate Class Session (Requires Lecturer Fingerprint Authorization)
  const handleInitiateSession = async () => {
    setInitErrorMessage(null);
    if (!selectedOffering || !selectedLecturer) {
      setInitErrorMessage('Please select both an enrolled course offering and an assigned lecturer.');
      return;
    }
    if (selectedLecturer.biometricEnrolled === false) {
      setInitErrorMessage(
        `${selectedLecturer.fullName} does not have an active biometric enrollment on record.`
      );
      return;
    }

    setIsAuthorizingStart(true);
    try {
      const biometricVerificationToken = await authorizeLecturerBiometrics({
        purpose: 'SESSION_CREATE',
        lecturerId: selectedLecturer.id,
        courseOfferingId: selectedOffering.id,
      });

      const newSess = await api.createSession({
        courseOfferingId: selectedOffering.id,
        conductingLecturerPersonId: selectedLecturer.personId || selectedLecturer.id,
        venue: initVenue.trim() || undefined,
        approvedLatitude: selectedOffering.approvedLatitude ?? 6.5244,
        approvedLongitude: selectedOffering.approvedLongitude ?? 3.3792,
        geofenceRadiusMeters: selectedOffering.geofenceRadiusMeters ?? 200,
        authorizationType: initAuthRole,
        biometricVerificationToken,
      });

      setSession(newSess);
      setActiveSessions((prev) => [newSess, ...prev.filter((s) => s.id !== newSess.id)]);
      setSessionClosedSummary(null);
      setCaptureCount(0);
      setRecentCaptures([]);
      setIsInitiateModalOpen(false);
      toast.success(
        `Session for ${selectedOffering.course?.code || 'course'} authorized by ${selectedLecturer.fullName}. Capture is ACTIVE.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to initiate class session';
      setInitErrorMessage(msg);
      toast.error(msg);
    } finally {
      setIsAuthorizingStart(false);
    }
  };

  // Capture Enrolled Student Fingerprint (No self-attendance bypass)
  const handleCapture = useCallback(async () => {
    if (!session) return;

    setCapturePhase('scanning');
    setLastResult(null);

    try {
      const desktop = typeof window !== 'undefined' ? (window as any).bcamsDesktop : null;
      if (desktop?.scanner?.capture) {
        const capturePayload = {
          sessionId: session.id,
          courseOfferingId: session.courseOfferingId || session.id,
        };

        const res = await (window as any).bcamsDesktop.scanner.capture(capturePayload);

        if (!res || !res.success) {
          const failType: 'no_match' | 'geofence_rejected' | 'error' =
            res?.reason === 'GEOFENCE_REJECTED' || res?.status === 'GEOFENCE_REJECTED'
              ? 'geofence_rejected'
              : res?.reason === 'NOT_ENROLLED' || res?.status === 'NOT_ENROLLED'
                ? 'no_match'
                : 'error';

          setLastResult({
            type: failType,
            message:
              res?.errorMessage ||
              res?.message ||
              'Fingerprint capture failed (unverified until ZKTeco hardware & SDK are installed).',
            timestamp: new Date().toISOString(),
          } as any);
          setCapturePhase('result');
          setTimeout(() => setCapturePhase('ready'), 3500);
          return;
        }

        const validResult: CaptureResult = {
          type: 'success',
          personId: res.studentId,
          personName: res.studentName || 'Verified Student',
          registrationNumber: res.matricNumber || '—',
          qualityScore: res.qualityScore ?? 85,
          timestamp: res.timestamp || new Date().toISOString(),
        };

        setLastResult(validResult);
        setCapturePhase('result');
        setCaptureCount((c) => c + 1);

        const newCapture = {
          id: res.eventId || `rc-${Date.now().toString().slice(-4)}`,
          name: validResult.personName,
          matric: validResult.registrationNumber || '—',
          type: validResult.type,
          time: formatTime(validResult.timestamp),
        };
        setRecentCaptures((prev) => [newCapture, ...prev.slice(0, 9)]);
        setTimeout(() => setCapturePhase('ready'), 3000);
        return;
      }

      const result = await scannerService.startCapture();
      setLastResult(result);
      setCapturePhase('result');

      if (result.type === 'success' && 'personName' in result) {
        setCaptureCount((c) => c + 1);
        const newCapture = {
          id: `rc-${Date.now().toString().slice(-4)}`,
          name: result.personName,
          matric: result.registrationNumber || '—',
          type: result.type,
          time: formatTime(result.timestamp),
        };
        setRecentCaptures((prev) => [newCapture, ...prev.slice(0, 9)]);
      }
    } catch (err: any) {
      setLastResult({
        type: 'error',
        message: err?.message || 'Capture transmission error',
        timestamp: new Date().toISOString(),
      } as any);
      setCapturePhase('result');
    } finally {
      setTimeout(() => setCapturePhase('ready'), 3000);
    }
  }, [session]);

  // Execute Same-Lecturer Biometric Session Closure (Part B5)
  const handleVerifyLecturerForClosure = async () => {
    if (!session) return;
    setIsClosingScanning(true);
    setCloseErrorMessage(null);

    try {
      const authorizingLecturerId = session.authorizingLecturerId || session.lecturerId || '';
      if (!authorizingLecturerId) {
        throw new Error('Active session is missing authorizing lecturer identity.');
      }

      const biometricVerificationToken = await authorizeLecturerBiometrics({
        purpose: 'SESSION_CLOSE',
        lecturerId: authorizingLecturerId,
        targetSessionId: session.id,
      });

      const response = await api.closeSessionWithLecturer(
        session.id,
        authorizingLecturerId,
        biometricVerificationToken
      );

      if (response.success) {
        const closedSummary: Session = {
          ...session,
          ...(response.session || {}),
          attendanceCount: response.session?.attendanceCount ?? captureCount,
        };
        setSessionClosedSummary(closedSummary);
        setSession(null);
        setActiveSessions((prev) => prev.filter((s) => s.id !== session.id));
        setIsCloseModalOpen(false);
        toast.success(`Session for ${session.courseCode || 'class'} closed cleanly by ${session.lecturerName || 'authorizing lecturer'}.`);
      } else {
        setCloseErrorMessage(
          response.error || 'Authorization rejected: Same authorizing lecturer verification failed.'
        );
      }
    } catch (err) {
      setCloseErrorMessage(
        err instanceof Error
          ? err.message
          : 'Biometric verification failed. Session remains active.'
      );
    } finally {
      setIsClosingScanning(false);
    }
  };

  if (isLoading) {
    return <PageSkeleton />;
  }

  // Guard: ONLY Student Session Capturer on an ACTIVE workstation may use this workspace
  if (!isSessionCapturer(user)) {
    return (
      <RoleGuard capabilities={['session_capture']}>
        <div />
      </RoleGuard>
    );
  }

  if (
    hasFetchedStatus &&
    (deviceStatus !== 'ACTIVE' ||
      (deviceRole && deviceRole !== 'WORKSTATION' && deviceRole !== 'MOBILE_CAPTURE'))
  ) {
    return <Navigate to="/device/enrollment" replace />;
  }

  const btnBase = 'h-11 px-5 rounded-[10px] text-[13px] font-semibold gap-2';
  const btnPrimary = `${btnBase} bg-primary hover:bg-primary-600 text-white`;
  const btnOutline = `${btnBase} border-slate-300 text-slate-700`;

  const sensorFooter = (
    <footer className="flex flex-wrap items-center gap-x-5 gap-y-2 px-10 py-5 text-xs text-slate-600">
      <ScannerStatusIndicator connected={scannerState === 'ready'} />
      {scannerBannerNote && <span className="max-w-md text-slate-500">{scannerBannerNote}</span>}
      {session && (
        <>
          <span className="flex items-center gap-1.5">
            <Clock className="h-3.5 w-3.5" />
            Timeout: {session.maxDurationMinutes || 180} min max
          </span>
          {session.venue && <span>Venue: {session.venue}</span>}
        </>
      )}
    </footer>
  );

  const renderInitiateModal = () => (
    <Dialog open={isInitiateModalOpen} onOpenChange={setIsInitiateModalOpen}>
      <DialogContent className="sm:max-w-lg p-0 gap-0 overflow-hidden rounded-xl border-slate-300">
        <DialogHeader className="px-7 pt-5 pb-4 text-left space-y-0">
          <DialogTitle className="flex items-center gap-2 text-xl text-slate-800 font-bold">
            Initiate Class Session
          </DialogTitle>
          <DialogDescription className="text-[13px] text-slate-600 mt-1">
            Session initiation requires live fingerprint authorization from the course's assigned primary or substitute lecturer.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 px-7 py-4 text-xs text-slate-700">
          {initErrorMessage && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-900 flex items-start gap-2">
              <p className="text-xs leading-relaxed">{initErrorMessage}</p>
            </div>
          )}

          <div className="space-y-1.5">
            <label className="font-semibold text-slate-800">1. Select Enrolled Course Offering</label>
            <Select value={selectedOfferingId} onValueChange={setSelectedOfferingId}>
              <SelectTrigger className="h-11 text-[13px] rounded-[10px] border-slate-300">
                <SelectValue placeholder="Choose enrolled course offering..." />
              </SelectTrigger>
              <SelectContent>
                {eligibleOfferings.length === 0 ? (
                  <SelectItem value="__none__" disabled className="text-xs">
                    No enrolled offerings in active academic session
                  </SelectItem>
                ) : (
                  eligibleOfferings.map((off) => (
                    <SelectItem key={off.id} value={off.id} className="text-xs">
                      {off.course?.code} — {off.course?.title} ({off.course?.department?.name || off.academicSession})
                    </SelectItem>
                  ))
                )}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <label className="font-semibold text-slate-800">2. Lecture Venue (Optional)</label>
            <Input
              value={initVenue}
              onChange={(e) => setInitVenue(e.target.value)}
              placeholder="e.g. LT-101, Hall B..."
              className="h-11 text-[13px] rounded-[10px] border-slate-300"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="font-semibold text-slate-800">3. Authorizing Lecturer</label>
              <span
                className={cn(
                  'rounded-full px-2.5 py-0.5 text-[11px] font-semibold capitalize',
                  initAuthRole === 'primary' ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-slate-600'
                )}
              >
                {initAuthRole.replace('_', ' ')}
              </span>
            </div>
            <Select value={initLecturerId} onValueChange={setInitLecturerId}>
              <SelectTrigger className="h-11 text-[13px] rounded-[10px] border-slate-300">
                <SelectValue placeholder="Select assigned lecturer..." />
              </SelectTrigger>
              <SelectContent>
                {availableLecturers.length === 0 ? (
                  <SelectItem value="__none__" disabled className="text-xs">
                    No lecturers assigned to this offering
                  </SelectItem>
                ) : (
                  availableLecturers.map((l) => (
                    <SelectItem key={l.id} value={l.id} className="text-xs">
                      {l.fullName} ({l.isPrimary ? 'Primary' : 'Substitute'}
                      {l.isCrossDept ? ' • Cross-Dept' : ''}
                      {l.biometricEnrolled === false ? ' • Biometrics Not Enrolled' : ''})
                    </SelectItem>
                  ))
                )}
              </SelectContent>
            </Select>
          </div>

          <div className="p-3.5 border border-slate-200 rounded-lg space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="font-medium text-slate-600">Biometric Sensor Hardware</span>
              <ScannerStatusIndicator connected={scannerState === 'ready'} />
            </div>
            {scannerState !== 'ready' && (
              <p className="text-[11px] text-slate-500">
                {scannerBannerNote ||
                  'Scanner hardware unverified until ZKTeco optical sensor & ZKFinger SDK are installed.'}
              </p>
            )}
          </div>
        </div>

        <DialogFooter className="px-7 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-row items-center justify-end gap-2.5 sm:space-x-0">
          <Button variant="outline" size="sm" onClick={() => setIsInitiateModalOpen(false)} className={btnOutline}>
            Cancel
          </Button>
          <Button
            size="sm"
            disabled={isAuthorizingStart || !selectedOffering || !selectedLecturer}
            onClick={handleInitiateSession}
            className={`${btnPrimary} disabled:bg-slate-200 disabled:text-slate-500`}
          >
            <Fingerprint className="h-4 w-4" />
            {isAuthorizingStart ? 'Scanning Lecturer...' : 'Authorize & Start Session'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  /* ------------------------------------------------------------------ */
  /* No active session selected                                          */
  /* ------------------------------------------------------------------ */
  if (!session) {
    return (
      <div className="flex min-h-full flex-col bg-slate-50 text-slate-900">
        <section className="relative flex flex-wrap items-start justify-between gap-6 overflow-hidden bg-slate-700 px-6 pb-20 pt-7 text-white sm:px-10">
          <HeroRings />
          <div className="relative flex flex-col gap-5">
            <BrandMark />
            <div className="flex flex-col gap-1.5">
              <h1 className="text-[34px] font-semibold leading-tight tracking-tight">Session Capture Terminal</h1>
              <span className="text-sm text-slate-200">
                Student Capturer: {user?.fullName || 'Student Capturer'}
              </span>
            </div>
          </div>
          <div className="relative flex flex-wrap items-center gap-3">
            <Button
              onClick={() => {
                setInitErrorMessage(null);
                setIsInitiateModalOpen(true);
              }}
              className="h-11 gap-2 rounded-[10px] bg-white px-5 text-[13px] font-semibold text-slate-800 hover:bg-slate-100"
            >
              <Plus className="h-4 w-4" />
              Initiate Class Session
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={isLoggingOut}
              onClick={handleLogout}
              className="h-11 gap-2 rounded-[10px] border-white/30 bg-transparent px-4 text-[13px] font-semibold text-white hover:bg-white/10 hover:text-white"
            >
              <LogOut className="h-4 w-4" />
              {isLoggingOut ? 'Signing Out...' : 'Sign Out'}
            </Button>
          </div>
        </section>

        <main className="relative mx-auto -mt-12 w-full max-w-[1160px] flex-1 space-y-5 px-6 sm:px-10">
          {loadError && (
            <div className="flex items-center justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-900">
              <span>{loadError}</span>
              <Button size="sm" variant="outline" onClick={() => loadData(true)} className={btnOutline}>
                Retry
              </Button>
            </div>
          )}

          {sessionClosedSummary && (
            <div className="flex items-start justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4 text-slate-800 shadow-[0_12px_32px_rgba(15,23,42,0.08)]">
              <div className="flex items-start gap-3">
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
                <div>
                  <p className="text-sm font-semibold">
                    Session closed successfully — {sessionClosedSummary.courseCode}
                  </p>
                  <p className="mt-1 text-xs text-slate-600">
                    Closed by {sessionClosedSummary.lecturerName} with{' '}
                    {sessionClosedSummary.attendanceCount ?? 0} student attendance captures recorded.
                  </p>
                </div>
              </div>
              <Button size="sm" variant="outline" onClick={() => setSessionClosedSummary(null)} className={btnOutline}>
                Dismiss
              </Button>
            </div>
          )}

          {activeSessions.length > 0 && (
            <Card className="rounded-2xl border border-slate-200 bg-white shadow-[0_12px_32px_rgba(15,23,42,0.08)]">
              <CardContent className="space-y-2 p-5">
                <div className="flex items-center justify-between">
                  <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                    Active class sessions ({activeSessions.length})
                  </h2>
                  <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800">
                    Live
                  </span>
                </div>
                <div className="divide-y divide-slate-200">
                  {activeSessions.map((s) => (
                    <div key={s.id} className="flex items-center justify-between gap-4 py-3">
                      <div>
                        <p className="text-sm font-semibold text-slate-800">
                          {s.courseCode} — {s.courseTitle}
                        </p>
                        <p className="mt-0.5 text-xs text-slate-600">
                          Lecturer: {s.lecturerName || 'Assigned Lecturer'}
                          {s.venue ? ` • Venue: ${s.venue}` : ''}
                        </p>
                      </div>
                      <Button
                        size="sm"
                        onClick={async () => {
                          setSession(s);
                          setSessionClosedSummary(null);
                          await loadAttendanceForSession(s);
                        }}
                        className={btnPrimary}
                      >
                        <Play className="h-4 w-4" />
                        Resume capture
                      </Button>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}

          <Card className="rounded-2xl border border-slate-200 bg-white shadow-[0_12px_32px_rgba(15,23,42,0.08)]">
            <CardContent className="space-y-4 p-10 text-center">
              <div className="mx-auto max-w-md space-y-1">
                <h2 className="text-xl font-semibold text-slate-800">No class session selected</h2>
                <p className="text-[13px] text-slate-600">
                  Select an active class session above or start a new one authorized by the conducting lecturer's fingerprint.
                </p>
              </div>
              <div className="flex justify-center pt-2">
                <Button
                  size="sm"
                  onClick={() => {
                    setInitErrorMessage(null);
                    setIsInitiateModalOpen(true);
                  }}
                  className={btnPrimary}
                >
                  <Plus className="h-4 w-4" />
                  Initiate Class Session
                </Button>
              </div>
            </CardContent>
          </Card>
        </main>

        {sensorFooter}
        {renderInitiateModal()}
      </div>
    );
  }

  /* ------------------------------------------------------------------ */
  /* Active session                                                      */
  /* ------------------------------------------------------------------ */
  const enrolled = session.enrolledCount;
  const hasEnrolled = typeof enrolled === 'number' && enrolled > 0;
  const pct = hasEnrolled ? Math.min(100, Math.round((captureCount / enrolled) * 100)) : 0;
  const remaining = hasEnrolled ? Math.max(0, enrolled - captureCount) : 0;
  const RING_CIRC = 2 * Math.PI * 50;
  const ringDash = (pct / 100) * RING_CIRC;

  return (
    <div className="flex min-h-full flex-col bg-slate-50 text-slate-900">
      {/* Slate hero */}
      <section className="relative flex flex-wrap items-start justify-between gap-8 overflow-hidden bg-slate-700 px-6 pb-[88px] pt-7 text-white sm:px-10">
        <HeroRings />

        <div className="relative flex flex-col gap-5">
          <div className="flex items-center gap-2.5">
            <BrandMark />
            <span className="ml-2 flex h-[26px] items-center gap-2 rounded-full bg-emerald-50 px-2.5 text-[11px] font-semibold text-emerald-900">
              <span className="h-[7px] w-[7px] rounded-full bg-primary" />
              Live session
            </span>
          </div>

          <div className="flex flex-col gap-1.5">
            <h1 className="text-[34px] font-semibold leading-tight tracking-tight">
              {session.courseCode || 'Class Session'}
              {session.courseTitle ? ` · ${session.courseTitle}` : ''}
            </h1>
            <span className="text-sm text-slate-200">
              {session.venue ? `${session.venue} · ` : ''}Lecturer: {session.lecturerName || 'Assigned'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Button
              variant="outline"
              onClick={() => {
                setCloseErrorMessage(null);
                setIsCloseModalOpen(true);
              }}
              className="h-11 gap-2 rounded-[10px] border-0 bg-white px-[18px] text-[13px] font-semibold text-rose-700 hover:bg-rose-50 hover:text-rose-800"
            >
              <StopCircle className="h-4 w-4" />
              Close session
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={isLoggingOut}
              onClick={handleLogout}
              className="h-11 gap-2 rounded-[10px] border-white/30 bg-transparent px-4 text-[13px] font-semibold text-white hover:bg-white/10 hover:text-white"
            >
              <LogOut className="h-4 w-4" />
              {isLoggingOut ? 'Signing Out...' : 'Sign Out'}
            </Button>
          </div>
        </div>

        <div className="relative flex items-center gap-5">
          <div className="relative h-[120px] w-[120px]">
            <svg width="120" height="120" viewBox="0 0 120 120" fill="none" aria-hidden="true">
              <circle cx="60" cy="60" r="50" stroke="#fff" strokeOpacity="0.18" strokeWidth="10" />
              <circle
                cx="60"
                cy="60"
                r="50"
                stroke="#34D399"
                strokeWidth="10"
                strokeLinecap="round"
                strokeDasharray={`${ringDash} ${RING_CIRC}`}
                transform="rotate(-90 60 60)"
                style={{ transition: 'stroke-dasharray 500ms ease' }}
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-3xl font-semibold leading-none tabular-nums">{captureCount}</span>
              {hasEnrolled && <span className="mt-0.5 text-[11px] text-slate-300">of {enrolled}</span>}
            </div>
          </div>
          <div className="flex flex-col gap-0.5">
            <span className="text-[11px] font-semibold uppercase tracking-widest text-slate-300">
              Students verified
            </span>
            {hasEnrolled ? (
              <>
                <span className="text-[22px] font-semibold">{pct}%</span>
                <span className="text-xs text-slate-300">{remaining} still to scan</span>
              </>
            ) : (
              <span className="text-xs text-slate-300">Enrolment total not available</span>
            )}
          </div>
        </div>
      </section>

      {/* Scanner card + recent captures, overlapping the hero */}
      <main className="relative -mt-14 grid flex-1 grid-cols-1 gap-6 px-10 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <Card className="rounded-2xl border border-slate-200 bg-white shadow-[0_12px_32px_rgba(15,23,42,0.08)]">
          <CardContent className="flex min-h-[380px] flex-col items-center justify-center p-9 text-center">
            {capturePhase === 'ready' && (
              <div className="flex flex-col items-center gap-5">
                <div className="relative flex h-[184px] w-[184px] items-center justify-center">
                  <svg
                    width="184"
                    height="184"
                    viewBox="0 0 184 184"
                    fill="none"
                    stroke="#047857"
                    strokeWidth="1.5"
                    className="absolute left-0 top-0"
                    aria-hidden="true"
                  >
                    <circle cx="92" cy="92" r="90" strokeOpacity="0.1" />
                    <circle cx="92" cy="92" r="76" strokeOpacity="0.2" />
                  </svg>
                  <div className="flex h-[112px] w-[112px] items-center justify-center rounded-full border border-emerald-200 bg-emerald-50 text-primary">
                    <Fingerprint className="h-14 w-14" strokeWidth={1.4} />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <h2 className="text-2xl font-semibold tracking-tight">Present enrolled student finger</h2>
                  <p className="mx-auto max-w-sm text-[13px] leading-relaxed text-slate-600">
                    Every attendee, including the student capturer, verifies attendance by fingerprint for{' '}
                    <span className="font-semibold text-slate-800">{session.courseCode}</span>.
                  </p>
                </div>
                <Button
                  size="lg"
                  onClick={handleCapture}
                  className="h-[52px] gap-2.5 rounded-[10px] bg-primary px-7 text-sm font-semibold text-white hover:bg-primary-600"
                >
                  <Fingerprint className="h-5 w-5" />
                  Capture student fingerprint
                </Button>
                <span className="text-xs text-slate-500">Provisional, confirmed by the server</span>
              </div>
            )}

            {capturePhase === 'scanning' && (
              <div className="flex animate-fade-in flex-col items-center gap-5">
                <div className="relative flex h-[184px] w-[184px] items-center justify-center">
                  <svg
                    width="184"
                    height="184"
                    viewBox="0 0 184 184"
                    fill="none"
                    stroke="#047857"
                    strokeWidth="1.5"
                    className="absolute left-0 top-0"
                    aria-hidden="true"
                  >
                    <circle cx="92" cy="92" r="90" strokeOpacity="0.1" />
                    <circle cx="92" cy="92" r="76" strokeOpacity="0.2" />
                  </svg>
                  <div className="flex h-[112px] w-[112px] animate-pulse items-center justify-center rounded-full border border-emerald-200 bg-emerald-100 text-primary">
                    <Fingerprint className="h-14 w-14" strokeWidth={1.4} />
                  </div>
                  <div className="absolute inset-[36px] animate-spin rounded-full border-4 border-primary border-t-transparent" />
                </div>
                <div className="space-y-1">
                  <h2 className="text-2xl font-semibold tracking-tight">Scanning…</h2>
                  <p className="text-[13px] text-slate-600">Keep the finger steady until verification completes.</p>
                </div>
              </div>
            )}

            {capturePhase === 'result' && lastResult && (
              <div className="mx-auto flex w-full max-w-md animate-fade-in flex-col items-center gap-5" role="status">
                {lastResult.type === 'success' && (
                  <div className="flex w-full flex-col items-center gap-2 rounded-[14px] border border-emerald-200 bg-emerald-50 p-6 text-emerald-950">
                    <div className="flex h-[60px] w-[60px] items-center justify-center rounded-full border border-emerald-200 bg-white text-primary">
                      <CheckCircle2 className="h-8 w-8" />
                    </div>
                    <span className="text-[11px] font-semibold uppercase tracking-widest text-primary">
                      Attendance verified
                    </span>
                    <span className="text-2xl font-semibold tracking-tight text-emerald-900">
                      {lastResult.personName}
                    </span>
                    <span className="font-mono text-[13px] text-emerald-800">
                      {lastResult.registrationNumber} · {formatTime(lastResult.timestamp)}
                    </span>
                  </div>
                )}

                {lastResult.type === 'duplicate' && (
                  <div className="flex w-full flex-col items-center gap-2 rounded-[14px] border border-slate-200 bg-slate-50 p-6 text-slate-900">
                    <div className="flex h-[60px] w-[60px] items-center justify-center rounded-full bg-slate-100 text-slate-600">
                      <Copy className="h-7 w-7" />
                    </div>
                    <span className="text-[11px] font-semibold uppercase tracking-widest text-slate-600">
                      Already recorded
                    </span>
                    <span className="text-2xl font-semibold tracking-tight">{lastResult.personName}</span>
                    <p className="text-xs text-slate-600">
                      Duplicate scan ignored. Original capture at {formatTime(lastResult.originalTimestamp)}.
                    </p>
                  </div>
                )}

                {lastResult.type === 'no_match' && (
                  <div className="flex w-full flex-col items-center gap-2 rounded-[14px] border border-rose-200 bg-rose-50 p-6 text-rose-950">
                    <div className="flex h-[60px] w-[60px] items-center justify-center rounded-full bg-rose-100 text-rose-700">
                      <XCircle className="h-8 w-8" />
                    </div>
                    <span className="text-[11px] font-semibold uppercase tracking-widest text-rose-700">
                      No biometric match
                    </span>
                    <p className="text-[13px] text-slate-700">
                      This fingerprint does not match any student enrolled in {session.courseCode}.
                    </p>
                  </div>
                )}

                {lastResult.type !== 'success' &&
                  lastResult.type !== 'duplicate' &&
                  lastResult.type !== 'no_match' && (
                    <div className="flex w-full flex-col items-center gap-2 rounded-[14px] border border-rose-200 bg-rose-50 p-6 text-rose-950">
                      <span className="text-[11px] font-semibold uppercase tracking-widest text-rose-700">
                        Capture not recorded
                      </span>
                      <p className="text-[13px] text-slate-700">
                        {(lastResult as any).message || 'Verification failed. Retry capture.'}
                      </p>
                    </div>
                  )}

                <Button
                  onClick={() => setCapturePhase('ready')}
                  className="h-[52px] gap-2.5 rounded-[10px] bg-primary px-7 text-sm font-semibold text-white hover:bg-primary-600"
                >
                  <RotateCcw className="h-4 w-4" />
                  Ready for next student
                </Button>
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-[0_12px_32px_rgba(15,23,42,0.08)]">
          <div className="flex items-center justify-between px-5 pb-1 pt-5">
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-600">
              Recent attendance captures
            </h2>
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
              {recentCaptures.length}
            </span>
          </div>
          <CardContent className="p-0">
            {recentCaptures.length === 0 ? (
              <div className="px-5 py-8 text-center text-xs text-slate-500">
                No attendance captures recorded in this session yet.
              </div>
            ) : (
              <ul className="max-h-[420px] divide-y divide-slate-200 overflow-y-auto px-5">
                {recentCaptures.map((rc) => (
                  <li key={rc.id} className="flex items-center gap-3 py-2.5 text-xs">
                    <span
                      className={cn(
                        'flex h-8 w-8 flex-none items-center justify-center rounded-full text-[11px] font-semibold',
                        rc.type === 'success' ? 'bg-emerald-50 text-emerald-900' : 'bg-slate-100 text-slate-700'
                      )}
                    >
                      {initials(rc.name)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-semibold text-slate-800">{rc.name}</p>
                      <p className="font-mono text-[11px] text-slate-500">
                        {rc.matric} • {rc.time}
                      </p>
                    </div>
                    <span
                      className={cn(
                        'shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold',
                        rc.type === 'success'
                          ? 'bg-emerald-50 text-emerald-800'
                          : rc.type === 'duplicate'
                            ? 'bg-slate-100 text-slate-600'
                            : 'bg-slate-100 text-rose-700'
                      )}
                    >
                      {rc.type === 'success' ? 'Verified' : rc.type === 'duplicate' ? 'Duplicate' : 'No Match'}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </main>

      {sensorFooter}

      {/* Session Closure Modal: Real Same-Lecturer Biometric Verification */}
      <Dialog open={isCloseModalOpen} onOpenChange={setIsCloseModalOpen}>
        <DialogContent className="sm:max-w-md p-0 gap-0 overflow-hidden rounded-xl border-slate-300">
          <DialogHeader className="px-7 pt-5 pb-4 text-left space-y-0">
            <DialogTitle className="flex items-center gap-2 text-xl text-slate-800 font-bold">
              <StopCircle className="h-5 w-5 text-rose-600" />
              Close Session — Lecturer Authorization
            </DialogTitle>
            <DialogDescription className="text-[13px] text-slate-600 mt-1">
              Ending this session requires biometric verification by the <strong>same lecturer</strong> who authorized its start ({session.lecturerName || 'authorizing lecturer'}).
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3.5 px-7 py-4 text-xs text-slate-700">
            <div className="border border-slate-200 rounded-lg p-3.5 space-y-1">
              <p className="text-slate-500">Original Authorizing Lecturer</p>
              <p className="font-bold text-sm text-slate-800">{session.lecturerName || 'Authorizing Lecturer'}</p>
              <p className="text-[11px] text-slate-500 font-mono">
                Lecturer ID: {session.authorizingLecturerId || session.lecturerId}
              </p>
            </div>

            <div className="border border-slate-200 rounded-lg p-3 flex items-center justify-between">
              <span className="text-slate-600 font-medium">Biometric Sensor</span>
              <ScannerStatusIndicator connected={scannerState === 'ready'} />
            </div>

            {closeErrorMessage && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-900 flex items-start gap-2">
                <p className="text-xs leading-relaxed">{closeErrorMessage}</p>
              </div>
            )}

            <Button
              type="button"
              disabled={isClosingScanning}
              onClick={handleVerifyLecturerForClosure}
              className="w-full h-11 rounded-[10px] bg-primary hover:bg-primary-600 text-white text-xs font-semibold gap-2"
            >
              <Fingerprint className="h-4 w-4" />
              {isClosingScanning
                ? 'Verifying Lecturer Fingerprint...'
                : 'Scan Authorizing Lecturer Fingerprint & Close Session'}
            </Button>
          </div>

          <DialogFooter className="px-7 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-row items-center justify-end sm:space-x-0">
            <Button variant="outline" size="sm" onClick={() => setIsCloseModalOpen(false)} className={btnOutline}>
              Cancel
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {renderInitiateModal()}
    </div>
  );
}

export default AttendanceCapturePage;