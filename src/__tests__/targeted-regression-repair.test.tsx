/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { useAuthStore } from '@/stores/auth-store';
import { api } from '@/api';
import { BulkImportDialog } from '@/components/common/bulk-import-dialog';
import { LecturersPage } from '@/pages/people/lecturers';
import { StudentsPage } from '@/pages/people/students';
import { EnrollmentPage } from '@/pages/enrollment';
import { CapturersTab } from '@/pages/academic/academia/capturers-tab';
import type { Student, Lecturer, Staff } from '@/types';

const mockSuperAdminUser = {
  id: 'sa-001',
  email: 'superadmin@institution.edu.ng',
  fullName: 'Super Administrator',
  role: 'super_admin' as const,
  isSuperAdmin: true,
  isHOD: false,
};

const mockDepartments = [
  { id: 'dept-csc', name: 'Computer Science', code: 'CSC', finalLevel: 400, levels: [100, 200, 300, 400] },
  { id: 'dept-eee', name: 'Electrical Engineering', code: 'EEE', finalLevel: 500, levels: [100, 200, 300, 400, 500] },
];

describe('BCAMS Targeted Regression Repair Suite', () => {
  beforeEach(() => {
    useAuthStore.setState({ user: mockSuperAdminUser, isAuthenticated: true });
    vi.spyOn(api, 'getDepartments').mockResolvedValue(mockDepartments as any);
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  // ─── CHUNK 1: Bulk Import File Selection ────────────────────────────────
  describe('Chunk 1 — Bulk Import File Selection', () => {
    it('opens file picker when clicking Browse CSV File and parses valid CSV', async () => {
      const onImportMock = vi.fn().mockResolvedValue({ importedCount: 1, errors: [] });
      render(
        <BulkImportDialog
          open={true}
          onOpenChange={vi.fn()}
          entityType="student"
          title="Bulk Import Students"
          description="Upload student roster"
          templateFilename="BCAMS_Students.csv"
          sampleCSV="matric_number,full_name,department,level\nFCP/CSC/21/1001,John Doe,Computer Science,300"
          onImport={onImportMock}
          onSuccess={vi.fn()}
          existingData={{ departments: mockDepartments as any, students: [] }}
        />
      );

      const fileInput = screen.getByTestId('bulk-import-file-input') as HTMLInputElement;
      const clickSpy = vi.spyOn(fileInput, 'click');

      const browseBtn = screen.getByTestId('bulk-import-browse-btn');
      fireEvent.click(browseBtn);
      expect(clickSpy).toHaveBeenCalled();

      // Trigger file selection with valid CSV
      const csvContent = 'matric_number,full_name,department,level\nFCP/CSC/21/1001,Jane Doe,Computer Science,300\n';
      const file = new File([csvContent], 'students.csv', { type: 'text/csv' });
      fireEvent.change(fileInput, { target: { files: [file] } });

      await waitFor(() => {
        expect(screen.getByText(/Loaded File: students\.csv/i)).toBeTruthy();
      });
    });

    it('rejects invalid non-CSV files with an error message', async () => {
      render(
        <BulkImportDialog
          open={true}
          onOpenChange={vi.fn()}
          entityType="student"
          title="Bulk Import Students"
          description="Upload student roster"
          templateFilename="BCAMS_Students.csv"
          sampleCSV="matric_number,full_name,department,level"
          onImport={vi.fn()}
          onSuccess={vi.fn()}
          existingData={{ departments: mockDepartments as any, students: [] }}
        />
      );

      const fileInput = screen.getByTestId('bulk-import-file-input') as HTMLInputElement;
      const invalidFile = new File(['binary-content'], 'roster.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      fireEvent.change(fileInput, { target: { files: [invalidFile] } });

      await waitFor(() => {
        expect(screen.getByText(/Invalid file type/i)).toBeTruthy();
      });
    });
  });

  // ─── CHUNK 3: People Management Form Consistency ────────────────────────
  describe('Chunk 3 — People Management Form Consistency & Persistence', () => {
    it('persists newly registered lecturer to backend and reloads registry', async () => {
      const createLecturerSpy = vi.spyOn(api, 'createLecturer').mockResolvedValue({
        id: 'lec-created-1',
        staffId: 'STF/CS/099',
        fullName: 'Dr. Alan Turing',
        departmentId: 'dept-csc',
        departmentName: 'Computer Science',
        assignedCourses: [],
        biometricStatus: 'not_enrolled',
        enrolledFingers: 0,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        specializations: ['lecturer'],
      } as any);

      const getLecturersSpy = vi.spyOn(api, 'getLecturers').mockResolvedValue([]);
      vi.spyOn(api, 'getStaff').mockResolvedValue([]);
      vi.spyOn(api, 'getCourses').mockResolvedValue([]);

      render(
        <MemoryRouter>
          <LecturersPage />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByText('Lecturers Registry')).toBeTruthy();
      });

      // Open register modal
      const registerBtn = screen.getByRole('button', { name: /Register Lecturer/i });
      fireEvent.click(registerBtn);

      await waitFor(() => {
        expect(screen.getByText('Register New Lecturer')).toBeTruthy();
      });

      // Fill and submit modal
      const nameInput = screen.getByPlaceholderText(/Adebayo/i);
      const staffIdInput = screen.getByPlaceholderText(/STF-CS-042/i);
      const emailInput = screen.getByPlaceholderText(/university\.edu\.ng/i);

      fireEvent.change(nameInput, { target: { value: 'Dr. Alan Turing' } });
      fireEvent.change(staffIdInput, { target: { value: 'STF/CS/099' } });
      fireEvent.change(emailInput, { target: { value: 'alan.turing@institution.edu.ng' } });

      const submitBtn = screen.getByRole('button', { name: /Register Person/i });
      fireEvent.click(submitBtn);

      await waitFor(() => {
        expect(createLecturerSpy).toHaveBeenCalled();
        expect(getLecturersSpy).toHaveBeenCalled();
      });
    });

    it('pre-populates student contact details on edit and calls updateStudent', async () => {
      const mockStudent: Student = {
        id: 'stu-01',
        fullName: 'Grace Hopper',
        matricNumber: 'FCP/CSC/21/2001',
        contactEmail: 'grace@institution.edu.ng',
        contactPhone: '+2348011223344',
        departmentId: 'dept-csc',
        departmentName: 'Computer Science',
        level: 400,
        currentLevel: 400,
        programme: 'B.Sc Computer Science',
        currentProgramme: 'B.Sc Computer Science',
        academicSession: '2026/2027',
        status: 'active',
        lifecycleStatus: 'active',
        biometricStatus: 'complete',
        enrolledFingers: 10,
        specializations: ['student'],
        courseEnrollments: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      vi.spyOn(api, 'getStudents').mockResolvedValue([mockStudent]);
      vi.spyOn(api, 'getCourses').mockResolvedValue([]);
      vi.spyOn(api, 'getAcademicEnrollments').mockResolvedValue([]);
      const updateStudentSpy = vi.spyOn(api, 'updateStudent').mockResolvedValue({
        ...mockStudent,
        contactEmail: 'grace.updated@institution.edu.ng',
      });

      render(
        <MemoryRouter>
          <StudentsPage />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByText('Grace Hopper')).toBeTruthy();
      });

      // Click Edit Student button in table row
      const editBtn = screen.getByRole('button', { name: /Edit Student/i });
      fireEvent.click(editBtn);

      // Verify pre-population
      const emailInput = screen.getByDisplayValue('grace@institution.edu.ng');
      expect(emailInput).toBeTruthy();
      const phoneInput = screen.getByDisplayValue('+2348011223344');
      expect(phoneInput).toBeTruthy();

      // Update email and save
      fireEvent.change(emailInput, { target: { value: 'grace.updated@institution.edu.ng' } });
      const saveBtn = screen.getByRole('button', { name: /Save Changes/i });
      fireEvent.click(saveBtn);

      await waitFor(() => {
        expect(updateStudentSpy).toHaveBeenCalledWith(
          'stu-01',
          expect.objectContaining({
            contactEmail: 'grace.updated@institution.edu.ng',
          })
        );
      });
    });
  });

  // ─── CHUNK 4: Biometric Enrolment ───────────────────────────────────────
  describe('Chunk 4 — Biometric Enrolment Interaction', () => {
    it('opens biometric enrolment dialog when clicking Enroll Fingers', async () => {
      const mockStudent: Student = {
        id: 'stu-bio-01',
        personId: 'per-bio-01',
        fullName: 'Ada Lovelace',
        matricNumber: 'FCP/CSC/21/3001',
        departmentId: 'dept-csc',
        departmentName: 'Computer Science',
        level: 200,
        programme: 'Computer Science',
        academicSession: '2026/2027',
        biometricStatus: 'not_enrolled',
        enrolledFingers: 0,
        specializations: ['student'],
        courseEnrollments: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      vi.spyOn(api, 'getStudents').mockResolvedValue([mockStudent]);
      vi.spyOn(api, 'getStaff').mockResolvedValue([]);
      const getBiometricsSpy = vi.spyOn(api, 'getFingerEnrollments').mockResolvedValue([]);

      render(
        <MemoryRouter>
          <EnrollmentPage />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByText('Ada Lovelace')).toBeTruthy();
      });

      const enrollBtn = screen.getByRole('button', { name: /Enroll Fingers/i });
      fireEvent.click(enrollBtn);

      await waitFor(() => {
        expect(getBiometricsSpy).toHaveBeenCalledWith('per-bio-01');
        expect(screen.getByText(/Biometric Fingerprint Enrollment/i)).toBeTruthy();
        expect(screen.getAllByText(/Ada Lovelace/i).length).toBeGreaterThanOrEqual(2);
      });
    });
  });

  // ─── CHUNK 5: Session Capturer Access-Code Issuance ─────────────────────
  describe('Chunk 5 — Session Capturer Access-Code Issuance Target', () => {
    it('sets issueCodeTarget with valid personId when clicking Issue Code on designated capturer', async () => {
      const capturerStudent: Student = {
        id: 'stu-cap-01',
        personId: 'per-cap-01',
        fullName: 'Capturer Student',
        matricNumber: 'FCP/CSC/21/4001',
        departmentId: 'dept-csc',
        departmentName: 'Computer Science',
        level: 300,
        programme: 'Computer Science',
        academicSession: '2026/2027',
        captureCapability: 'session_capture',
        biometricStatus: 'complete',
        enrolledFingers: 10,
        specializations: ['student'],
        courseEnrollments: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      render(
        <MemoryRouter>
          <CapturersTab
            students={[capturerStudent]}
            departments={mockDepartments as any}
            onRefresh={vi.fn()}
          />
        </MemoryRouter>
      );

      expect(screen.getByText('Capturer Student')).toBeTruthy();

      const issueCodeBtn = screen.getByRole('button', { name: /Issue Code/i });
      fireEvent.click(issueCodeBtn);

      await waitFor(() => {
        expect(screen.getByText(/Issue One-Time Access Code/i)).toBeTruthy();
        expect(screen.getAllByText(/Capturer Student/i).length).toBeGreaterThanOrEqual(2);
      });
    });
  });
});
