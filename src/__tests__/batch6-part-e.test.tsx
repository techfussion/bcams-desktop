// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ReportsPage } from '@/pages/reports';
import { HodSignatureModal } from '@/pages/reports/hod-signature-modal';
import { ClearancePassesDialog } from '@/pages/reports/clearance-passes-dialog';
import { useAuthStore } from '@/stores/auth-store';
import { useAcademicSessionStore } from '@/stores/academic-session-store';
import { api } from '@/api';

describe('BCAMS Batch 6 Part E & A4 — Reports Single Path, Policy Threshold, Signature Preview & Auto-Signed Clearance', () => {
  beforeEach(() => {
    cleanup();
    vi.restoreAllMocks();

    useAcademicSessionStore.setState({
      sessions: [
        { id: 's-1', name: '2025/2026', startDate: '2025-09-01', endDate: '2026-07-31', isCurrent: false },
        { id: 's-2', name: '2027/2028', startDate: '2027-09-01', endDate: '2028-07-31', isCurrent: true },
      ],
      activeSession: { id: 's-2', name: '2027/2028', startDate: '2027-09-01', endDate: '2028-07-31', isCurrent: true },
      fetchSessions: vi.fn().mockResolvedValue([]),
    } as any);
  });

  it('A4/E1/E2/E3: Uses /reports/student-attendance exclusively, shows custom policyThreshold (60%), All Sessions + All Courses, and "No session recorded" for 0-session rows', async () => {
    useAuthStore.setState({
      isAuthenticated: true,
      isLoading: false,
      user: {
        id: 'hod-1',
        username: 'LEC/0001',
        role: 'hod',
        departmentId: 'dept-cs',
        departmentName: 'Computer Science',
        isActive: true,
        biometricStatus: 'enrolled',
      } as any,
    });

    vi.spyOn(api, 'getDepartments').mockResolvedValue([
      { id: 'dept-cs', code: 'CSC', name: 'Computer Science', finalLevel: 400 } as any,
    ]);
    vi.spyOn(api, 'getCourseOfferings').mockResolvedValue([
      { id: 'off-1', courseId: 'c1', courseCode: 'CSC 201', courseTitle: 'Algorithms', departmentId: 'dept-cs', academicSession: '2025/2026', semester: 1 } as any,
      { id: 'off-2', courseId: 'c2', courseCode: 'CSC 301', courseTitle: 'Operating Systems', departmentId: 'dept-cs', academicSession: '2027/2028', semester: 1 } as any,
    ]);
    const rosterSpy = vi.spyOn(api, 'getCourseOfferingRoster');
    const studentAttSpy = vi.spyOn(api, 'getStudentAttendance').mockResolvedValue({
      total: 1,
      page: 1,
      limit: 100,
      totalPages: 1,
      policyThreshold: 60,
      items: [
        {
          studentId: 'stu-1',
          matricNumber: '22/CSC/0001',
          studentName: 'Ada Lovelace',
          firstName: 'Ada',
          lastName: 'Lovelace',
          programme: 'B.Sc. Computer Science',
          homeDepartment: { id: 'dept-cs', name: 'Computer Science', code: 'CSC' },
          level: 200,
          status: 'ACTIVE',
          courses: [
            {
              courseId: 'c1',
              courseCode: 'CSC 201',
              courseTitle: 'Algorithms',
              courseOfferingId: 'off-1',
              academicSession: '2025/2026',
              semester: '1',
              totalSessions: 5,
              attendedSessions: 3,
              attendancePercentage: 60,
              policyThreshold: 60,
              meetsThreshold: true,
              noSessionsRecorded: false,
              qualificationStatus: 'QUALIFIED',
            },
            {
              courseId: 'c2',
              courseCode: 'CSC 301',
              courseTitle: 'Operating Systems',
              courseOfferingId: 'off-2',
              academicSession: '2027/2028',
              semester: '1',
              totalSessions: 0,
              attendedSessions: 0,
              attendancePercentage: 0,
              policyThreshold: 60,
              meetsThreshold: false,
              noSessionsRecorded: true,
              qualificationStatus: 'NO_SESSION_RECORDED',
            },
          ],
        },
      ],
    });

    render(
      <MemoryRouter>
        <ReportsPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(studentAttSpy).toHaveBeenCalled();
      expect(screen.getByText('CSC 201')).toBeTruthy();
      expect(screen.getByText('CSC 301')).toBeTruthy();
    });

    // A4: Roster endpoint must NEVER be called
    expect(rosterSpy).not.toHaveBeenCalled();
    // E1: Threshold shows custom policy (60%), never hardcoded 80% / 70%
    expect(screen.getByText(/threshold: 60%/i)).toBeTruthy();
    // E2: Both All Sessions and All Courses remain active without hiding CSC 201 or CSC 301
    expect(screen.getAllByText(/All Sessions/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/All Courses/i).length).toBeGreaterThanOrEqual(1);
    // E3: 0-session offering displays "No session recorded" instead of Qualified / Not Qualified
    expect(screen.getByText('No session recorded')).toBeTruthy();
    expect(screen.getByText('Qualified')).toBeTruthy();
  });

  it('E4/E6: ClearancePassesDialog mandates choosing a course when opened with All Courses, and blocks generation with signature-upload notice when missing', async () => {
    vi.spyOn(api, 'getHodSignatureStatus').mockResolvedValue({
      hasSignature: false,
      imageDataUrl: null,
    });
    const onOpenSignatureModal = vi.fn();

    render(
      <ClearancePassesDialog
        isOpen={true}
        onClose={vi.fn()}
        offering={null}
        availableOfferings={[
          { id: 'off-1', courseId: 'c1', courseCode: 'CSC 201', courseTitle: 'Algorithms', academicSession: '2027/2028', departmentId: 'dept-cs', semester: 1 } as any,
        ]}
        isSuperAdmin={false}
        onOpenSignatureModal={onOpenSignatureModal}
      />,
    );

    await waitFor(() => {
      // E4: Requires selecting a specific course before generating
      expect(screen.getByText(/Select Course Offering \(Required\)/i)).toBeTruthy();
      const genBtn = screen.getByRole('button', { name: /Generate Clearance Passes/i }) as HTMLButtonElement;
      expect(genBtn.disabled).toBe(true);
      // E6: No Approve Selected button
      expect(screen.queryByRole('button', { name: /Approve Selected/i })).toBeNull();
      // E6: Missing signature alert points to Upload HOD Signature
      expect(screen.getByText(/No active HOD signature uploaded/i)).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: /Upload HOD Signature/i }));
    expect(onOpenSignatureModal).toHaveBeenCalled();
  });

  it('E7: HodSignatureModal displays existing active signature image preview when reopened', async () => {
    vi.spyOn(api, 'getHodSignatureStatus').mockResolvedValue({
      hasSignature: true,
      imageDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      mimeType: 'image/png',
    });

    render(<HodSignatureModal isOpen={true} onClose={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByText(/Active Signature On File/i)).toBeTruthy();
      const img = screen.getByAltText('Active HOD Signature Preview') as HTMLImageElement;
      expect(img.src).toContain('data:image/png;base64,');
    });
  });
});

