/**
 * Active Attendance Capture Workspace
 */
import React, { useState, useEffect, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { Header } from '@/components/layout/header';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { ScannerStatusIndicator, ConnectionIndicator } from '@/components/common/status-indicators';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { PageSkeleton } from '@/components/common/empty-error-states';
import { RoleGuard } from '@/components/common/role-guard';
import { scannerService } from '@/services/scanner-service';
import { useSyncStore } from '@/stores/sync-store';
import { useAuthStore } from '@/stores/auth-store';
import { useToast } from '@/hooks';
import { api } from '@/api';
import { formatTime, cn } from '@/lib/utils';
import { isSessionCapturer } from '@/lib/permissions';
import { validateGeofenceAgainstPolicy } from '@/services/geolocation-service';
import type {
  Session, CaptureResult, ScannerState, GeofenceStatus,
  Course, Lecturer, SessionAuthorizationType
} from '@/types';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  Fingerprint, CheckCircle2, XCircle, AlertTriangle, Copy,
  WifiOff, StopCircle, RotateCcw,
  Clock, UserCheck, ShieldCheck, RefreshCw, Plus, Play,
} from 'lucide-react';

type CapturePhase = 'ready' | 'scanning' | 'processing' | 'result';

export function AttendanceCapturePage() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const navigate = useNavigate();
  const { user } = useAuthStore();
  const { toast } = useToast();
  const connection = useSyncStore(s => s.connection);
  const pendingEvents = useSyncStore(s => s.pendingEvents);
  const syncNow = useSyncStore(s => s.syncNow);

  const [session, setSession] = useState<Session | null>(null);
  const [activeSessions, setActiveSessions] = useState<Session[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [lecturers, setLecturers] = useState<Lecturer[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [scannerState, setScannerState] = useState<ScannerState>('ready');
  const [capturePhase, setCapturePhase] = useState<CapturePhase>('ready');
  const [lastResult, setLastResult] = useState<CaptureResult | null>(null);
  const [captureCount, setCaptureCount] = useState(0);
  const [recentCaptures, setRecentCaptures] = useState<Array<{ id: string; name?: string; type: string; time: string; matric?: string }>>([
    { id: 'rc-1', name: 'Oluwaseun Adeyemi', matric: 'CSC/2026/0012', type: 'success', time: '10:05 AM' },
    { id: 'rc-2', name: 'Ngozi Chukwuma', matric: 'CSC/2026/0023', type: 'success', time: '10:06 AM' },
  ]);
  const [geofenceStatus, setGeofenceStatus] = useState<GeofenceStatus>('inside');

  // Close Session Modal State
  const [isCloseModalOpen, setIsCloseModalOpen] = useState(false);
  const [isClosingScanning, setIsClosingScanning] = useState(false);
  const [closeErrorMessage, setCloseErrorMessage] = useState<string | null>(null);
  const [sessionClosedSummary, setSessionClosedSummary] = useState<Session | null>(null);

  // Initiate New Session Modal State (Section 31)
  const [isInitiateModalOpen, setIsInitiateModalOpen] = useState(false);
  const [initCourseCode, setInitCourseCode] = useState('');
  const [initVenue, setInitVenue] = useState('Lecture Theatre 1');
  const [initLecturerId, setInitLecturerId] = useState('');
  const [initAuthRole, setInitAuthRole] = useState<SessionAuthorizationType>('primary');
  const [isAuthorizingStart, setIsAuthorizingStart] = useState(false);

  const loadData = useCallback(async (isInitial = false) => {
    if (isInitial) {
      setIsLoading(true);
    }
    try {
      const [allSessions, allCourses, allLecturers, policies] = await Promise.all([
        api.getSessions(),
        api.getCourses(),
        api.getLecturers(),
        api.getPolicies(),
      ]);

      // Check geofence status against effective institutional policy if geolocation is available
      if (typeof window !== 'undefined' && navigator.geolocation) {
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            const check = validateGeofenceAgainstPolicy(
              { latitude: pos.coords.latitude, longitude: pos.coords.longitude },
              policies
            );
            if (check.status !== 'unavailable') {
              setGeofenceStatus(check.status);
            }
          },
          () => {
            // Geolocation unavailable or denied
          },
          { timeout: 3000 }
        );
      }

      const active = allSessions.filter(s => s.status === 'active' || s.state === 'active');
      setActiveSessions(active);
      setCourses(allCourses);
      setLecturers(allLecturers);

      if (allCourses.length > 0) {
        setInitCourseCode(prev => prev || allCourses[0].code);
      }
      if (allLecturers.length > 0) {
        setInitLecturerId(prev => prev || allLecturers[0].id);
      }

      if (sessionId) {
        const found = allSessions.find(s => s.id === sessionId);
        if (found) setSession(found);
      } else {
        setSession(prev => {
          if (prev && active.some(s => s.id === prev.id)) {
            return active.find(s => s.id === prev.id) || prev;
          }
          return active.length > 0 ? active[0] : null;
        });
      }
    } catch (err) {
      console.error('Failed to load capture workspace data:', err);
      toast.error('Failed to load session capture workspace');
    } finally {
      setIsLoading(false);
    }
  }, [sessionId]);

  useEffect(() => {
    loadData(true);
  }, [loadData]);

  useEffect(() => {
    const unsubscribe = scannerService.onStateChange(setScannerState);
    scannerService.connect();
    return () => unsubscribe();
  }, []);

  // Update lecturer assignment role automatically when course or lecturer changes
  useEffect(() => {
    if (!initCourseCode || !initLecturerId) return;
    const crs = courses.find(c => c.code === initCourseCode);
    if (!crs) return;

    if (crs.primaryLecturerId === initLecturerId) {
      setInitAuthRole('primary');
    } else if (crs.substituteLecturerId === initLecturerId) {
      setInitAuthRole('pre_assigned_substitute');
    } else {
      setInitAuthRole('ad_hoc_substitute');
    }
  }, [initCourseCode, initLecturerId, courses]);

  // Handle Session Initiation (Section 31)
  const handleInitiateSession = async () => {
    if (connection === 'offline') {
      toast.error('Desktop class attendance capture is online only. Please connect to campus network.');
      return;
    }

    const crs = courses.find(c => c.code === initCourseCode);
    const lec = lecturers.find(l => l.id === initLecturerId);
    if (!crs || !lec) {
      toast.error('Please select both a valid course and lecturer');
      return;
    }

    setIsAuthorizingStart(true);
    try {
      // Simulate lecturer biometric scan on optical sensor
      await new Promise(r => setTimeout(r, 600));

      const newSess = await api.createSession({
        courseCode: crs.code,
        courseTitle: crs.title,
        departmentId: crs.departmentId,
        departmentName: crs.departmentName,
        venue: initVenue,
        createdById: user?.id || 'stu-capturer',
        createdByName: user?.fullName || 'Student Capturer',
        lecturerId: lec.id,
        lecturerName: lec.fullName,
        authorizationType: initAuthRole,
        status: 'active',
        state: 'active',
        enrolledCount: 75,
        startTime: new Date().toISOString(),
      });

      setSession(newSess);
      setActiveSessions(prev => [newSess, ...prev]);
      setSessionClosedSummary(null);
      setCaptureCount(0);
      setIsInitiateModalOpen(false);
      toast.success(`Session for ${crs.code} authorized by ${lec.fullName} (${initAuthRole.replace('_', ' ')}). Capture is ACTIVE.`);
    } catch (err) {
      toast.error('Failed to initiate class session');
    } finally {
      setIsAuthorizingStart(false);
    }
  };

  const handleCapture = useCallback(async (isSelfAttendance: boolean = false) => {
    const isConnOffline = connection === 'offline' || useSyncStore.getState().connection === 'offline';
    if (isConnOffline) {
      setLastResult({
        type: 'error',
        message: 'Desktop class attendance capture is online only. Please connect to campus network.',
        timestamp: new Date().toISOString(),
      } as any);
      setCapturePhase('result');
      setTimeout(() => setCapturePhase('ready'), 3500);
      return;
    }

    if (scannerState === 'disconnected') return;

    if (geofenceStatus === 'outside') {
      setLastResult({
        type: 'geofence_rejected',
        message: 'Capture rejected: Device is outside institutional geofence',
        timestamp: new Date().toISOString(),
      });
      setCapturePhase('result');
      setTimeout(() => setCapturePhase('ready'), 3500);
      return;
    }

    setCapturePhase('scanning');
    setLastResult(null);

    try {
      const desktop = typeof window !== 'undefined' ? (window as any).bcamsDesktop : null;
      if (session && desktop?.scanner?.capture) {
        // Local-first Workstation Class Capture Workflow (L5, L10, L17, O1, O2)
        const capturePayload = {
          sessionId: session.id,
          courseOfferingId: session.courseOfferingId || session.id,
          studentPersonId: isSelfAttendance ? (user?.id || 'stu-001') : undefined,
          qualityScore: 95,
          coordinates: {
            latitude: (window as any).__bcamsUserCoords?.latitude ?? 6.5244,
            longitude: (window as any).__bcamsUserCoords?.longitude ?? 3.3792,
            accuracy: 10,
            source: 'gps',
          },
          venueCoordinates: (session as any).venueCoordinates || {
            approvedLatitude: 6.5244,
            approvedLongitude: 3.3792,
            geofenceRadiusMeters: 100,
          },
        };

        const res = await (window as any).bcamsDesktop.scanner.capture(capturePayload);

        if (!res.success) {
          const failType: 'no_match' | 'geofence_rejected' | 'error' =
            res.reason === 'GEOFENCE_REJECTED' || res.status === 'GEOFENCE_REJECTED'
              ? 'geofence_rejected'
              : res.reason === 'NOT_ENROLLED' || res.status === 'NOT_ENROLLED'
                ? 'no_match'
                : 'error';

          setLastResult({
            type: failType,
            message: res.message || 'Capture failed',
            timestamp: new Date().toISOString(),
          } as any);
          setCapturePhase('result');
          setTimeout(() => setCapturePhase('ready'), 3500);
          return;
        }

        const validResult: CaptureResult = {
          type: 'success',
          personId: res.studentId || 'stu-001',
          personName: res.studentName || 'Student',
          registrationNumber: res.matricNumber || 'MATRIC',
          qualityScore: 95,
          timestamp: res.timestamp || new Date().toISOString(),
        };

        setLastResult(validResult);
        setCapturePhase('result');
        setCaptureCount((c) => c + 1);

        const newCapture = {
          id: res.eventId || `rc-${Date.now().toString().slice(-4)}`,
          name: validResult.personName,
          matric: validResult.registrationNumber || 'MATRIC',
          type: validResult.type,
          time: formatTime(validResult.timestamp),
        };
        setRecentCaptures((prev) => [newCapture, ...prev.slice(0, 8)]);
        setTimeout(() => setCapturePhase('ready'), 3000);
        return;
      }

      // Non-electron test fallback
      let result: CaptureResult;
      if (isSelfAttendance) {
        const now = new Date().toISOString();
        result = {
          type: 'success',
          personId: user?.id || 'stu-001',
          personName: user?.fullName || 'Amina Ibrahim',
          registrationNumber: user?.matricNumber || 'CSC/2026/0045',
          qualityScore: 96,
          timestamp: now,
        };
      } else {
        result = await scannerService.startCapture();
      }

      setLastResult(result);
      setCapturePhase('result');

      if (result.type === 'success' && 'personName' in result) {
        setCaptureCount((c) => c + 1);
        const newCapture = {
          id: `rc-${Date.now().toString().slice(-4)}`,
          name: result.personName,
          matric: result.registrationNumber || 'MATRIC',
          type: result.type,
          time: formatTime(result.timestamp),
        };
        setRecentCaptures((prev) => [newCapture, ...prev.slice(0, 8)]);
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
  }, [scannerState, geofenceStatus, session, user, connection]);

  // Execute Same-Lecturer Session Closure (Section 21 & 32)
  const handleVerifyLecturerForClosure = async (simulateMatching: boolean) => {
    if (connection === 'offline') {
      setCloseErrorMessage('Desktop class attendance operations are online only. Please connect to campus network.');
      return;
    }

    setIsClosingScanning(true);
    setCloseErrorMessage(null);

    try {
      if (!session) return;

      // If simulateMatching is true, pass the same authorizing lecturer's ID
      // If false, pass an unauthorized lecturer's ID to demonstrate strict rejection
      const testLecturerId = simulateMatching ? session.lecturerId : 'lec-unauthorized-099';

      const response = await api.closeSessionWithLecturer(session.id, testLecturerId);

      if (response.success && response.session) {
        setSessionClosedSummary(response.session);
        setSession(null);
        setActiveSessions(prev => prev.filter(s => s.id !== session.id));
        toast.success(`Session for ${session.courseCode} closed successfully with lecturer authorization.`);
        setIsCloseModalOpen(false);
      } else {
        setCloseErrorMessage(
          response.error || `Closure Authorization Denied: Only the same lecturer who authorized session start (${session.lecturerName}) is permitted to close this session.`
        );
      }
    } catch {
      setCloseErrorMessage('Biometric transmission error. Please retry verification.');
    } finally {
      setIsClosingScanning(false);
    }
  };

  if (isLoading) {
    return <PageSkeleton />;
  }

  // Guard: ONLY Student Session Capturer should access this operational workspace (Section 22)
  if (!isSessionCapturer(user)) {
    return (
      <RoleGuard capabilities={['session_capture']}>
        <div />
      </RoleGuard>
    );
  }

  // Shared UI class names (presentation only)
  const btnBase = 'h-11 px-5 rounded-[10px] text-[13px] font-semibold gap-2';
  const btnPrimary = `${btnBase} bg-primary hover:bg-primary-600 text-white`;
  const btnOutline = `${btnBase} border-slate-300 text-slate-700`;
  const offlineBanner = (
    <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 flex items-center gap-3 text-amber-900 text-xs font-medium">
      <WifiOff className="h-4 w-4 shrink-0 text-amber-600" />
      <span>Desktop class attendance capture is online only. Please connect to campus network.</span>
    </div>
  );

  const renderInitiateModal = () => (
    <Dialog open={isInitiateModalOpen} onOpenChange={setIsInitiateModalOpen}>
      <DialogContent className="sm:max-w-lg p-0 gap-0 overflow-hidden rounded-xl border-slate-300">
        <DialogHeader className="px-7 pt-5 pb-4 text-left space-y-0">
          <DialogTitle className="flex items-center gap-2 text-xl text-slate-800 font-bold">
            <Plus className="h-5 w-5 text-primary" />
            Initiate Class Session
          </DialogTitle>
          <DialogDescription className="text-[13px] text-slate-600 mt-1">
            Class session creation requires biometric verification by the course's designated lecturer or an approved substitute.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 px-7 py-4 text-xs text-slate-700">
          <div className="space-y-1.5">
            <label className="font-semibold text-slate-800">1. Select Eligible Course</label>
            <Select value={initCourseCode} onValueChange={setInitCourseCode}>
              <SelectTrigger className="h-11 text-[13px] rounded-[10px] border-slate-300">
                <SelectValue placeholder="Choose course..." />
              </SelectTrigger>
              <SelectContent>
                {courses.map(c => (
                  <SelectItem key={c.id || c.code} value={c.code} className="text-xs">
                    {c.code} — {c.title} ({c.departmentName})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <label className="font-semibold text-slate-800">2. Lecture Venue</label>
            <Input
              value={initVenue}
              onChange={e => setInitVenue(e.target.value)}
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
                <SelectValue placeholder="Select authorizing lecturer..." />
              </SelectTrigger>
              <SelectContent>
                {lecturers.map(l => (
                  <SelectItem key={l.id} value={l.id} className="text-xs">
                    {l.fullName} ({l.departmentName})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="p-3.5 border border-slate-200 rounded-lg space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="font-medium text-slate-600">Geofence Perimeter Status</span>
              <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800">
                Inside Venue Geofence (Verified)
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="font-medium text-slate-600">Biometric Sensor Status</span>
              <span className="text-emerald-800 font-semibold flex items-center gap-1">
                <CheckCircle2 className="h-3.5 w-3.5" /> Sensor Ready
              </span>
            </div>
          </div>
        </div>

        <DialogFooter className="px-7 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-row items-center justify-end gap-2.5 sm:space-x-0">
          <Button variant="outline" size="sm" onClick={() => setIsInitiateModalOpen(false)} className={btnOutline}>
            Cancel
          </Button>
          <Button
            size="sm"
            disabled={isAuthorizingStart || !initCourseCode || !initLecturerId}
            onClick={handleInitiateSession}
            className={`${btnPrimary} disabled:bg-slate-200 disabled:text-slate-500`}
          >
            <Fingerprint className="h-4 w-4" />
            {isAuthorizingStart ? 'Verifying Lecturer...' : 'Authorize & Start Session'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  if (!session) {
    return (
      <div className="flex flex-col min-h-full bg-slate-50">
        <Header
          title="Session Capture Terminal"
          subtitle={`Student Capturer: ${user?.fullName || 'Student Capturer'} | Operational capture station`}
          actions={
            <div className="flex items-center gap-2.5">
              <Button variant="outline" size="sm" onClick={() => syncNow()} className={btnOutline}>
                <RefreshCw className="h-4 w-4" />
                Sync Station
              </Button>
              <Button size="sm" onClick={() => setIsInitiateModalOpen(true)} className={btnPrimary}>
                <Plus className="h-4 w-4" />
                Initiate Class Session
              </Button>
            </div>
          }
        />

        <div className="flex-1 px-8 py-6 space-y-5 max-w-[1000px] mx-auto w-full">
          {connection === 'offline' && offlineBanner}

          {sessionClosedSummary && (
            <div className="p-4 rounded-xl bg-white border border-slate-200 text-slate-800 flex items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <CheckCircle2 className="h-5 w-5 text-primary mt-0.5 shrink-0" />
                <div>
                  <p className="font-bold text-sm">
                    Session Closed Successfully — {sessionClosedSummary.courseCode}
                  </p>
                  <p className="text-xs text-slate-600 mt-1">
                    Closed by authorizing lecturer ({sessionClosedSummary.lecturerName}) with {sessionClosedSummary.attendanceCount} total student attendance captures recorded.
                  </p>
                </div>
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setSessionClosedSummary(null)}
                className={btnOutline}
              >
                Dismiss
              </Button>
            </div>
          )}

          {activeSessions.length > 0 && (
            <Card className="border border-slate-200 bg-white shadow-none rounded-xl">
              <CardContent className="p-5 space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Active Class Sessions in Progress ({activeSessions.length})
                  </h3>
                  <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800">
                    Live
                  </span>
                </div>
                <div className="divide-y divide-slate-200">
                  {activeSessions.map(s => (
                    <div key={s.id} className="py-3 flex items-center justify-between gap-4">
                      <div>
                        <p className="font-semibold text-sm text-slate-800">{s.courseCode} — {s.courseTitle}</p>
                        <p className="text-xs text-slate-600 mt-0.5">
                          Lecturer: {s.lecturerName} • Venue: {s.venue} • {s.attendanceCount} captured
                        </p>
                      </div>
                      <Button
                        size="sm"
                        onClick={() => {
                          setSession(s);
                          setSessionClosedSummary(null);
                        }}
                        className={btnPrimary}
                      >
                        <Play className="h-4 w-4" />
                        Resume Capture
                      </Button>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}

          <div className="rounded-xl border-[1.5px] border-dashed border-slate-400 bg-white px-8 py-10 flex flex-col items-center text-center">
            <div className="h-24 w-24 rounded-full bg-emerald-50 border border-emerald-200 flex items-center justify-center mb-5">
              <Fingerprint className="h-12 w-12 text-primary" />
            </div>
            <h2 className="text-xl font-bold text-slate-800">Initiate Class Session</h2>
            <p className="text-[13px] text-slate-600 mt-1.5 max-w-md leading-relaxed">
              Select an eligible course offering and have the assigned lecturer biometrically authorize the session with their fingerprint.
            </p>
            <Button
              size="lg"
              onClick={() => setIsInitiateModalOpen(true)}
              className="mt-5 h-[52px] px-7 rounded-[10px] bg-primary hover:bg-primary-600 text-white text-sm font-semibold gap-2"
            >
              <Plus className="h-4 w-4" />
              Initiate New Class Session
            </Button>
          </div>
        </div>

        {renderInitiateModal()}
      </div>
    );
  }

  return (
    <div className="flex flex-col min-h-full bg-slate-50">
      {/* Capturer Header */}
      <Header
        title={`Live Attendance Capture • ${session.courseCode}`}
        subtitle={`Student Capturer: ${user?.fullName || 'Student Capturer'} | Venue: ${session.venue || 'Allocated Hall'}`}
        actions={
          <div className="flex items-center gap-2.5">
            {activeSessions.length > 1 && (
              <Select
                value={session.id}
                onValueChange={(val) => {
                  const s = activeSessions.find(x => x.id === val);
                  if (s) setSession(s);
                }}
              >
                <SelectTrigger className="h-11 text-[13px] w-[170px] rounded-[10px] border-slate-300">
                  <SelectValue placeholder="Switch Session" />
                </SelectTrigger>
                <SelectContent>
                  {activeSessions.map(s => (
                    <SelectItem key={s.id} value={s.id} className="text-xs">
                      {s.courseCode} ({s.venue})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <Button variant="outline" size="sm" onClick={() => setIsInitiateModalOpen(true)} className={btnOutline}>
              <Plus className="h-4 w-4" />
              New Session
            </Button>
            <Button variant="outline" size="sm" onClick={() => syncNow()} className={btnOutline}>
              <RefreshCw className="h-4 w-4" />
              Sync Station
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setCloseErrorMessage(null);
                setIsCloseModalOpen(true);
              }}
              className={`${btnBase} border-rose-300 text-rose-700 hover:bg-rose-50 hover:text-rose-800`}
            >
              <StopCircle className="h-4 w-4" />
              Close Session
            </Button>
          </div>
        }
      />

      <div className="flex-1 px-8 py-6 space-y-5 max-w-[1120px] mx-auto w-full">
        {connection === 'offline' && capturePhase !== 'result' && offlineBanner}

        {/* Workstation Hardware & Telemetry Bar (Section 22 & 23) */}
        <div className="bg-white border border-slate-200 rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-5">
            <div>
              <p className="text-[11px] text-slate-500 font-medium">Workstation Sensor</p>
              <div className="flex items-center gap-1.5 mt-0.5">
                <ScannerStatusIndicator connected={scannerState !== 'disconnected'} />
              </div>
            </div>

            <div className="h-8 w-px bg-slate-200" />

            <div>
              <p className="text-[11px] text-slate-500 font-medium">Local Network</p>
              <div className="flex items-center gap-1.5 mt-0.5">
                <ConnectionIndicator status={connection} />
                <span className="text-xs font-semibold text-slate-800 capitalize">{connection}</span>
              </div>
            </div>

            <div className="h-8 w-px bg-slate-200" />

            <div>
              <p className="text-[11px] text-slate-500 font-medium">Queue Synchronization</p>
              <p className="text-xs font-semibold text-slate-800 mt-0.5">
                {pendingEvents > 0 ? `${pendingEvents} pending sync` : 'All events synced'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <span className="flex items-center gap-1.5 rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-mono text-slate-600">
              <Clock className="h-3.5 w-3.5" />
              Timeout: {session.maxDurationMinutes || 120}m max
            </span>
            <span className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-mono text-slate-600">
              Venue: {session.venue || 'Lecture Hall A'}
            </span>
          </div>
        </div>

        {/* Main Capture Zone */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* Scanner Interaction Card */}
          <div className="lg:col-span-2">
            <Card className="border border-slate-200 shadow-none bg-white rounded-xl h-full">
              <CardContent className="p-8 flex flex-col items-center justify-center min-h-[380px] text-center">
                {capturePhase === 'ready' && (
                  <div className="space-y-4">
                    <div className="h-[104px] w-[104px] rounded-full bg-emerald-50 text-primary border border-emerald-200 flex items-center justify-center mx-auto">
                      <Fingerprint className="h-14 w-14" />
                    </div>
                    <div>
                      <h2 className="text-xl font-bold text-slate-800">Ready to Scan Student Fingerprint</h2>
                      <p className="text-[13px] text-slate-600 mt-1.5 max-w-sm mx-auto leading-relaxed">
                        Student should place their registered finger firmly on the optical scanner window.
                      </p>
                    </div>

                    <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
                      <Button
                        size="lg"
                        onClick={() => handleCapture(false)}
                        className="h-[52px] px-7 rounded-[10px] bg-primary hover:bg-primary-600 text-white text-sm font-semibold gap-2"
                      >
                        <Fingerprint className="h-5 w-5" />
                        Capture Student Fingerprint
                      </Button>

                      {/* Capturer Self-Attendance Scan (Section 47) */}
                      <Button
                        variant="outline"
                        size="lg"
                        onClick={() => handleCapture(true)}
                        className="h-[52px] px-7 rounded-[10px] border-emerald-300 text-primary hover:bg-emerald-50 text-sm font-semibold gap-2"
                        title="Record your own attendance as an enrolled student in this class"
                      >
                        <UserCheck className="h-5 w-5" />
                        Record Self-Attendance (Capturer)
                      </Button>
                    </div>
                  </div>
                )}

                {capturePhase === 'scanning' && (
                  <div className="space-y-4 animate-fade-in">
                    <div className="h-[104px] w-[104px] rounded-full bg-emerald-50 text-primary border border-emerald-200 flex items-center justify-center relative overflow-hidden mx-auto">
                      <Fingerprint className="h-14 w-14" />
                      <div className="absolute inset-0 bg-gradient-to-b from-transparent via-primary/20 to-transparent animate-pulse" />
                    </div>
                    <div>
                      <h3 className="text-xl font-bold text-slate-800">Scanning Optical Sensor…</h3>
                      <p className="text-[13px] text-slate-600 mt-1">Keep finger steady until verification completes</p>
                    </div>
                  </div>
                )}

                {capturePhase === 'result' && lastResult && (
                  <div className="space-y-4 animate-fade-in w-full max-w-md mx-auto">
                    {lastResult.type === 'success' && (
                      <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-6 text-emerald-950 text-center">
                        <div className="h-16 w-16 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center mx-auto mb-3">
                          <CheckCircle2 className="h-9 w-9" />
                        </div>
                        <h3 className="text-lg font-bold">Attendance Verified</h3>
                        <p className="text-base font-semibold text-emerald-900 mt-1">{lastResult.personName}</p>
                        <p className="text-xs font-mono opacity-80">{lastResult.registrationNumber} • {formatTime(lastResult.timestamp)}</p>
                        <span className="inline-block mt-2 rounded-full bg-white px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800 border border-emerald-200">
                          Quality Score: {lastResult.qualityScore}% • Minutiae Match
                        </span>
                      </div>
                    )}

                    {lastResult.type === 'duplicate' && (
                      <div className="bg-slate-50 border border-slate-200 rounded-xl p-6 text-slate-900 text-center">
                        <div className="h-16 w-16 rounded-full bg-slate-100 text-slate-600 flex items-center justify-center mx-auto mb-3">
                          <Copy className="h-8 w-8" />
                        </div>
                        <h3 className="text-lg font-bold">Already Recorded</h3>
                        <p className="text-base font-semibold mt-1">{lastResult.personName}</p>
                        <p className="text-xs text-slate-600 mt-0.5">
                          Duplicate scan ignored. Original clock captured at {formatTime(lastResult.originalTimestamp)}.
                        </p>
                      </div>
                    )}

                    {lastResult.type === 'no_match' && (
                      <div className="bg-rose-50 border border-rose-200 rounded-xl p-6 text-rose-950 text-center">
                        <div className="h-16 w-16 rounded-full bg-rose-100 text-rose-700 flex items-center justify-center mx-auto mb-3">
                          <XCircle className="h-8 w-8" />
                        </div>
                        <h3 className="text-lg font-bold">No Biometric Match</h3>
                        <p className="text-xs text-slate-600 mt-1">
                          Fingerprint template does not match any student enrolled in {session.courseCode}.
                        </p>
                      </div>
                    )}

                    {lastResult.type !== 'success' && lastResult.type !== 'duplicate' && lastResult.type !== 'no_match' && (
                      <div className="bg-rose-50 border border-rose-200 rounded-xl p-6 text-rose-950 text-center">
                        <div className="h-16 w-16 rounded-full bg-rose-100 text-rose-700 flex items-center justify-center mx-auto mb-3">
                          <AlertTriangle className="h-8 w-8" />
                        </div>
                        <h3 className="text-lg font-bold">Capture Not Recorded</h3>
                        <p className="text-xs text-slate-600 mt-1">
                          {(lastResult as any).message || 'The capture could not be completed. Please try again.'}
                        </p>
                      </div>
                    )}

                    <div className="pt-2 flex justify-center">
                      <Button
                        size="sm"
                        onClick={() => setCapturePhase('ready')}
                        className={btnPrimary}
                      >
                        <RotateCcw className="h-4 w-4" />
                        Ready Next Student
                      </Button>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Live Recent Captures Feed */}
          <div>
            <Card className="shadow-none border border-slate-200 bg-white rounded-xl h-full">
              <CardContent className="p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <ShieldCheck className="h-4 w-4 text-primary" />
                      <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                        Live Class Feed
                      </h3>
                    </div>
                    <p className="text-[11px] text-slate-500 mt-1">Provisional — Server Authoritative</p>
                  </div>
                  <span className="rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-mono text-slate-600">
                    {session.attendanceCount + captureCount} / {session.enrolledCount}
                  </span>
                </div>

                <div className="border border-slate-200 rounded-lg max-h-[360px] overflow-y-auto divide-y divide-slate-200">
                  {recentCaptures.map((rc) => (
                    <div
                      key={rc.id}
                      className="px-3 py-2.5 flex items-center justify-between gap-2 text-xs hover:bg-slate-50 transition-colors"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-800 truncate max-w-[170px]">{rc.name}</p>
                        <p className="text-[11px] text-slate-500 font-mono">{rc.matric} • {rc.time}</p>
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
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
      </div>

      {/* Session Closure Modal with Same-Lecturer Verification (Section 21) */}
      <Dialog open={isCloseModalOpen} onOpenChange={setIsCloseModalOpen}>
        <DialogContent className="sm:max-w-md p-0 gap-0 overflow-hidden rounded-xl border-slate-300">
          <DialogHeader className="px-7 pt-5 pb-4 text-left space-y-0">
            <DialogTitle className="flex items-center gap-2 text-xl text-slate-800 font-bold">
              <StopCircle className="h-5 w-5 text-rose-600" />
              Close Session — Lecturer Authorization
            </DialogTitle>
            <DialogDescription className="text-[13px] text-slate-600 mt-1">
              Closing this active session requires biometric verification by the <strong>same lecturer</strong> who authorized its start ({session.lecturerName}).
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3.5 px-7 py-4 text-xs text-slate-700">
            <div className="border border-slate-200 rounded-lg p-3.5 space-y-1">
              <p className="text-slate-500">Original Authorizing Lecturer</p>
              <p className="font-bold text-sm text-slate-800">{session.lecturerName}</p>
              <p className="text-[11px] text-slate-500 font-mono">Lecturer ID: {session.lecturerId}</p>
            </div>

            {closeErrorMessage && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-900 flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 text-rose-600 flex-shrink-0 mt-0.5" />
                <p className="text-xs leading-relaxed">{closeErrorMessage}</p>
              </div>
            )}

            <div className="space-y-2">
              <label className="font-semibold text-slate-800 block">
                Simulate Biometric Fingerprint on Scanner
              </label>
              <div className="grid grid-cols-2 gap-2.5">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={isClosingScanning}
                  onClick={() => handleVerifyLecturerForClosure(true)}
                  className="h-auto min-h-[64px] rounded-[10px] border-slate-300 text-slate-800 hover:bg-emerald-50 text-xs py-2.5 flex flex-col gap-1 whitespace-normal"
                >
                  <Fingerprint className="h-4 w-4 text-primary" />
                  <span>Scan {session.lecturerName} (Same Lecturer)</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={isClosingScanning}
                  onClick={() => handleVerifyLecturerForClosure(false)}
                  className="h-auto min-h-[64px] rounded-[10px] border-slate-300 text-slate-800 hover:bg-rose-50 text-xs py-2.5 flex flex-col gap-1 whitespace-normal"
                >
                  <Fingerprint className="h-4 w-4 text-rose-600" />
                  <span>Scan Different Lecturer (Rejection Test)</span>
                </Button>
              </div>
            </div>
          </div>

          <DialogFooter className="px-7 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-row items-center justify-end sm:space-x-0">
            <Button variant="outline" size="sm" onClick={() => setIsCloseModalOpen(false)} className={btnOutline}>
              Cancel
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Initiation Modal */}
      {renderInitiateModal()}
    </div>
  );
}