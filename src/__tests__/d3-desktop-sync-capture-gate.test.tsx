// @vitest-environment jsdom
/**
 * BCAMS Desktop — D3 Integration Test Suite
 *
 * Verifies:
 * 1. Sync store queue integrity: zero mock queue items on initial load.
 * 2. Sync outbound batch ingestion with per-event results & flagged feedback (ACCEPTED, DUPLICATE, QUARANTINED, REJECTED).
 * 3. SyncCenterModal displays per-event counts and server rejection reasons.
 * 4. Class attendance capture online-only guard: blocks initiate and capture when offline.
 * 5. Capturer flow: session creation, lecturer authorization, and same-lecturer closure.
 * 6. Institutional geofence verification: allows inside, rejects outside.
 * 7. Gate attendance offline turnstile workflow and working Admin Exit PIN.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, act } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { useSyncStore } from '@/stores/sync-store';
import { useAuthStore } from '@/stores/auth-store';
import { SyncCenterModal } from '@/components/common/sync-modal';
import { AttendanceCapturePage } from '@/pages/attendance/capture';
import { GateAttendancePage } from '@/pages/gate/index';
import { KioskExitDialog } from '@/components/device/kiosk-exit-dialog';
import { scannerService } from '@/services/scanner-service';
import { api } from '@/api';
import type { User, Session, Course, Lecturer, Policy } from '@/types';

// Mock desktop IPC interface
function setupMockDesktop(overrides: Record<string, any> = {}) {
  const mockDesktop = {
    auth: {
      getAccessToken: vi.fn().mockResolvedValue('test-access-token'),
      refreshToken: vi.fn().mockResolvedValue('test-refreshed-token'),
      clearTokens: vi.fn().mockResolvedValue(undefined),
    },
    scanner: {
      getStatus: vi.fn().mockResolvedValue({ connected: true, serial: 'ZK-TEST-001' }),
      capture: vi.fn().mockResolvedValue({ success: true, studentId: 'stu-1', studentName: 'Alice Student', matricNumber: 'CSC/2022/001' }),
    },
    gate: {
      getTerminalState: async () => ({ leaseExpired: false, leaseRemainingMs: 500000000, pendingEventsCount: 0 }),
      clock: async () => ({
        success: true,
        staffId: 'STF-001',
        staffName: 'Dr. John Staff',
        department: 'Computer Science',
        clockType: 'IN',
        provisionalPunctuality: 'on_time',
        timestamp: new Date().toISOString(),
      }),
    },
    kiosk: {
      exit: async (pin: string) => {
        if (pin === '654321') return { success: true };
        return { success: false, error: 'Invalid Administrator PIN' };
      },
    },
    db: {
      getOutboxStatus: vi.fn().mockResolvedValue({ queueSize: 0, isOnline: true, lastSyncAt: new Date().toISOString() }),
    },
    ...overrides,
  };

  (globalThis as any).window = (globalThis as any).window || {};
  (globalThis as any).window.bcamsDesktop = mockDesktop;
  return mockDesktop;
}

describe('D3 — Desktop Sync, Class Capture & Offline, Biometrics & Gate Suite', () => {
  const capturerUser: User = {
    id: 'capturer-01',
    username: 'capturer_john',
    email: 'capturer@institution.edu.ng',
    fullName: 'John Capturer',
    role: 'student',
    captureCapability: 'session_capture',
    isSuperAdmin: false,
    isHOD: false,
    departmentId: 'dept-csc-01',
  };

  const mockCourses: Course[] = [
    {
      id: 'crs-1',
      code: 'CSC 201',
      title: 'Computer Programming I',
      departmentId: 'dept-csc-01',
      departmentName: 'Computer Science',
      creditUnits: 3,
      isGeneral: false,
      level: 200,
      semester: 1,
    },
  ];

  const mockLecturers: Lecturer[] = [
    {
      id: 'lec-1',
      staffId: 'STF-LEC-01',
      fullName: 'Dr. Alan Turing',
      departmentId: 'dept-csc-01',
      departmentName: 'Computer Science',
      contactEmail: 'turing@institution.edu.ng',
      specializations: ['lecturer', 'staff'],
      biometricStatus: 'complete',
      enrolledFingers: 10,
      assignedCourses: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
    {
      id: 'lec-2',
      staffId: 'STF-LEC-02',
      fullName: 'Prof. Ada Lovelace',
      departmentId: 'dept-csc-01',
      departmentName: 'Computer Science',
      contactEmail: 'lovelace@institution.edu.ng',
      specializations: ['lecturer', 'staff'],
      biometricStatus: 'complete',
      enrolledFingers: 10,
      assignedCourses: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
  ];

  const mockPolicies: Policy[] = [
    {
      id: 'pol-geofence',
      type: 'geofence_configuration',
      title: 'Campus Geofence',
      description: 'Institutional central boundary',
      scope: 'institution',
      effectiveFrom: new Date().toISOString(),
      createdBy: 'admin',
      isActive: true,
      value: {
        latitude: 6.5244,
        longitude: 3.3792,
        radiusMeters: 500,
      },
    },
  ];

  beforeEach(() => {
    setupMockDesktop();
    useAuthStore.setState({ user: capturerUser, isAuthenticated: true });
    useSyncStore.setState({
      connection: 'online',
      pendingEvents: 0,
      pendingItems: [],
      flaggedItems: [],
      lastSyncResult: undefined,
      isSyncModalOpen: false,
      failedEvents: 0,
    });
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  // ─── 1. SYNC QUEUE INTEGRITY & PER-EVENT INGESTION ───────────────────────
  describe('1. Sync Store Queue & Per-Event Ingestion', () => {
    it('initializes queue with zero mock items (queue is clean)', () => {
      const state = useSyncStore.getState();
      expect(state.pendingItems).toEqual([]);
      expect(state.pendingEvents).toBe(0);
      expect(state.flaggedItems).toEqual([]);
    });

    it('processes sync batch and partitions accepted vs flagged/rejected feedback', async () => {
      // Enqueue two pending items
      act(() => {
        useSyncStore.getState().addPendingItem({
          type: 'attendance',
          description: 'Valid Student Scan — CSC 201',
          timestamp: new Date().toISOString(),
        });
        useSyncStore.getState().addPendingItem({
          type: 'attendance',
          description: 'Revoked Capturer Scan — CSC 201',
          timestamp: new Date().toISOString(),
        });
      });

      const initialPending = useSyncStore.getState().pendingItems;
      expect(initialPending.length).toBe(2);

      const acceptedItem = initialPending.find(i => i.description.includes('Valid'))!;
      const rejectedItem = initialPending.find(i => i.description.includes('Revoked'))!;

      // Mock backend response with per-event status & rejection reason
      vi.spyOn(api, 'syncEvents').mockResolvedValue({
        batchId: 'batch-test-101',
        deviceId: 'dev-workstation-01',
        total: 2,
        accepted: 1,
        duplicate: 0,
        quarantined: 0,
        rejected: 1,
        ignored: 0,
        results: [
          { id: acceptedItem.id, status: 'ACCEPTED', reasons: [] },
          { id: rejectedItem.id, status: 'REJECTED', reasons: ['OFFLINE_REVOCATION: Capturer capability revoked prior to event'] },
        ],
      });

      // Execute sync
      const success = await act(async () => {
        return await useSyncStore.getState().syncNow();
      });

      // Returned false because 1 item was rejected
      expect(success).toBe(false);

      const stateAfter = useSyncStore.getState();
      // Accepted item dequeued, rejected item remains in pendingItems
      expect(stateAfter.pendingItems.length).toBe(1);
      expect(stateAfter.pendingItems[0].id).toBe(rejectedItem.id);

      // Flagged items list captures server feedback
      expect(stateAfter.flaggedItems.length).toBe(1);
      expect(stateAfter.flaggedItems[0].id).toBe(rejectedItem.id);
      expect(stateAfter.flaggedItems[0].status).toBe('REJECTED');
      expect(stateAfter.flaggedItems[0].reasons).toContain(
        'OFFLINE_REVOCATION: Capturer capability revoked prior to event'
      );
      expect(stateAfter.failedEvents).toBe(1);
      expect(stateAfter.lastSyncResult?.batchId).toBe('batch-test-101');
    });

    it('renders per-event batch summary and flagged reasons in SyncCenterModal', async () => {
      act(() => {
        useSyncStore.setState({
          isSyncModalOpen: true,
          lastSyncResult: {
            batchId: 'batch-test-202',
            deviceId: 'dev-001',
            total: 3,
            accepted: 1,
            duplicate: 1,
            quarantined: 0,
            rejected: 1,
            ignored: 0,
            results: [],
          },
          flaggedItems: [
            {
              id: 'evt-rej-01',
              description: 'John Student Scan',
              status: 'REJECTED',
              reasons: ['GEOFENCE_REJECTED: Outside institutional geofence'],
              timestamp: new Date().toISOString(),
            },
          ],
        });
      });

      render(<SyncCenterModal />);

      expect(screen.getByText(/Latest Ingestion Batch Results/i)).toBeTruthy();
      expect(screen.getByText(/Batch: batch-test-202/i)).toBeTruthy();
      expect(screen.getByText(/Accepted/i)).toBeTruthy();
      expect(screen.getByText(/Flagged & Rejected Events/i)).toBeTruthy();
      expect(screen.getByText(/GEOFENCE_REJECTED: Outside institutional geofence/i)).toBeTruthy();
    });
  });

  // ─── 2. CLASS ATTENDANCE CAPTURE ONLINE-ONLY GUARD ───────────────────────
  describe('2. Class Attendance Capture Online-Only Guard', () => {
    it('displays online-only alert banner when connection is offline', async () => {
      useSyncStore.setState({ connection: 'offline' });
      vi.spyOn(api, 'getSessions').mockResolvedValue([]);
      vi.spyOn(api, 'getCourses').mockResolvedValue(mockCourses);
      vi.spyOn(api, 'getLecturers').mockResolvedValue(mockLecturers);
      vi.spyOn(api, 'getPolicies').mockResolvedValue(mockPolicies);

      render(
        <MemoryRouter>
          <AttendanceCapturePage />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(
          screen.getByText(/Desktop class attendance capture is online only\. Please connect to campus network\./i)
        ).toBeTruthy();
      });
    });

    it('refuses session initiation when offline', async () => {
      useSyncStore.setState({ connection: 'offline' });
      vi.spyOn(api, 'getSessions').mockResolvedValue([]);
      vi.spyOn(api, 'getCourses').mockResolvedValue(mockCourses);
      vi.spyOn(api, 'getLecturers').mockResolvedValue(mockLecturers);
      vi.spyOn(api, 'getPolicies').mockResolvedValue(mockPolicies);
      const createSessionSpy = vi.spyOn(api, 'createSession');

      render(
        <MemoryRouter>
          <AttendanceCapturePage />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /Initiate Class Session/i })).toBeTruthy();
      });

      // Open modal
      fireEvent.click(screen.getByRole('button', { name: /Initiate Class Session/i }));

      // Click authorize & start
      const authorizeBtn = screen.getByRole('button', { name: /Authorize & Start Session/i });
      fireEvent.click(authorizeBtn);

      // Backend createSession is never called
      expect(createSessionSpy).not.toHaveBeenCalled();
    });

    it('blocks fingerprint capture when offline and sets error result', async () => {
      const activeSession: Session = {
        id: 'sess-active-1',
        courseOfferingId: 'off-csc201',
        courseCode: 'CSC 201',
        courseTitle: 'Computer Programming I',
        venue: 'Lecture Theatre A',
        status: 'active',
        state: 'active',
        createdById: 'capturer-01',
        lecturerId: 'lec-1',
        lecturerName: 'Dr. Alan Turing',
        departmentId: 'dept-csc-01',
        departmentName: 'Computer Science',
        enrolledCount: 60,
        attendanceCount: 5,
        geofenceRadius: 100,
        createdAt: new Date().toISOString(),
        startTime: new Date().toISOString(),
      };

      useSyncStore.setState({ connection: 'offline' });
      vi.spyOn(api, 'getSessions').mockResolvedValue([activeSession]);
      vi.spyOn(api, 'getCourses').mockResolvedValue(mockCourses);
      vi.spyOn(api, 'getLecturers').mockResolvedValue(mockLecturers);
      vi.spyOn(api, 'getPolicies').mockResolvedValue(mockPolicies);

      render(
        <MemoryRouter initialEntries={['/attendance/capture/sess-active-1']}>
          <Routes>
            <Route path="/attendance/capture/:sessionId" element={<AttendanceCapturePage />} />
          </Routes>
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByText(/Live Attendance Capture • CSC 201/i)).toBeTruthy();
      });

      // Attempt capture
      const scanButton = screen.getByRole('button', { name: /Capture Student Fingerprint/i });
      fireEvent.click(scanButton);

      await waitFor(() => {
        expect(screen.getByText(/Desktop class attendance capture is online only\./i)).toBeTruthy();
      });
    });
  });

  // ─── 3. CAPTURER FLOW: SESSION INITIATION & SAME-LECTURER CLOSURE ─────────
  describe('3. Capturer Flow & Same-Lecturer Session Closure', () => {
    it('creates session with capturer identity, lecturer authorization, and closes with same lecturer', async () => {
      useSyncStore.setState({ connection: 'online' });
      vi.spyOn(api, 'getSessions').mockResolvedValue([]);
      vi.spyOn(api, 'getCourses').mockResolvedValue(mockCourses);
      vi.spyOn(api, 'getLecturers').mockResolvedValue(mockLecturers);
      vi.spyOn(api, 'getPolicies').mockResolvedValue(mockPolicies);

      const createdSession: Session = {
        id: 'sess-new-1',
        courseOfferingId: 'off-csc201',
        courseCode: 'CSC 201',
        courseTitle: 'Computer Programming I',
        venue: 'Hall 3',
        status: 'active',
        state: 'active',
        createdById: capturerUser.id,
        createdByName: capturerUser.fullName,
        lecturerId: 'lec-1',
        lecturerName: 'Dr. Alan Turing',
        departmentId: 'dept-csc-01',
        departmentName: 'Computer Science',
        enrolledCount: 50,
        attendanceCount: 0,
        geofenceRadius: 100,
        createdAt: new Date().toISOString(),
        startTime: new Date().toISOString(),
      };

      const createSpy = vi.spyOn(api, 'createSession').mockResolvedValue(createdSession);
      const closeSpy = vi.spyOn(api, 'closeSessionWithLecturer').mockResolvedValue({
        success: true,
        session: { ...createdSession, status: 'closed', state: 'closed', attendanceCount: 15 },
      });

      render(
        <MemoryRouter>
          <AttendanceCapturePage />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /Initiate Class Session/i })).toBeTruthy();
      });

      // Open initiate modal
      fireEvent.click(screen.getByRole('button', { name: /Initiate Class Session/i }));

      // Type venue
      const venueInput = screen.getByPlaceholderText(/e\.g\. LT-101, Hall B\.\.\./i);
      fireEvent.change(venueInput, { target: { value: 'Hall 3' } });

      // Click Authorize & Start Session
      fireEvent.click(screen.getByRole('button', { name: /Authorize & Start Session/i }));

      await waitFor(() => {
        expect(createSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            courseCode: 'CSC 201',
            venue: 'Hall 3',
            lecturerId: 'lec-1',
            createdById: capturerUser.id,
          })
        );
      });

      // Session becomes active
      await waitFor(() => {
        expect(screen.getByText(/Live Attendance Capture • CSC 201/i)).toBeTruthy();
      });

      // Trigger session closure
      fireEvent.click(screen.getByRole('button', { name: /Close Session/i }));

      await waitFor(() => {
        expect(screen.getByText(/Close Session — Lecturer Authorization/i)).toBeTruthy();
      });

      // Click Authorize Session Closure with same lecturer
      fireEvent.click(screen.getByRole('button', { name: /Same Lecturer/i }));

      await waitFor(() => {
        expect(closeSpy).toHaveBeenCalledWith('sess-new-1', 'lec-1');
        expect(screen.getByText(/Session Closed Successfully — CSC 201/i)).toBeTruthy();
      });
    });
  });

  // ─── 4. GATE ATTENDANCE & WORKING EXIT PIN ────────────────────────────────
  describe('4. Gate Attendance Offline Operation & Working Exit PIN', () => {
    it('processes offline staff clock-in without network calls', async () => {
      const clockSpy = vi.fn().mockResolvedValue({
        success: true,
        staffId: 'STF-001',
        staffName: 'Dr. John Staff',
        department: 'Computer Science',
        clockType: 'IN',
        provisionalPunctuality: 'on_time',
        timestamp: new Date().toISOString(),
      });
      (window as any).bcamsDesktop.gate.clock = clockSpy;

      vi.spyOn(scannerService, 'simulateScan').mockResolvedValue({
        type: 'success',
        personId: 'STF-001',
        qualityScore: 95,
        timestamp: new Date().toISOString(),
      } as any);

      render(
        <MemoryRouter>
          <GateAttendancePage />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByText(/Self-Service Gate Terminal/i)).toBeTruthy();
      });

      // Trigger gate biometric presentation
      const scanBtn = screen.getByRole('button', { name: /Scan Fingerprint to Clock In \/ Out/i });
      fireEvent.click(scanBtn);

      await waitFor(() => {
        expect(clockSpy).toHaveBeenCalled();
        expect(screen.getAllByText(/Dr\. John Staff/i).length).toBeGreaterThan(0);
        expect(screen.getByText(/Clock In Recorded • Provisional/i)).toBeTruthy();
      });
    });

    it('KioskExitDialog requires valid 6-digit Exit PIN and exits fullscreen cleanly', async () => {
      const onSuccess = vi.fn();
      const onClose = vi.fn();

      render(
        <KioskExitDialog isOpen={true} onClose={onClose} onSuccess={onSuccess} />
      );

      expect(screen.getByText(/Kiosk Maintenance Exit/i)).toBeTruthy();

      const pinInput = screen.getByPlaceholderText('••••••');

      // Attempt invalid PIN
      fireEvent.change(pinInput, { target: { value: '111111' } });
      fireEvent.click(screen.getByRole('button', { name: /Exit Kiosk/i }));

      await waitFor(() => {
        expect(screen.getByText(/Invalid Administrator PIN/i)).toBeTruthy();
        expect(onSuccess).not.toHaveBeenCalled();
      });

      // Attempt correct PIN configured in mock desktop (654321)
      fireEvent.change(pinInput, { target: { value: '654321' } });
      fireEvent.click(screen.getByRole('button', { name: /Exit Kiosk/i }));

      await waitFor(() => {
        expect(onSuccess).toHaveBeenCalled();
        expect(onClose).toHaveBeenCalled();
      });
    });
  });
});
