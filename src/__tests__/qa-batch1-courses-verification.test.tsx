// @vitest-environment jsdom
import React from 'react';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { CourseFormDialog } from '@/components/academic/course-form-dialog';
import { BulkImportDialog } from '@/components/common/bulk-import-dialog';
import type { Department, Course } from '@/types';

vi.mock('@/hooks', () => ({
  useToast: () => ({
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
  }),
}));

describe('BCAMS QA Batch 1 — Desktop Courses & Bulk Import Verification', () => {
  afterEach(() => {
    cleanup();
  });

  const mockDepartments: Department[] = [
    {
      id: 'dept-cs',
      code: 'CSC',
      name: 'Computer Science',
      faculty: 'Faculty of Science',
      finalLevel: 400,
      levels: [100, 200, 300, 400],
      hodId: 'hod-1',
      hodName: 'Dr. Turing',
      studentCount: 10,
      lecturerCount: 5,
      staffCount: 2,
      courseCount: 8,
    },
    {
      id: 'dept-gst',
      code: 'GST',
      name: 'General Studies',
      faculty: 'General Studies Division',
      finalLevel: 400,
      levels: [100, 200, 300, 400],
      hodId: 'hod-gst',
      hodName: 'Prof. General',
      studentCount: 10,
      lecturerCount: 5,
      staffCount: 2,
      courseCount: 8,
    },
  ];

  describe('1. CourseFormDialog (Single Course Creation & General Course)', () => {
    it('Requirement 4 & 7: Allows a course to be created as a general course via the isGeneral checkbox', async () => {
      const onSubmit = vi.fn().mockResolvedValue(undefined);
      const onOpenChange = vi.fn();

      render(
        <CourseFormDialog
          open={true}
          onOpenChange={onOpenChange}
          departments={mockDepartments}
          onSubmit={onSubmit}
        />,
      );

      // Verify general course checkbox exists and defaults to unchecked
      const generalCheckbox = screen.getByLabelText(/General Institutional Course/i) as HTMLInputElement;
      expect(generalCheckbox).toBeDefined();
      expect(generalCheckbox.checked).toBe(false);

      // Fill in course code and title
      const codeInput = screen.getByPlaceholderText('CSC 305');
      const titleInput = screen.getByPlaceholderText(/Operating Systems Architecture/i);

      fireEvent.change(codeInput, { target: { value: 'GST 102' } });
      fireEvent.change(titleInput, { target: { value: 'Philosophy and Logic' } });

      // Check the General Course checkbox
      fireEvent.click(generalCheckbox);
      expect(generalCheckbox.checked).toBe(true);

      // Submit form
      const submitBtn = screen.getByRole('button', { name: /Create Course/i });
      fireEvent.click(submitBtn);

      await waitFor(() => {
        expect(onSubmit).toHaveBeenCalledTimes(1);
      });

      const submittedCourse = onSubmit.mock.calls[0][0];
      expect(submittedCourse.code).toBe('GST 102');
      expect(submittedCourse.title).toBe('Philosophy and Logic');
      expect(submittedCourse.isGeneral).toBe(true);
      expect(submittedCourse.level).toBe(300);
      expect(submittedCourse.semester).toBe(1);
    });

    it('Creates regular departmental course with isGeneral: false when checkbox is unchecked', async () => {
      const onSubmit = vi.fn().mockResolvedValue(undefined);
      const onOpenChange = vi.fn();

      render(
        <CourseFormDialog
          open={true}
          onOpenChange={onOpenChange}
          departments={mockDepartments}
          onSubmit={onSubmit}
        />,
      );

      const codeInput = screen.getByPlaceholderText('CSC 305');
      const titleInput = screen.getByPlaceholderText(/Operating Systems Architecture/i);

      fireEvent.change(codeInput, { target: { value: 'CSC 201' } });
      fireEvent.change(titleInput, { target: { value: 'Data Structures' } });

      const submitBtn = screen.getByRole('button', { name: /Create Course/i });
      fireEvent.click(submitBtn);

      await waitFor(() => {
        expect(onSubmit).toHaveBeenCalledTimes(1);
      });

      const submittedCourse = onSubmit.mock.calls[0][0];
      expect(submittedCourse.code).toBe('CSC 201');
      expect(submittedCourse.isGeneral).toBe(false);
    });
  });

  describe('2. BulkImportDialog (Courses Pipeline, Level/Semester Mapping, Catalogue Reuse)', () => {
    const existingCourses: Course[] = [
      {
        id: 'crs-csc101',
        code: 'CSC 101',
        title: 'Old Title of CSC 101',
        creditUnits: 3,
        departmentId: 'dept-cs',
        departmentName: 'Computer Science',
        level: 100,
        semester: 1,
        isGeneral: false,
        status: 'active',
        isOfferedInSession: false, // Not offered in session yet!
      },
      {
        id: 'crs-csc201',
        code: 'CSC 201',
        title: 'Data Structures',
        creditUnits: 3,
        departmentId: 'dept-cs',
        departmentName: 'Computer Science',
        level: 200,
        semester: 1,
        isGeneral: false,
        status: 'active',
        isOfferedInSession: true, // Already offered in session with identical 200/1!
      },
    ];

    it('Requirement 1 & 2: Reuses catalogue course without active offering as valid_update and includes level/semester', async () => {
      const onImport = vi.fn().mockResolvedValue({ importedCount: 1, errors: [] });
      const onOpenChange = vi.fn();

      render(
        <BulkImportDialog
          open={true}
          onOpenChange={onOpenChange}
          entityType="course"
          title="Bulk Import Courses"
          description="Upload courses spreadsheet"
          templateFilename="courses.csv"
          sampleCSV=""
          onImport={onImport}
          onSuccess={vi.fn()}
          existingData={{
            departments: mockDepartments,
            courses: existingCourses,
          }}
          userRole="super_admin"
        />,
      );

      // Upload CSV with existing course code CSC 101 (which lacks active offering)
      const csvContent =
        'Course Code,Course Title,Credit Units,Level,Semester,Department Code,General Course\n' +
        'CSC 101,Introduction to Computer Science,3,100,1,CSC,false';

      const file = new File([csvContent], 'courses.csv', { type: 'text/csv' });
      const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
      expect(fileInput).toBeDefined();

      fireEvent.change(fileInput, { target: { files: [file] } });

      // Expect preview table to show Catalogue Update (valid_update)
      await waitFor(() => {
        expect(screen.getByText(/Catalogue Update/i)).toBeDefined();
      });

      // The import button should be active and indicate 1 record to import
      const importBtn = screen.getByRole('button', { name: /Import 1 Valid Record/i }) as HTMLButtonElement;
      expect(importBtn.disabled).toBe(false);
      fireEvent.click(importBtn);

      await waitFor(() => {
        expect(onImport).toHaveBeenCalledTimes(1);
      });

      const importedRecords = onImport.mock.calls[0][0];
      expect(importedRecords).toHaveLength(1);
      expect(importedRecords[0].code).toBe('CSC 101');
      expect(importedRecords[0].title).toBe('Introduction to Computer Science');
      expect(importedRecords[0].level).toBe(100);
      expect(importedRecords[0].semester).toBe(1);
    });

    it('Requirement 1: Rejects rows missing level or semester with clear validation errors', async () => {
      const onImport = vi.fn();
      const onOpenChange = vi.fn();

      render(
        <BulkImportDialog
          open={true}
          onOpenChange={onOpenChange}
          entityType="course"
          title="Bulk Import Courses"
          description="Upload courses spreadsheet"
          templateFilename="courses.csv"
          sampleCSV=""
          onImport={onImport}
          onSuccess={vi.fn()}
          existingData={{
            departments: mockDepartments,
            courses: existingCourses,
          }}
          userRole="super_admin"
        />,
      );

      // Row missing level (col 4 empty)
      const csvContent =
        'Course Code,Course Title,Credit Units,Level,Semester,Department Code,General Course\n' +
        'CSC 305,Operating Systems,3,,1,CSC,false\n';

      const file = new File([csvContent], 'courses_missing_level.csv', { type: 'text/csv' });
      const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;

      fireEvent.change(fileInput, { target: { files: [file] } });

      await waitFor(() => {
        const matches = screen.getAllByText(/Missing Level/i);
        expect(matches.length).toBeGreaterThan(0);
      });
    });

    it('Requirement 4: Detects duplicate offerings in the uploaded file', async () => {
      const onImport = vi.fn();
      const onOpenChange = vi.fn();

      render(
        <BulkImportDialog
          open={true}
          onOpenChange={onOpenChange}
          entityType="course"
          title="Bulk Import Courses"
          description="Upload courses spreadsheet"
          templateFilename="courses.csv"
          sampleCSV=""
          onImport={onImport}
          onSuccess={vi.fn()}
          existingData={{
            departments: mockDepartments,
            courses: existingCourses,
          }}
          userRole="super_admin"
        />,
      );

      // Same code + semester twice
      const csvContent =
        'Course Code,Course Title,Credit Units,Level,Semester,Department Code,General Course\n' +
        'CSC 401,Compilers,3,400,1,CSC,false\n' +
        'CSC 401,Compilers Duplicate,3,400,1,CSC,false\n';

      const file = new File([csvContent], 'duplicate.csv', { type: 'text/csv' });
      const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;

      fireEvent.change(fileInput, { target: { files: [file] } });

      await waitFor(() => {
        expect(screen.getByText(/File Duplicate/i)).toBeDefined();
      });
    });
  });
});
