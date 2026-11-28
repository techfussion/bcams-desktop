/**
 * BCAMS Desktop - Main Application & Router
 * 
 * Uses HashRouter for seamless Electron file:// protocol compatibility.
 * Provides role-aware route guards and layout shells.
 */
import React, { useEffect } from 'react';
import { HashRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { useAuthStore } from '@/stores/auth-store';
import { AppShell } from '@/components/layout/app-shell';
import { PageSkeleton } from '@/components/common/empty-error-states';

// Pages
import { DashboardPage } from '@/pages/dashboard';
import { SessionsPage } from '@/pages/sessions';
import { SessionDetailsPage } from '@/pages/sessions/details';
import { AttendanceCapturePage } from '@/pages/attendance/capture';
import { GateAttendancePage } from '@/pages/gate';
import { GateRecordsPage } from '@/pages/gate/records';
import { StudentsPage } from '@/pages/people/students';
import { LecturersPage } from '@/pages/people/lecturers';
import { StaffPage } from '@/pages/people/staff';
import { EnrollmentPage } from '@/pages/enrollment';
import { AcademiaPage } from '@/pages/academic/academia';
import { CoursesPage } from '@/pages/academic/courses';
import { ReportsPage } from '@/pages/reports';
import { AccountManagementPage } from '@/pages/admin/accounts';
import { AccessCodesPage } from '@/pages/admin/access-codes';
import { AuditViewerPage } from '@/pages/admin/audit';
import { DeviceConsolePage } from '@/pages/admin/devices';
import { ReviewQueuePage } from '@/pages/admin/review-queue';
import { SyncHealthPage } from '@/pages/admin/sync-health';
import { LoginPage } from '@/pages/auth/login';
import { ActivatePage } from '@/pages/auth/activate';
import { IdleLockModal } from '@/components/auth/idle-lock-modal';
import { CentralizedStepUpModal } from '@/components/auth/step-up-modal';
import { DatabaseLockedPage } from '@/pages/device/database-locked';
import { DeviceEnrollmentPage } from '@/pages/device/enrollment';
import { DeviceSuspendedBanner } from '@/components/device/suspended-banner';
import { LeaseWarningBanner } from '@/components/auth/lease-warning-banner';
import { UpdateRequiredModal } from '@/components/device/update-required-modal';
import { RoleGuard } from '@/components/common/role-guard';
import { useDeviceStore } from '@/stores/device-store';
import { isSessionCapturer } from '@/lib/permissions';

import { useSyncStore } from '@/stores/sync-store';

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isLoading } = useAuthStore();
  const location = useLocation();

  if (isLoading) {
    return <PageSkeleton />;
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  return <>{children}</>;
}

function CapturerDeviceRoute({ children }: { children: React.ReactNode }) {
  const { user } = useAuthStore();
  const { status: deviceStatus, deviceRole, hasFetchedStatus } = useDeviceStore();

  const hasElectronDevice =
    typeof window !== 'undefined' && Boolean((window as any).bcamsDesktop?.device?.getStatus);

  if (hasElectronDevice && !hasFetchedStatus) {
    return <PageSkeleton />;
  }

  if (
    isSessionCapturer(user) &&
    (deviceStatus !== 'ACTIVE' ||
      (deviceRole && deviceRole !== 'WORKSTATION' && deviceRole !== 'MOBILE_CAPTURE'))
  ) {
    return <Navigate to="/device/enrollment" replace />;
  }

  return <>{children}</>;
}

