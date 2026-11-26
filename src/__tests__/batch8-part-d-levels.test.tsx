/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DepartmentFormDialog } from '@/components/academic/department-form-dialog';
import { DepartmentsTab } from '@/pages/academic/academia/departments-tab';
import { PersonFormDialog } from '@/components/people/person-form-dialog';
import { CourseFormDialog } from '@/components/academic/course-form-dialog';
import { BulkImportDialog } from '@/components/common/bulk-import-dialog';
import { useAuthStore } from '@/stores/auth-store';
import { api } from '@/api';
import { computeDepartmentLevels, getDepartmentLevels, getScopedAvailableLevels } from '@/lib/department-levels';
import type { Department } from '@/types';

const dept400: Department = {
  id: 'dept-csc-400',
  code: 'CSC',
  name: 'Computer Science',
  faculty: 'Science',
  finalLevel: 400,
  levels: [100, 200, 300, 400],
  studentCount: 0,
  lecturerCount: 0,
  staffCount: 0,
  courseCount: 0,
};

const dept500: Department = {
  id: 'dept-eng-500',
  code: 'ENG',
  name: 'Mechanical Engineering',
  faculty: 'Engineering',
  finalLevel: 500,
  levels: [100, 200, 300, 400, 500],
  studentCount: 0,
  lecturerCount: 0,
  staffCount: 0,
  courseCount: 0,
};

const unconfiguredDept: Department = {
  id: 'dept-unconf',
  code: 'UNC',
  name: 'Unconfigured Dept',
  faculty: 'Science',
  finalLevel: null,
  levels: [],
  studentCount: 0,
  lecturerCount: 0,
  staffCount: 0,
  courseCount: 0,
};

