// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, waitFor, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Sidebar } from '@/components/layout/sidebar';
import { CommandPalette } from '@/components/common/command-palette';
import { StudentsPage } from '@/pages/people/students';
import { App } from '@/App';
import { useAuthStore } from '@/stores/auth-store';
import { api } from '@/api';
import { setTestAuthUser } from './mocks/auth-helper';

describe('BCAMS — Academic Enrollment Page Removal & Workflow Preservation', () => {
  beforeEach(async () => {
    // Authenticate as Super Admin
    setTestAuthUser('user-sa');
  });

  afterEach(() => {
    cleanup();
  });

  describe('1. Navigation & Route Removal', () => {
    it('verifies Academic Enrollment is completely absent from Sidebar navigation', () => {
      render(
        <MemoryRouter initialEntries={['/']}>
          <Sidebar />
        </MemoryRouter>
      );

      // Verify other navigation links exist
      expect(screen.getByText('Dashboard')).toBeTruthy();
      expect(screen.getByText('Students')).toBeTruthy();
      expect(screen.getByText('Courses')).toBeTruthy();

      // Verify Academic Enrollment is NOT present in sidebar
      expect(screen.queryByText('Academic Enrollment')).toBeNull();
    });

    it('verifies Academic Enrollment is absent from Command Palette shortcuts', () => {
      render(
        <MemoryRouter initialEntries={['/']}>
          <CommandPalette />
        </MemoryRouter>
      );

      // Verify palette does not contain Academic Enrollment
      expect(screen.queryByText('Academic Enrollment')).toBeNull();
    });

    it('redirects former /academic/enrollment route to /people/students in App router', async () => {
      window.location.hash = '#/academic/enrollment';

      render(<App />);

      // Should land on Student Registry
      await waitFor(() => {
        expect(screen.getByText('Student Registry')).toBeTruthy();
      }, { timeout: 4000 });

      // No Academic Enrollment header or page is rendered
      expect(screen.queryByRole('heading', { name: /^Academic Enrollment$/i })).toBeNull();
    });
  });

  describe('2. Student Registry Individual Progression Removal & Course Enrolment / History Preservation', () => {
    it('removes individual Academic Progression button and modal while preserving Course Enrolment', async () => {
      render(
        <MemoryRouter initialEntries={['/people/students']}>
          <StudentsPage />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByText('Student Registry')).toBeTruthy();
      });

      // Individual Academic Progression action and modal are permanently removed
      expect(screen.queryByTitle(/Academic Progression/)).toBeNull();
      expect(screen.queryByText('Record Academic Progression')).toBeNull();

      // Course Enrolment & Edit actions remain cleanly intact
      expect(screen.getAllByTitle('Course Enrolment').length).toBeGreaterThan(0);
    });

    it('preserves read-only academic enrollment history API methods and underlying domain data', async () => {
      // Retrieve student and check historical academic enrollments
      const students = await api.getStudents();
      expect(students.length).toBeGreaterThan(0);

      const targetStudent = students[0];
      const enrollments = await api.getAcademicEnrollments(targetStudent.id);
      expect(Array.isArray(enrollments)).toBe(true);
      expect((api as any).createAcademicEnrollment).toBeUndefined();
      expect((api as any).recordProgression).toBeUndefined();

      // Domain data integrity
      if (enrollments.length > 0) {
        expect(enrollments[0].studentId).toBe(targetStudent.id);
        expect(enrollments[0].academicSession).toBeTruthy();
        expect(enrollments[0].level).toBeGreaterThan(0);
      }
    });
  });
});
