// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { StudentsPage } from '@/pages/people/students';
import { useAuthStore } from '@/stores/auth-store';
import { api } from '@/api';

describe('BCAMS Batch 6 Part D — Registry Import Scoping, Term Enrollments & Progression Sequence', () => {
  beforeEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('D1: HOD bulk student preview delegates to backend previewStudentBulkImport and surfaces per-row scope rejection + privacy-safe institutional duplicate notice', async () => {
    useAuthStore.setState({
      isAuthenticated: true,
      isLoading: false,
      user: {
        id: 'hod-1',
        username: 'LEC/0002',
        email: 'hod.csc@test.edu',
        fullName: 'Dr. HOD CSC',
        role: 'hod',
        departmentId: 'dept-cs',
        departmentName: 'Computer Science',
        isActive: true,
        biometricStatus: 'enrolled',
      } as any,
    });

    vi.spyOn(api, 'getDepartments').mockResolvedValue([
      { id: 'dept-cs', code: 'CSC', name: 'Computer Science', finalLevel: 400 } as any,
      { id: 'dept-ns', code: 'NSC', name: 'Nursing Science', finalLevel: 500 } as any,
    ]);
    vi.spyOn(api, 'getCourses').mockResolvedValue([]);
    vi.spyOn(api, 'getAcademicEnrollments').mockResolvedValue([]);
    vi.spyOn(api, 'getAcademicSessions').mockResolvedValue([
      { id: 'sess-1', name: '2026/2027', startDate: '2026-09-01', endDate: '2027-07-31', isCurrent: true } as any,
    ]);
    // HOD's getStudents list does NOT contain any Nursing Science students
    vi.spyOn(api, 'getStudents').mockResolvedValue([]);

    const previewSpy = vi.spyOn(api, 'previewStudentBulkImport').mockResolvedValue({
      totalRows: 3,
      validCount: 2,
      errorCount: 1,
      writesExecuted: 0,
      errors: [
        {
          row: 3,
          matricNumber: '22/NSC/0999',
          reason: "Target department 'NSC' is outside authorized HOD department scope",
        },
      ],
      preview: [
        {
          row: 2,
          matricNumber: '22/CSC/0101',
          fullName: 'Amina Valid',
          firstName: 'Amina',
          lastName: 'Valid',
          departmentCode: 'CSC',
          departmentId: 'dept-cs',
          departmentName: 'Computer Science',
          level: 100,
          action: 'CREATE',
          status: 'CREATE',
        },
        {
          row: 4,
          matricNumber: '22/NSC/1012',
          fullName: 'Duplicate Applicant',
          firstName: 'Duplicate',
          lastName: 'Applicant',
          departmentCode: 'CSC',
          level: 100,
          action: 'SKIP',
          status: 'SKIP',
          reason: 'Already registered in the institutional registry',
        },
      ],
    });

    render(
      <MemoryRouter>
        <StudentsPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Student Registry')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: /Bulk Import/i }));

    await waitFor(() => {
      expect(screen.getByTestId('bulk-import-file-input')).toBeTruthy();
    });

    const csv = [
      'Matriculation Number,Full Name,Level,Department Code',
      '22/CSC/0101,Amina Valid,100,CSC',
      '22/NSC/0999,Tunde OutScope,100,NSC',
      '22/NSC/1012,Duplicate Applicant,100,CSC',
    ].join('\n');

    const fileInput = screen.getByTestId('bulk-import-file-input') as HTMLInputElement;
    const file = new File([csv], 'hod-students.csv', { type: 'text/csv' });
    fireEvent.change(fileInput, { target: { files: [file] } });

    await waitFor(() => {
      expect(previewSpy).toHaveBeenCalledWith(csv);
      expect(screen.getByText('Already registered in the institutional registry')).toBeTruthy();
      expect(screen.getByText(/outside authorized HOD department scope/i)).toBeTruthy();
    });

    // Does not leak the other department name ("Nursing Science") or DB student identity
    expect(screen.queryByText(/Nursing Science/i)).toBeNull();
  });

  it('D2 & D3: Renders accurate active Term Enrollments count and chronological 1-2-3 progression sequence table in modal', async () => {
    useAuthStore.setState({
      isAuthenticated: true,
      isLoading: false,
      user: {
        id: 'sa-1',
        username: 'oakmontlab',
        role: 'super_admin',
        isActive: true,
        biometricStatus: 'enrolled',
      } as any,
    });

    vi.spyOn(api, 'getDepartments').mockResolvedValue([
      { id: 'dept-cs', code: 'CSC', name: 'Computer Science', finalLevel: 400 } as any,
    ]);
    vi.spyOn(api, 'getCourses').mockResolvedValue([]);
    vi.spyOn(api, 'getAcademicEnrollments').mockResolvedValue([]);
    vi.spyOn(api, 'getAcademicSessions').mockResolvedValue([
      { id: 'sess-3', name: '2027/2028', startDate: '2027-09-01', endDate: '2028-07-31', isCurrent: true } as any,
    ]);

    const enrolledOffering = {
      id: 'off-csc-301',
      courseId: 'crs-301',
      courseCode: 'CSC 301',
      courseTitle: 'Operating Systems',
      academicSession: '2027/2028',
      semester: 1,
      level: 300,
    };

    vi.spyOn(api, 'getStudents').mockResolvedValue([
      {
        id: 'stu-1',
        matricNumber: '22/CSC/0001',
        fullName: 'Chinedu Okafor',
        departmentId: 'dept-cs',
        departmentName: 'Computer Science',
        level: 300,
        currentLevel: 300,
        programme: 'B.Sc. Computer Science',
        currentSession: '2027/2028',
        status: 'active',
        biometricStatus: 'enrolled',
        enrolledFingers: 4,
        courseEnrollments: [enrolledOffering],
      } as any,
    ]);

    const enrollSpy = vi.spyOn(api, 'getAcademicEnrollments').mockImplementation(async (studentId?: string) => {
      if (!studentId) return [];
      // Backend returns reverse chronological [3, 2, 1]
      return [
        {
          id: 'ae-3',
          studentId,
          academicSession: '2027/2028',
          level: 300,
          status: 'ACTIVE',
          outcome: null,
          sequence: 3,
          programme: 'B.Sc. Computer Science',
          departmentName: 'Computer Science',
        } as any,
        {
          id: 'ae-2',
          studentId,
          academicSession: '2026/2027',
          level: 200,
          status: 'COMPLETED',
          outcome: 'PROMOTED',
          sequence: 2,
          programme: 'B.Sc. Computer Science',
          departmentName: 'Computer Science',
        } as any,
        {
          id: 'ae-1',
          studentId,
          academicSession: '2025/2026',
          level: 100,
          status: 'COMPLETED',
          outcome: 'PROMOTED',
          sequence: 1,
          programme: 'B.Sc. Computer Science',
          departmentName: 'Computer Science',
        } as any,
      ];
    });

    vi.spyOn(api, 'getCourseOfferings').mockResolvedValue([enrolledOffering as any]);
    vi.spyOn(api, 'getStudentCourseEnrollments').mockResolvedValue([enrolledOffering as any]);

    render(
      <MemoryRouter>
        <StudentsPage />
      </MemoryRouter>,
    );

    // D2: Term Enrollments column shows 1 courses matching modal count
    await waitFor(() => {
      expect(screen.getByText('1 courses')).toBeTruthy();
    });

    fireEvent.click(screen.getByTitle('Course Enrolment'));
    await waitFor(() => {
      expect(screen.getByText('Enrolled Courses (1)')).toBeTruthy();
    });
    // Close Course Enrolment modal before opening Progression modal
    fireEvent.click(screen.getAllByRole('button', { name: /Close/i })[0]);

    // D3: Open Academic Progression modal and verify target studentId call + ordered 1, 2, 3 sequence
    fireEvent.click(screen.getByTitle('Academic Progression'));
    await waitFor(() => {
      expect(enrollSpy).toHaveBeenCalledWith('stu-1');
      expect(screen.getByText('2025/2026')).toBeTruthy();
      expect(screen.getByText('2026/2027')).toBeTruthy();
      expect(screen.getAllByText('2027/2028').length).toBeGreaterThanOrEqual(1);
    });

    // Verify chronological sequence rows 1 -> 2 -> 3 appear in order
    const html = document.body.innerHTML;
    const idx1 = html.indexOf('2025/2026');
    const idx2 = html.indexOf('2026/2027');
    const idx3 = html.indexOf('2027/2028');
    expect(idx1).toBeGreaterThan(-1);
    expect(idx1).toBeLessThan(idx2);
    expect(idx2).toBeLessThan(idx3);
  });
});

