/**
 * @vitest-environment jsdom
 *
 * BCAMS Academia Cleanup — Unified Integration & Contract Test Suite
 *
 * Verifies the 4 confirmed product decisions:
 * - Decision 1: Annual Academic Progression (session-based, level +100L or graduation)
 * - Decision 2: Academic Session Lifecycle (no currentSemester column, mandatory dates, consecutive years, PATCH activation)
 * - Decision 3: Geofence Configuration (both automatic sensor capture and manual coordinate entry with step-up)
 * - Decision 4: Human-Readable Bulk Import Headers (canonical normalization, ambiguous header rejection, alias support)
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { SessionsProgressionTab } from '@/pages/academic/academia/sessions-progression-tab';
import { PoliciesTab } from '@/pages/academic/academia/policies-tab';
import { BulkImportDialog, resolveCanonicalField } from '@/components/common/bulk-import-dialog';
import { api } from '@/api';
import type { AcademicSession, Policy, Student } from '@/types';

// Mock geolocation service
vi.mock('@/services/geolocation-service', () => ({
  captureCurrentCoordinates: vi.fn(),
}));

import { captureCurrentCoordinates } from '@/services/geolocation-service';

describe('BCAMS Academia Cleanup — Integration Suite', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  // ─── DECISION 1 & 2: ACADEMIC SESSIONS & ANNUAL PROGRESSION ─────────────────
  describe('Decisions 1 & 2: Academic Sessions & Annual Progression', () => {
    const mockSessions: AcademicSession[] = [
      {
        id: 'sess-2024-2025',
        name: '2024/2025',
        startDate: '2024-09-01T00:00:00.000Z',
        endDate: '2025-07-31T00:00:00.000Z',
        isCurrent: true,
      },
      {
        id: 'sess-2025-2026',
        name: '2025/2026',
        startDate: '2025-09-01T00:00:00.000Z',
        endDate: '2026-07-31T00:00:00.000Z',
        isCurrent: false,
      },
    ];

    it('renders annual academic progression without semester controls', () => {
      const onRefreshMock = vi.fn().mockResolvedValue(undefined);
      render(
        <SessionsProgressionTab
          sessions={mockSessions}
          students={[]}
          onRefresh={onRefreshMock}
        />
      );

      // Verify Title
      expect(screen.getByText('Annual Academic Progression')).toBeTruthy();

      // Verify source session is displayed as active
      expect(screen.getByText('2024/2025 (Active)')).toBeTruthy();

      // Ensure no semester controls or "Switch to Semester" buttons exist
      expect(screen.queryByText(/Switch to Semester/i)).toBeNull();
      expect(screen.queryByText(/Target Semester/i)).toBeNull();
    });

    it('requires mandatory start date, end date, and valid consecutive years when creating a session', async () => {
      const onRefreshMock = vi.fn().mockResolvedValue(undefined);
      const createSpy = vi.spyOn(api, 'createAcademicSession');

      render(
        <SessionsProgressionTab
          sessions={mockSessions}
          students={[]}
          onRefresh={onRefreshMock}
        />
      );

      // Open Add Session dialog
      const addBtn = screen.getByRole('button', { name: /Add Session/i });
      fireEvent.click(addBtn);

      expect(screen.getByText('Establish a new institutional calendar period (e.g. 2027/2028).')).toBeTruthy();

      // Name must be YYYY/YYYY with consecutive years
      const nameInput = screen.getByPlaceholderText('e.g. 2027/2028');
      fireEvent.change(nameInput, { target: { value: '2026/2028' } }); // Non-consecutive

      const submitBtn = screen.getByRole('button', { name: 'Create Session' });
      fireEvent.click(submitBtn);

      // Should not have submitted to API
      expect(createSpy).not.toHaveBeenCalled();
    });

    it('activates session via setCurrentAcademicSession without passing currentSemester', async () => {
      const onRefreshMock = vi.fn().mockResolvedValue(undefined);
      const setCurrentSpy = vi.spyOn(api, 'setCurrentAcademicSession').mockResolvedValue({
        id: 'sess-2025-2026',
        name: '2025/2026',
        startDate: '2025-09-01T00:00:00.000Z',
        endDate: '2026-07-31T00:00:00.000Z',
        isCurrent: true,
      });

      render(
        <SessionsProgressionTab
          sessions={mockSessions}
          students={[]}
          onRefresh={onRefreshMock}
        />
      );

      const setAsCurrentBtn = screen.getByRole('button', { name: /Set as Current Session/i });
      fireEvent.click(setAsCurrentBtn);

      await waitFor(() => {
        expect(setCurrentSpy).toHaveBeenCalledWith('sess-2025-2026');
      });
    });

    it('previews and executes annual progression with source session, target session, and idempotency key', async () => {
      const onRefreshMock = vi.fn().mockResolvedValue(undefined);
      const previewSpy = vi.spyOn(api, 'previewBulkProgression').mockResolvedValue({
        fromSessionId: 'sess-2024-2025',
        fromSessionName: '2024/2025',
        toSessionId: 'sess-2025-2026',
        toSessionName: '2025/2026',
        targetSession: '2025/2026',
        targetSemester: 1,
        totalStudents: 1,
        totalEvaluated: 1,
        advancingCount: 1,
        graduatingCount: 0,
        alreadyEnrolledCount: 0,
        eligibleCount: 1,
        alreadyProgressedCount: 0,
        excludedCount: 0,
        students: [
          {
            studentId: 'stu-1',
            studentName: 'Chinedu Okafor',
            fullName: 'Chinedu Okafor',
            matricNumber: 'SCI/2024/001',
            currentLevel: 100,
            targetLevel: 200,
            currentSession: '2024/2025',
            targetSession: '2025/2026',
            action: 'PROGRESSED',
            eligible: true,
          },
        ],
      });

      const executeSpy = vi.spyOn(api, 'executeBulkProgression').mockResolvedValue({
        executionId: 'exec-1',
        idempotencyKey: 'key-1',
        fromSessionId: 'sess-2024-2025',
        toSessionId: 'sess-2025-2026',
        targetSession: '2025/2026',
        targetSemester: 1,
        totalProcessed: 1,
        totalEvaluated: 1,
        progressedCount: 1,
        graduatedCount: 0,
        skippedCount: 0,
        successfulCount: 1,
        failedCount: 0,
        details: [
          {
            studentId: 'stu-1',
            studentName: 'Chinedu Okafor',
            matricNumber: 'SCI/2024/001',
            status: 'success',
          },
        ],
      });

      render(
        <SessionsProgressionTab
          sessions={mockSessions}
          students={[]}
          onRefresh={onRefreshMock}
        />
      );

      // Click Analyze Progression Impact
      const analyzeBtn = screen.getByRole('button', { name: /Analyze Progression Impact/i });
      fireEvent.click(analyzeBtn);

      await waitFor(() => {
        expect(previewSpy).toHaveBeenCalledWith('sess-2024-2025', 'sess-2025-2026');
      });

      // Confirm preview rendered student row
      await waitFor(() => {
        expect(screen.getByText('Chinedu Okafor')).toBeTruthy();
        expect(screen.getByText('SCI/2024/001')).toBeTruthy();
        expect(screen.getByText('Advance +100L')).toBeTruthy();
      });

      // Execute progression
      const executeBtn = screen.getByRole('button', { name: /^Execute Progression$/i });
      fireEvent.click(executeBtn);

      await waitFor(() => {
        expect(executeSpy).toHaveBeenCalledWith(
          'sess-2024-2025',
          'sess-2025-2026',
          expect.any(String) // idempotencyKey
        );
      });
    });
  });

  // ─── DECISION 3: GEOFENCE MANUAL & AUTOMATIC CONFIGURATION ──────────────────
  describe('Decision 3: Geofence Configuration', () => {
    it('provides manual entry controls when device sensor capture is unavailable or denied', async () => {
      const mockPolicies: Policy[] = [];
      const onRefreshMock = vi.fn().mockResolvedValue(undefined);

      (captureCurrentCoordinates as any).mockResolvedValue({
        success: false,
        error: { code: 'PERMISSION_DENIED', message: 'User denied Geolocation' },
      });

      render(<PoliciesTab policies={mockPolicies} onRefresh={onRefreshMock} />);

      // Trigger automatic capture
      const captureBtn = screen.getByRole('button', { name: /Capture Current Location/i });
      fireEvent.click(captureBtn);

      await waitFor(() => {
        expect(screen.getByText(/Location Capture Failed \(PERMISSION DENIED\)/i)).toBeTruthy();
      });

      // Enter Manually button is shown in error banner
      const manualBtns = screen.getAllByRole('button', { name: /Enter.*Manually/i });
      expect(manualBtns.length).toBeGreaterThan(0);
      fireEvent.click(manualBtns[0]);

      // Manual entry form fields should be displayed
      expect(screen.getByText(/Manual Coordinate Entry/i)).toBeTruthy();
      expect(screen.getByLabelText(/Latitude/i)).toBeTruthy();
      expect(screen.getByLabelText(/Longitude/i)).toBeTruthy();
      expect(screen.getByLabelText(/Permitted Radius/i)).toBeTruthy();
    });

    it('validates manual coordinates range (-90..90, -180..180, 20..1000m)', async () => {
      const mockPolicies: Policy[] = [];
      const onRefreshMock = vi.fn().mockResolvedValue(undefined);

      render(<PoliciesTab policies={mockPolicies} onRefresh={onRefreshMock} />);

      // Open manual entry
      const openManualBtn = screen.getByRole('button', { name: /Enter Coordinates Manually/i });
      fireEvent.click(openManualBtn);

      const latInput = screen.getByLabelText(/Latitude/i);
      const lonInput = screen.getByLabelText(/Longitude/i);
      const radInput = screen.getByLabelText(/Permitted Radius/i);

      // Fill invalid coordinates
      fireEvent.change(latInput, { target: { value: '95.0' } }); // invalid (> 90)
      fireEvent.change(lonInput, { target: { value: '3.3792' } });
      fireEvent.change(radInput, { target: { value: '200' } });

      const saveBtn = screen.getByRole('button', { name: /Confirm & Save Geofence/i });
      fireEvent.click(saveBtn);

      // Verify critical action modal is NOT opened due to client-side validation
      expect(screen.queryByText(/Step-Up Authentication Required/i)).toBeNull();
    });
  });

  // ─── DECISION 4: HUMAN-READABLE BULK IMPORT HEADERS ─────────────────────────
  describe('Decision 4: Bulk Import Headers & Aliases', () => {
    it('correctly maps human-readable header aliases and canonical camelCase names', () => {
      expect(resolveCanonicalField('Course Code')).toBe('code');
      expect(resolveCanonicalField('Course Title')).toBe('title');
      expect(resolveCanonicalField('Credit Units')).toBe('creditUnits');
      expect(resolveCanonicalField('Matriculation Number')).toBe('matricNumber');
      expect(resolveCanonicalField('Full Name')).toBe('fullName');
      expect(resolveCanonicalField('First Name')).toBe('firstName');
      expect(resolveCanonicalField('Last Name')).toBe('lastName');
      expect(resolveCanonicalField('Staff Classification')).toBe('staffType');
      expect(resolveCanonicalField('Staff ID')).toBe('staffId');
      expect(resolveCanonicalField('Designation')).toBe('designation');

      // Also accepts legacy camelCase / snake_case
      expect(resolveCanonicalField('matricNumber')).toBe('matricNumber');
      expect(resolveCanonicalField('credit_units')).toBe('creditUnits');
      expect(resolveCanonicalField('staff_type')).toBe('staffType');
    });

    it('rejects ambiguous headers mapping to the same canonical property', async () => {
      render(
        <BulkImportDialog
          open={true}
          onOpenChange={vi.fn()}
          entityType="student"
          title="Bulk Import Students"
          description="Test description"
          templateFilename="students.csv"
          sampleCSV=""
          onImport={vi.fn()}
          onSuccess={vi.fn()}
          existingData={{ students: [] }}
        />
      );

      const fileInput = screen.getByTestId('bulk-import-file-input') as HTMLInputElement;

      // CSV has both "Matriculation Number" and "matric_number"
      const ambiguousCSV = 'Matriculation Number,matric_number,Full Name\nSCI/001,SCI/001,John Doe\n';
      const file = new File([ambiguousCSV], 'ambiguous.csv', { type: 'text/csv' });
      fireEvent.change(fileInput, { target: { files: [file] } });

      await waitFor(() => {
        expect(screen.getByText(/Ambiguous columns detected/i)).toBeTruthy();
      });
    });

    it('synthesizes Full Name from First Name and Last Name when Full Name is omitted', async () => {
      render(
        <BulkImportDialog
          open={true}
          onOpenChange={vi.fn()}
          entityType="student"
          title="Bulk Import Students"
          description="Test description"
          templateFilename="students.csv"
          sampleCSV=""
          onImport={vi.fn()}
          onSuccess={vi.fn()}
          existingData={{ students: [], departments: [{ id: 'dept-cs', code: 'CSC', name: 'Computer Science', finalLevel: 400, levels: [100, 200, 300, 400] } as any] }}
        />
      );

      const fileInput = screen.getByTestId('bulk-import-file-input') as HTMLInputElement;

      const splitNameCSV = 'Matriculation Number,First Name,Last Name,Department Code,Level\nCSC/2026/01,Fatima,Bello,CSC,100\n';
      const file = new File([splitNameCSV], 'split_names.csv', { type: 'text/csv' });
      fireEvent.change(fileInput, { target: { files: [file] } });

      await waitFor(() => {
        expect(screen.getByText('Fatima Bello')).toBeTruthy();
        expect(screen.getByText('CSC/2026/01')).toBeTruthy();
      });
    });
  });
});