describe('BCAMS Batch 8 Part D2/D3 — Per-Department Levels', () => {
  const openSelect = (trigger: HTMLElement) => {
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
  };

  beforeEach(() => {
    if (typeof Element !== 'undefined') {
      Element.prototype.scrollIntoView = vi.fn();
    }
    if (typeof HTMLElement !== 'undefined') {
      HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
      HTMLElement.prototype.releasePointerCapture = vi.fn();
    }
    useAuthStore.setState({
      user: {
        id: 'sa-001',
        email: 'admin@institution.edu.ng',
        fullName: 'Super Administrator',
        role: 'super_admin',
        isSuperAdmin: true,
      },
      isAuthenticated: true,
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('derives levels 100..finalLevel step 100 via shared helper and returns [] when unconfigured', () => {
    expect(computeDepartmentLevels(400)).toEqual([100, 200, 300, 400]);
    expect(computeDepartmentLevels(500)).toEqual([100, 200, 300, 400, 500]);
    expect(getDepartmentLevels(unconfiguredDept)).toEqual([]);
    expect(getScopedAvailableLevels([dept400, dept500], dept400.id)).toEqual([100, 200, 300, 400]);
    expect(getScopedAvailableLevels([dept400, dept500], dept500.id)).toEqual([100, 200, 300, 400, 500]);
    expect(getScopedAvailableLevels([dept400, dept500], 'all')).toEqual([100, 200, 300, 400, 500]);
  });

  it('requires mandatory finalLevel when creating a department in DepartmentFormDialog', async () => {
    const onSubmit = vi.fn();
    render(
      <DepartmentFormDialog
        open={true}
        onOpenChange={vi.fn()}
        onSubmit={onSubmit}
      />,
    );

    fireEvent.change(screen.getByPlaceholderText('e.g. Software Engineering'), {
      target: { value: 'Biomedical Engineering' },
    });
    fireEvent.change(screen.getByPlaceholderText('e.g. SEN'), {
      target: { value: 'BME' },
    });

    fireEvent.click(screen.getByRole('button', { name: /Create Department/i }));

    await waitFor(() => {
      expect(screen.getByText(/Please select configured levels \/ final level/i)).toBeTruthy();
    });
    expect(onSubmit).not.toHaveBeenCalled();

    openSelect(screen.getByRole('combobox'));
    fireEvent.click(await screen.findByRole('option', { name: /500 Level/i }));
    fireEvent.click(screen.getByRole('button', { name: /Create Department/i }));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          code: 'BME',
          finalLevel: 500,
          levels: [100, 200, 300, 400, 500],
        }),
      );
    });
  });

  it('displays configured levels and explicit unconfigured warning in DepartmentsTab', async () => {
    render(
      <MemoryRouter>
        <DepartmentsTab
          departments={[dept400, dept500, unconfiguredDept]}
          staff={[]}
          onRefresh={vi.fn().mockResolvedValue(undefined)}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText(/Levels: 100L, 200L, 300L, 400L$/i)).toBeTruthy();
    expect(screen.getByText(/Levels: 100L, 200L, 300L, 400L, 500L$/i)).toBeTruthy();
    expect(screen.getByText(/Levels not configured — edit department to set final level/i)).toBeTruthy();
  });

  it('shows department-specific levels in CourseFormDialog (400 vs 500) and warns clearly on unconfigured dept', async () => {
    render(
      <CourseFormDialog
        open={true}
        onOpenChange={vi.fn()}
        departments={[dept400, dept500, unconfiguredDept]}
        onSubmit={vi.fn()}
      />,
    );

    // Default dept400: 100..400 only (no 500 Level option)
    const comboboxes = screen.getAllByRole('combobox');
    openSelect(comboboxes[2]); // Academic Level select
    await waitFor(() => {
      expect(screen.getByRole('option', { name: /400 Level/i })).toBeTruthy();
    });
    expect(screen.queryByRole('option', { name: /500 Level/i })).toBeNull();
    fireEvent.click(screen.getByRole('option', { name: /400 Level/i }));

    // Switch to dept500
    openSelect(screen.getAllByRole('combobox')[0]); // Department select
    fireEvent.click(await screen.findByRole('option', { name: /Mechanical Engineering \(ENG\)/i }));

    openSelect(screen.getAllByRole('combobox')[2]);
    const option500 = await screen.findByRole('option', { name: /500 Level/i });
    expect(option500).toBeTruthy();
    fireEvent.click(option500);

    // Switch to unconfigured dept -> clear warning instead of silent default
    openSelect(screen.getAllByRole('combobox')[0]);
    fireEvent.click(await screen.findByRole('option', { name: /Unconfigured Dept \(UNC\)/i }));
    expect(await screen.findByText(/Selected department has no configured levels/i)).toBeTruthy();
  });

  it('validates student level strictly against selected department in PersonFormDialog and warns when unconfigured', async () => {
    render(
      <PersonFormDialog
        open={true}
        onOpenChange={vi.fn()}
        personType="student"
        departments={[dept400, dept500, unconfiguredDept]}
        onSubmitStudent={vi.fn()}
      />,
    );

    const comboboxes = screen.getAllByRole('combobox');
    // For dept400, 500 Level must not exist
    openSelect(comboboxes[1]);
    await waitFor(() => {
      expect(screen.getByRole('option', { name: /400 Level/i })).toBeTruthy();
    });
    expect(screen.queryByRole('option', { name: /500 Level/i })).toBeNull();
    fireEvent.click(screen.getByRole('option', { name: /400 Level/i }));

    // Switch to dept500, 500 Level exists
    openSelect(screen.getAllByRole('combobox')[0]);
    fireEvent.click(await screen.findByRole('option', { name: /Mechanical Engineering \(ENG\)/i }));
    openSelect(screen.getAllByRole('combobox')[1]);
    const option500 = await screen.findByRole('option', { name: /500 Level/i });
    expect(option500).toBeTruthy();
    fireEvent.click(option500);

    // Switch to unconfigured dept
    openSelect(screen.getAllByRole('combobox')[0]);
    fireEvent.click(await screen.findByRole('option', { name: /Unconfigured Dept \(UNC\)/i }));
    expect(await screen.findByText(/Selected department has no configured levels/i)).toBeTruthy();
  });

  it('rejects 500L in 100..400 department and accepts 500L in 100..500 department during Bulk CSV import', async () => {
    render(
      <BulkImportDialog
        open={true}
        onOpenChange={vi.fn()}
        entityType="student"
        title="Bulk Import Students"
        description="Import students"
        templateFilename="students.csv"
        sampleCSV=""
        onImport={vi.fn()}
        onSuccess={vi.fn()}
        existingData={{ students: [], departments: [dept400, dept500] }}
      />,
    );

    const fileInput = screen.getByTestId('bulk-import-file-input') as HTMLInputElement;
    const csv =
      'Matriculation Number,Full Name,Department Code,Level\n' +
      'CSC/26/001,Alice BadLevel,CSC,500\n' +
      'ENG/26/001,Bob Valid500,ENG,500\n';
    const file = new File([csv], 'two-depts.csv', { type: 'text/csv' });
    fireEvent.change(fileInput, { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByText('Alice BadLevel')).toBeTruthy();
      expect(screen.getByText('Bob Valid500')).toBeTruthy();
      expect(screen.getByText(/Level 500 is not configured for Computer Science/i)).toBeTruthy();
    });
  });

  it('prevents removing a department level while students or offerings still use it via api.updateDepartment', async () => {
    const depts = await api.getDepartments();
    const eng = depts.find((d) => d.id === 'dept-ee');
    expect(eng?.finalLevel).toBe(500);

    // Create a 500-level student in dept-ee
    await api.createStudent({
      matricNumber: 'ENG/26/TEST500',
      fullName: 'Final Year Engineer',
      departmentId: 'dept-ee',
      departmentName: 'Electrical Engineering',
      level: 500,
      currentLevel: 500,
    });

    await expect(
      api.updateDepartment('dept-ee', { finalLevel: 400 }),
    ).rejects.toThrow(/Cannot remove level\(s\) 500/i);
  });
});
