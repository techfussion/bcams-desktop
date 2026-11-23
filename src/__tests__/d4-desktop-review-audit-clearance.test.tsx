// @vitest-environment jsdom
/**
 * BCAMS Desktop — D4 Integration Test Suite
 *
 * Verifies:
 * 1. Review Queue: Locked Decision L12 (read & acknowledge only, 0 overrides, note >= 3 chars, role scoping).
 * 2. Cryptographic Audit Viewer: Merkle chain verification, entry inspection, and action filtering.
 * 3. Sync Health & Fleet Telemetry: Fleet metrics, silent device alert presentation, and queue tracking.
 * 4. Academic Operations & Progression: Standard progression preview and execution preserved (Decision 13).
 * 5. Clearance Passes & HOD Signatures: HOD signature upload with step-up, draft generation, batch approval, and batch PDF print.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { ReviewQueuePage } from '@/pages/admin/review-queue';
import { AuditViewerPage } from '@/pages/admin/audit';
import { SyncHealthPage } from '@/pages/admin/sync-health';
import { SessionsProgressionTab } from '@/pages/academic/academia/sessions-progression-tab';
import { ReportsPage } from '@/pages/reports';
import { HodSignatureModal } from '@/pages/reports/hod-signature-modal';
import { ClearancePassesDialog } from '@/pages/reports/clearance-passes-dialog';
import { useAuthStore } from '@/stores/auth-store';
import { useSyncStore } from '@/stores/sync-store';
import { api } from '@/api';
import type { User, AcademicSession, CourseOffering, Department, Student, Session, ClearancePass } from '@/types';

// Mock Electron window.bcamsDesktop
function setupMockDesktop() {
  (window as any).bcamsDesktop = {
    auth: {
      getTokens: vi.fn().mockResolvedValue({ accessToken: 'mock-access-token', refreshToken: 'mock-refresh-token' }),
      setAccessToken: vi.fn().mockResolvedValue(undefined),
      clearTokens: vi.fn().mockResolvedValue(undefined),
    },
    sync: {
      getStatus: vi.fn().mockResolvedValue({ status: 'online', pendingEvents: 0 }),
    },
  };
}

describe('D4 — Desktop Review Queue, Audit Viewer, Fleet Health, Academic & Clearance Passes Suite', () => {
  const superAdminUser: User = {
    id: 'usr-admin-1',
    email: 'admin@institution.edu.ng',
    fullName: 'Chief Super Administrator',
    role: 'super_admin',
    isSuperAdmin: true,
  };

  const hodUser: User = {
    id: 'usr-hod-1',
    email: 'hod.cs@institution.edu.ng',
    fullName: 'Dr. Alan HOD',
    role: 'hod',
    departmentId: 'dept-csc-01',
    departmentName: 'Computer Science',
    isHOD: true,
  };

  const mockAcademicSessions: AcademicSession[] = [
    {
      id: 'sess-2026',
      name: '2026/2027',
      isCurrent: true,
      currentSemester: 1,
      status: 'active',
      startDate: '2026-09-01',
      endDate: '2027-07-31',
    },
    {
      id: 'sess-2027',
      name: '2027/2028',
      isCurrent: false,
      currentSemester: 1,
      status: 'active',
      startDate: '2027-09-01',
      endDate: '2028-07-31',
    },
  ];

  const mockOffering: CourseOffering = {
    id: 'off-csc201',
    courseId: 'crs-1',
    courseCode: 'CSC 201',
    courseTitle: 'Computer Programming I',
    departmentId: 'dept-csc-01',
    departmentName: 'Computer Science',
    academicSession: '2026/2027',
    semester: 1,
    enrolledStudents: 50,
    primaryLecturerId: 'lec-1',
    primaryLecturerName: 'Dr. Alan Turing',
    assignedLecturers: ['Dr. Alan Turing'],
    approvedVenue: 'Hall 3',
    geofenceRadius: 100,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    setupMockDesktop();
    useSyncStore.setState({ connection: 'online', pendingEvents: 0 });
    // Default URL.createObjectURL mock
    if (!globalThis.URL.createObjectURL) {
      globalThis.URL.createObjectURL = vi.fn().mockReturnValue('blob:mock-url');
    }
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  // ─── 1. REVIEW QUEUE & LOCKED DECISION L12 ────────────────────────────────
  describe('1. Review Queue & Locked Decision L12 (Attendance Immutability)', () => {
    const mockFlaggedEvents = [
      {
        id: 'flag-001',
        eventType: 'attendance_record',
        issueType: 'GEOFENCE_VIOLATION' as const,
        personId: 'stu-01',
        personName: 'Adaobi Okonkwo',
        personIdentifier: 'RUN/CMP/22/1001',
        sessionName: 'CSC 201 Lecture',
        courseCode: 'CSC 201',
        timestamp: new Date().toISOString(),
        status: 'FLAGGED' as const,
        evidence: {
          latitude: 6.5501,
          longitude: 3.3901,
          distanceMeters: 450,
          maxAllowedMeters: 100,
        },
      },
    ];

    it('enforces read-only attendance immutability: zero override/edit controls exist', async () => {
      useAuthStore.setState({ user: superAdminUser, isAuthenticated: true });
      vi.spyOn(api, 'getFlaggedEvents').mockResolvedValue({
        entries: mockFlaggedEvents,
        total: 1,
      });

      render(
        <MemoryRouter>
          <ReviewQueuePage />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByText(/Adaobi Okonkwo/i)).toBeTruthy();
      });

      // Proof of L12: No manual attendance override or "Mark Present" button exists
      expect(screen.queryByRole('button', { name: /mark present/i })).toBeNull();
      expect(screen.queryByRole('button', { name: /override attendance/i })).toBeNull();
      expect(screen.queryByRole('button', { name: /edit record/i })).toBeNull();

      // Only "Acknowledge" and "Evidence" exist
      expect(screen.getByRole('button', { name: /^Acknowledge$/i })).toBeTruthy();
      expect(screen.getByRole('button', { name: /Evidence/i })).toBeTruthy();
    });

    it('requires minimum 3 characters note for acknowledgment and submits cleanly', async () => {
      useAuthStore.setState({ user: superAdminUser, isAuthenticated: true });
      vi.spyOn(api, 'getFlaggedEvents').mockResolvedValue({
        entries: mockFlaggedEvents,
        total: 1,
      });
      const ackSpy = vi.spyOn(api, 'acknowledgeFlaggedEvent').mockResolvedValue({ success: true });

      render(
        <MemoryRouter>
          <ReviewQueuePage />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getAllByRole('button', { name: /^Acknowledge$/i }).length).toBeGreaterThan(0);
      });

      fireEvent.click(screen.getAllByRole('button', { name: /^Acknowledge$/i })[0]);

      await waitFor(() => {
        expect(screen.getByText(/Acknowledge Flagged Event/i)).toBeTruthy();
      });

      const noteInput = screen.getByPlaceholderText(/Verified legitimate lecture attendance/i);
      const submitBtn = screen.getByRole('button', { name: /Record Acknowledgment/i });

      // Attempt note with < 3 characters
      fireEvent.change(noteInput, { target: { value: 'ok' } });
      fireEvent.click(submitBtn);
      expect(ackSpy).not.toHaveBeenCalled();

      // Valid note >= 3 characters
      fireEvent.change(noteInput, { target: { value: 'Verified student was at alternate annex building' } });
      fireEvent.click(submitBtn);

      await waitFor(() => {
        expect(ackSpy).toHaveBeenCalledWith('flag-001', 'Verified student was at alternate annex building');
      });
    });

    it('scopes flagged events query to department for HOD and shows all for Super Admin', async () => {
      const getSpy = vi.spyOn(api, 'getFlaggedEvents').mockResolvedValue({ entries: [], total: 0 });

      // HOD test
      useAuthStore.setState({ user: hodUser, isAuthenticated: true });
      const { unmount } = render(
        <MemoryRouter>
          <ReviewQueuePage />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(getSpy).toHaveBeenCalledWith(expect.objectContaining({
          departmentId: 'dept-csc-01',
        }));
      });
      unmount();

      // Super Admin test
      getSpy.mockClear();
      useAuthStore.setState({ user: superAdminUser, isAuthenticated: true });
      render(
        <MemoryRouter>
          <ReviewQueuePage />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(getSpy).toHaveBeenCalledWith(expect.objectContaining({
          departmentId: undefined,
        }));
      });
    });
  });

  // ─── 2. CRYPTOGRAPHIC AUDIT VIEWER ────────────────────────────────────────
  describe('2. Cryptographic Audit Viewer & Chain Verification', () => {
    const mockAuditLogs = [
      {
        id: 'aud-001',
        action: 'DEVICE_APPROVED',
        actorId: 'usr-admin-1',
        actorName: 'Chief Administrator',
        actorEmail: 'admin@institution.edu.ng',
        entityType: 'Device',
        entityId: 'dev-001',
        previousHash: '0000000000000000000000000000000000000000000000000000000000000000',
        currentHash: '3f78b2a19c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f',
        timestamp: new Date().toISOString(),
      },
    ];

    it('verifies tamper-evident cryptographic hash chain and displays verification status', async () => {
      useAuthStore.setState({ user: superAdminUser, isAuthenticated: true });
      vi.spyOn(api, 'getAuditLogs').mockResolvedValue({
        entries: mockAuditLogs,
        total: 1,
        page: 1,
        limit: 20,
      });

      const verifySpy = vi.spyOn(api, 'verifyAuditChain').mockResolvedValue({
        verified: true,
        chainLength: 42,
        rootHash: '0000000000000000000000000000000000000000000000000000000000000000',
        currentHash: '3f78b2a19c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f',
        message: 'Merkle hash chain intact. Zero tampering detected.',
      });

      render(
        <MemoryRouter>
          <AuditViewerPage />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByText(/DEVICE_APPROVED/i)).toBeTruthy();
        expect(screen.getByRole('button', { name: /Re-Verify Chain/i })).toBeTruthy();
      });

      // Run chain verification
      fireEvent.click(screen.getByRole('button', { name: /Re-Verify Chain/i }));

      await waitFor(() => {
        expect(verifySpy).toHaveBeenCalled();
        expect(screen.getByText(/Tamper-Evident Chain Verified/i)).toBeTruthy();
        expect(screen.getByText(/42 events/i)).toBeTruthy();
      });
    });
  });

  // ─── 3. SYNC HEALTH & FLEET TELEMETRY ─────────────────────────────────────
  describe('3. Sync Health & Fleet Telemetry', () => {
    it('displays fleet overview, outbox queue metrics, and silent device alerts', async () => {
      useAuthStore.setState({ user: superAdminUser, isAuthenticated: true });

      vi.spyOn(api, 'getSyncHealthOverview').mockResolvedValue({
        totalDevices: 12,
        onlineDevices: 10,
        totalPendingEvents: 4,
        averageLatencyMs: 65,
        anomalousDevicesCount: 1,
        devices: [
          {
            deviceId: 'dev-gate-01',
            humanDeviceId: 'GT-MAIN-01',
            role: 'GATE_TERMINAL',
            assignedLocation: 'Campus Main Gate',
            pendingOutboxCount: 2,
            lastSyncAt: new Date().toISOString(),
            status: 'HEALTHY',
          },
        ],
      });

      vi.spyOn(api, 'getAlerts').mockResolvedValue([
        {
          id: 'alt-01',
          type: 'SILENT_DEVICE',
          severity: 'WARNING',
          deviceId: 'dev-ws-03',
          humanDeviceId: 'WS-LAB-03',
          title: 'Silent Device Warning',
          message: 'Workstation WS-LAB-03 has not reported heartbeat for 45 minutes.',
          detectedAt: new Date().toISOString(),
        },
      ]);

      render(
        <MemoryRouter>
          <SyncHealthPage />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByText(/Sync Health & Fleet Telemetry/i)).toBeTruthy();
        expect(screen.getByText(/GT-MAIN-01/i)).toBeTruthy();
        expect(screen.getByText(/Silent Device Warning/i)).toBeTruthy();
        expect(screen.getByText(/WS-LAB-03 has not reported heartbeat/i)).toBeTruthy();
      });
    });
  });

  // ─── 4. ACADEMIC PROGRESSION (PRESERVED PER DECISION 13) ──────────────────
  describe('4. Academic Progression (Decision 13: Standard Behavior Preserved)', () => {
    it('previews and executes standard bulk progression without altered carryover rules', async () => {
      useAuthStore.setState({ user: superAdminUser, isAuthenticated: true });

      const previewSpy = vi.spyOn(api, 'previewBulkProgression').mockResolvedValue({
        targetSession: '2027/2028',
        targetSemester: 1,
        totalStudents: 120,
        eligibleCount: 115,
        alreadyProgressedCount: 0,
        excludedCount: 5,
        students: [],
      });

      const executeSpy = vi.spyOn(api, 'executeBulkProgression').mockResolvedValue({
        targetSession: '2027/2028',
        targetSemester: 1,
        totalProcessed: 120,
        successfulCount: 115,
        skippedCount: 5,
        failedCount: 0,
        details: [],
      });

      const onRefresh = vi.fn().mockResolvedValue(undefined);

      render(
        <MemoryRouter>
          <SessionsProgressionTab
            sessions={mockAcademicSessions}
            students={[]}
            onRefresh={onRefresh}
          />
        </MemoryRouter>
      );

      expect(screen.getByText(/Controlled Bulk Semester Progression/i)).toBeTruthy();

      // Trigger preview
      const previewBtn = screen.getByRole('button', { name: /Analyze Progression Impact/i });
      fireEvent.click(previewBtn);

      await waitFor(() => {
        expect(previewSpy).toHaveBeenCalled();
        expect(screen.getByText(/Eligible to Progress/i)).toBeTruthy();
      });

      // Execute progression
      const executeBtn = screen.getByRole('button', { name: /Execute Institution-Wide Progression/i });
      fireEvent.click(executeBtn);

      await waitFor(() => {
        expect(executeSpy).toHaveBeenCalled();
        expect(onRefresh).toHaveBeenCalled();
      });
    });
  });

  // ─── 5. CLEARANCE PASSES & HOD SIGNATURES ─────────────────────────────────
  describe('5. Clearance Passes & HOD Signatures Workflow', () => {
    const mockClearancePasses: ClearancePass[] = [
      {
        id: 'cl-1',
        serialNumber: 'CLR-2026-0001',
        studentId: 'stu-1',
        studentName: 'Adebayo Adeleke',
        matricNumber: 'RUN/CMP/20/0001',
        courseOfferingId: 'off-csc201',
        courseCode: 'CSC 201',
        courseTitle: 'Computer Programming I',
        departmentId: 'dept-csc-01',
        attendanceRate: 85,
        threshold: 75,
        status: 'DRAFT',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      {
        id: 'cl-2',
        serialNumber: 'CLR-2026-0002',
        studentId: 'stu-2',
        studentName: 'Chiamaka Nwosu',
        matricNumber: 'RUN/CMP/20/0002',
        courseOfferingId: 'off-csc201',
        courseCode: 'CSC 201',
        courseTitle: 'Computer Programming I',
        departmentId: 'dept-csc-01',
        attendanceRate: 92,
        threshold: 75,
        status: 'APPROVED',
        approvedAt: new Date().toISOString(),
        approvedBy: 'Dr. Alan HOD',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ];

    it('HodSignatureModal checks status, rejects invalid files, and uploads signature with Step-Up', async () => {
      vi.spyOn(api, 'getHodSignatureStatus').mockResolvedValue({ hasSignature: false });
      const uploadSpy = vi.spyOn(api, 'uploadHodSignature').mockResolvedValue({
        id: 'sig-01',
        hodPersonId: 'hod-01',
        mimeType: 'image/png',
        fileSize: 2048,
        imageWidth: 200,
        imageHeight: 80,
        active: true,
        uploadedAt: new Date().toISOString(),
      });
      const stepUpSpy = vi.spyOn(api, 'stepUp').mockResolvedValue({
        stepUpToken: 'mock-stepup-jwt',
        expiresAt: Date.now() + 300000,
      });

      const onClose = vi.fn();

      render(
        <HodSignatureModal isOpen={true} onClose={onClose} />
      );

      await waitFor(() => {
        expect(screen.getByText(/No Signature Uploaded/i)).toBeTruthy();
      });

      // Try selecting an SVG file (should be rejected)
      const input = document.querySelector('input[type="file"]') as HTMLInputElement;
      const svgFile = new File(['<svg></svg>'], 'signature.svg', { type: 'image/svg+xml' });
      fireEvent.change(input, { target: { files: [svgFile] } });

      await waitFor(() => {
        expect(screen.getByText(/SVG and vector formats are strictly prohibited/i)).toBeTruthy();
      });

      // Select valid PNG file
      const pngFile = new File(['mock-png-bytes'], 'signature.png', { type: 'image/png' });
      fireEvent.change(input, { target: { files: [pngFile] } });

      await waitFor(() => {
        expect(screen.getByText(/Verify & Upload Signature/i)).toBeTruthy();
      });

      // Click upload -> opens StepUpModal
      fireEvent.click(screen.getByText(/Verify & Upload Signature/i));

      await waitFor(() => {
        expect(screen.getAllByText(/Step-Up Re-Authentication/i).length).toBeGreaterThan(0);
      });

      // Fill step-up password
      const pwdInput = screen.getAllByPlaceholderText('••••••••••••')[0];
      fireEvent.change(pwdInput, { target: { value: 'CorrectPassword123!' } });
      fireEvent.click(screen.getAllByRole('button', { name: /Confirm & Proceed/i })[0]);

      await waitFor(() => {
        expect(stepUpSpy).toHaveBeenCalled();
        expect(uploadSpy).toHaveBeenCalledWith(expect.objectContaining({
          mimeType: 'image/png',
        }));
        expect(onClose).toHaveBeenCalled();
      });
    });

    it('ClearancePassesDialog allows generating drafts, approving drafts with step-up, and batch printing PDF', async () => {
      vi.spyOn(api, 'getClearancePasses').mockResolvedValue({
        items: mockClearancePasses,
        total: 2,
      });
      const generateSpy = vi.spyOn(api, 'generateClearanceDrafts').mockResolvedValue({
        generatedCount: 2,
        drafts: mockClearancePasses,
      });
      const approveSpy = vi.spyOn(api, 'approveClearanceBatch').mockResolvedValue({
        approvedCount: 1,
      });
      const printSpy = vi.spyOn(api, 'printClearanceBatch').mockResolvedValue(
        new Blob(['mock-pdf-bytes'], { type: 'application/pdf' })
      );
      vi.spyOn(api, 'stepUp').mockResolvedValue({
        stepUpToken: 'mock-stepup-jwt',
        expiresAt: Date.now() + 300000,
      });

      const onClose = vi.fn();

      render(
        <ClearancePassesDialog
          isOpen={true}
          onClose={onClose}
          offering={mockOffering}
          departmentId="dept-csc-01"
          isSuperAdmin={false}
        />
      );

      await waitFor(() => {
        expect(screen.getByText(/CLR-2026-0001/i)).toBeTruthy();
        expect(screen.getByText(/Adebayo Adeleke/i)).toBeTruthy();
        expect(screen.getByText(/Chiamaka Nwosu/i)).toBeTruthy();
      });

      // 1. Generate Drafts
      const genBtn = screen.getByRole('button', { name: /Generate Drafts/i });
      fireEvent.click(genBtn);

      await waitFor(() => {
        expect(generateSpy).toHaveBeenCalledWith({
          courseOfferingId: 'off-csc201',
          departmentId: 'dept-csc-01',
        });
      });

      // 2. Select Drafts and Batch Approve (with Step-Up)
      const selectDraftsBtn = screen.getByRole('button', { name: /Select Drafts/i });
      fireEvent.click(selectDraftsBtn);

      const approveBtn = screen.getByRole('button', { name: /Approve Selected/i });
      fireEvent.click(approveBtn);

      await waitFor(() => {
        expect(screen.getAllByText(/Step-Up Re-Authentication/i).length).toBeGreaterThan(0);
      });

      const pwdInput = screen.getAllByPlaceholderText('••••••••••••')[0];
      fireEvent.change(pwdInput, { target: { value: 'CorrectPassword123!' } });
      fireEvent.click(screen.getAllByRole('button', { name: /Confirm & Proceed/i })[0]);

      await waitFor(() => {
        expect(approveSpy).toHaveBeenCalledWith({ passIds: ['cl-1'] });
      });

      // 3. Select Approved passes and Batch Print PDF
      const selectApprovedBtn = screen.getByRole('button', { name: /Select Approved/i });
      fireEvent.click(selectApprovedBtn);

      const printBtn = screen.getByRole('button', { name: /Batch Print Passes/i });
      fireEvent.click(printBtn);

      await waitFor(() => {
        expect(printSpy).toHaveBeenCalledWith({ passIds: ['cl-2'] });
      });
    });
  });
});