export function App() {
  const { checkSession } = useAuthStore();
  const { status: deviceStatus, deviceRole, hasExitCode, kioskActive, fetchStatus } = useDeviceStore();

  useEffect(() => {
    // Check initial device enrollment and mode state
    fetchStatus().catch(() => {});

    // Listen for device state broadcasts from Electron main process
    const unbindStatus = (window as any)?.bcamsDesktop?.device?.onStatusChanged?.((newStatus: any) => {
      useDeviceStore.setState({
        hasFetchedStatus: true,
        status: newStatus.status,
        deviceRole: newStatus.deviceRole,
        isEnrolled: newStatus.isEnrolled,
        humanDeviceId: newStatus.humanDeviceId,
        publicKeyFingerprint: newStatus.publicKeyFingerprint,
        assignedLocation: newStatus.assignedLocation,
        updateRequired: newStatus.updateRequired,
        registrationIssue: newStatus.registrationIssue || null,
        ...(newStatus.hasExitCode !== undefined ? { hasExitCode: Boolean(newStatus.hasExitCode) } : {}),
        ...(newStatus.kioskActive !== undefined ? { kioskActive: Boolean(newStatus.kioskActive) } : {}),
      });
    });

    const unbindUpdate = (window as any)?.bcamsDesktop?.device?.onUpdateRequired?.((info: any) => {
      useDeviceStore.setState({
        updateRequired: true,
        minVersion: info?.minVersion,
      });
    });

    // Initialize offline sync queue from persistent IndexedDB
    useSyncStore.getState().initializeQueue().catch(() => { });

    // Validate existing session from secure token store on startup
    checkSession().catch(() => {});

    // Listen for session expiry broadcasts from Electron main process
    const unbindExpiry = (window as unknown as { bcamsDesktop?: { auth?: { onSessionExpired?: (cb: (data?: { code?: string; reason?: string }) => void) => () => void } } })
      ?.bcamsDesktop?.auth?.onSessionExpired?.((data) => {
        useAuthStore.getState().logout(data?.reason || 'Session expired. Please log in again.');
      });

    return () => {
      unbindExpiry?.();
      unbindStatus?.();
      unbindUpdate?.();
    };
  }, [checkSession, fetchStatus]);

  // Database Lock Gate: If encrypted database failed to unlock, display blocking recovery view
  if (deviceStatus === 'DATABASE_LOCKED') {
    return (
      <HashRouter>
        <Routes>
          <Route path="*" element={<DatabaseLockedPage />} />
        </Routes>
      </HashRouter>
    );
  }

  // Startup Order (a): Already-enrolled and approved gate terminal (or DEVICE_UNKNOWN waiting clean exit) with active kiosk goes directly to kiosk mode
  const isKioskModeActive =
    deviceRole === 'GATE_TERMINAL' &&
    (deviceStatus === 'ACTIVE' || deviceStatus === 'DEVICE_UNKNOWN') &&
    kioskActive !== false &&
    hasExitCode !== false;

  if (isKioskModeActive) {
    return (
      <HashRouter>
        <DeviceSuspendedBanner />
        <LeaseWarningBanner />
        <UpdateRequiredModal />
        <Routes>
          <Route path="*" element={<GateAttendancePage />} />
        </Routes>
      </HashRouter>
    );
  }

  // Startup Order (b): Everything else (unenrolled, pending, workstation, exited kiosk, no-device) routes to login / public shell

  return (
    <HashRouter>
      <DeviceSuspendedBanner />
      <LeaseWarningBanner />
      <UpdateRequiredModal />
      <IdleLockModal />
      <CentralizedStepUpModal />
      <Routes>
        {/* Public Authentication Routes */}
        <Route path="/login" element={<LoginPage />} />
        <Route path="/activate" element={<ActivatePage />} />
        <Route path="/redeem" element={<ActivatePage />} />

        {/* Standalone Gate Terminal Route: Enrolled Gate Terminal (handles exited, no exit code, suspended, revoked) */}
        <Route
          path="/gate"
          element={
            deviceRole === 'GATE_TERMINAL' &&
            (deviceStatus === 'ACTIVE' || deviceStatus === 'DEVICE_UNKNOWN' || deviceStatus === 'SUSPENDED' || deviceStatus === 'REVOKED') ? (
              <GateAttendancePage />
            ) : (
              <Navigate to="/device/enrollment" replace />
            )
          }
        />

        {/* Dedicated Device Enrollment Route */}
        <Route path="/device/enrollment" element={<DeviceEnrollmentPage />} />

        {/* Protected Operational Shell */}
        <Route
          element={
            <ProtectedRoute>
              <AppShell />
            </ProtectedRoute>
          }
        >
          {/* Dashboard */}
          <Route path="/" element={<DashboardPage />} />

          {/* Sessions & Capture */}
          <Route path="/sessions" element={<SessionsPage />} />
          <Route path="/sessions/:sessionId" element={<SessionDetailsPage />} />
          <Route path="/attendance" element={<Navigate to="/sessions" replace />} />
          <Route
            path="/attendance/capture"
            element={
              <CapturerDeviceRoute>
                <AttendanceCapturePage />
              </CapturerDeviceRoute>
            }
          />
          <Route
            path="/attendance/capture/:sessionId"
            element={
              <CapturerDeviceRoute>
                <AttendanceCapturePage />
              </CapturerDeviceRoute>
            }
          />

          {/* Gate Attendance Administrative Records (Super Admin ONLY) */}
          <Route
            path="/gate/records"
            element={
              <RoleGuard roles={['super_admin']}>
                <GateRecordsPage />
              </RoleGuard>
            }
          />

          {/* People & Registry */}
          <Route path="/people/students" element={<StudentsPage />} />
          <Route path="/people/lecturers" element={<LecturersPage />} />
          <Route
            path="/people/staff"
            element={
              <RoleGuard roles={['super_admin', 'hod']}>
                <StaffPage />
              </RoleGuard>
            }
          />

          {/* Academic Structure (Academic Progression managed via Student Registry) */}
          <Route path="/academic/enrollment" element={<Navigate to="/people/students" replace />} />
          <Route
            path="/academic/academia"
            element={
              <RoleGuard roles={['super_admin']}>
                <AcademiaPage />
              </RoleGuard>
            }
          />
          <Route path="/academia" element={<Navigate to="/academic/academia" replace />} />
          <Route path="/academic/departments" element={<Navigate to="/academic/academia" replace />} />
          <Route path="/academic/courses" element={<CoursesPage />} />

          {/* Biometrics (Super Admin & HOD) */}
          <Route
            path="/enrollment"
            element={
              <RoleGuard roles={['super_admin', 'hod']}>
                <EnrollmentPage />
              </RoleGuard>
            }
          />

          {/* System & Operations */}
          <Route path="/policies" element={<Navigate to="/academic/academia" replace />} />
          <Route
            path="/reports"
            element={
              <RoleGuard roles={['super_admin', 'hod', 'lecturer']}>
                <ReportsPage />
              </RoleGuard>
            }
          />

          {/* Operations & Verification (C2.8) */}
          <Route
            path="/review-queue"
            element={
              <RoleGuard roles={['super_admin', 'hod']}>
                <ReviewQueuePage />
              </RoleGuard>
            }
          />
          <Route
            path="/sync-health"
            element={
              <RoleGuard roles={['super_admin']}>
                <SyncHealthPage />
              </RoleGuard>
            }
          />

          {/* System Administration (C2.8 — Super Admin ONLY) */}
          <Route
            path="/admin/accounts"
            element={
              <RoleGuard roles={['super_admin']}>
                <AccountManagementPage />
              </RoleGuard>
            }
          />
          {/* Access Codes (Super Admin & HOD) */}
          <Route
            path="/access-codes"
            element={
              <RoleGuard roles={['super_admin', 'hod']}>
                <AccessCodesPage />
              </RoleGuard>
            }
          />
          <Route
            path="/admin/devices"
            element={
              <RoleGuard roles={['super_admin']}>
                <DeviceConsolePage />
              </RoleGuard>
            }
          />
          <Route path="/devices" element={<Navigate to="/admin/devices" replace />} />
          <Route
            path="/admin/audit"
            element={
              <RoleGuard roles={['super_admin']}>
                <AuditViewerPage />
              </RoleGuard>
            }
          />
          <Route path="/audit" element={<Navigate to="/admin/audit" replace />} />
        </Route>

        {/* Catch-all */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </HashRouter>
  );
}

export default App;
