/**
 * @vitest-environment jsdom
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { SessionsProgressionTab } from '@/pages/academic/academia/sessions-progression-tab';
import { StudentsPage } from '@/pages/people/students';
import { api } from '@/api';
import { setTestAuthUser } from './mocks/auth-helper';
import type { AcademicSession } from '@/types';

describe('Batch 8 Part C — Progression Removal, Duplicate Wording & Impact Preview Fix', () => {
  beforeEach(() => {
    setTestAuthUser('user-sa');
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('C4: renders exact previousLevel -> newLevel for a promoted student and previousLevel -> Graduated for a graduating student without undefinedL', async () => {
    const mockSessions: AcademicSession[] = [
      {
        id: 'sess-cur',
        name: '2025/2026',
        startDate: '2025-09-01T00:00:00.000Z',
        endDate: '2026-07-31T00:00:00.000Z',
        isCurrent: true,
      },
      {
        id: 'sess-next',
        name: '2026/2027',
        startDate: '2026-09-01T00:00:00.000Z',
        endDate: '2027-07-31T00:00:00.000Z',
        isCurrent: false,
      },
    ];

    // Simulate exact backend API payload shape (previousLevel / newLevel only, no currentLevel / targetLevel)
    const previewSpy = vi.spyOn(api, 'previewBulkProgression').mockResolvedValue({
      fromSessionId: 'sess-cur',
      fromSessionName: '2025/2026',
      toSessionId: 'sess-next',
      toSessionName: '2026/2027',
      totalEvaluated: 2,
      eligibleCount: 2,
      advancingCount: 1,
      graduatingCount: 1,
      alreadyEnrolledCount: 0,
      alreadyProgressedCount: 0,
      excludedCount: 0,
      students: [
        {
          studentId: 'stu-promoted',
          personId: 'per-1',
          matricNumber: 'CSC/2024/001',
          fullName: 'Ada Promoted',
          previousLevel: 200,
          newLevel: 300,
          previousStatus: 'ACTIVE',
          newStatus: 'ACTIVE',
          action: 'PROGRESSED',
        } as any,
        {
          studentId: 'stu-graduating',
          personId: 'per-2',
          matricNumber: 'CSC/2021/002',
          fullName: 'Bola Graduating',
          previousLevel: 400,
          newLevel: 400,
          previousStatus: 'ACTIVE',
          newStatus: 'GRADUATED',
          action: 'GRADUATED',
        } as any,
      ],
    });

    render(
      <MemoryRouter>
        <SessionsProgressionTab
          sessions={mockSessions}
          students={[]}
          onRefresh={vi.fn().mockResolvedValue(undefined)}
        />
      </MemoryRouter>
    );

    fireEvent.click(screen.getByRole('button', { name: /Analyze Progression Impact/i }));

    await waitFor(() => {
      expect(previewSpy).toHaveBeenCalledWith('sess-cur', 'sess-next');
      expect(screen.getByText('Ada Promoted')).toBeTruthy();
      expect(screen.getByText('Bola Graduating')).toBeTruthy();
    });

    expect(screen.getByText('200L')).toBeTruthy();
    expect(screen.getByText('300L')).toBeTruthy();
    expect(screen.getByText('400L')).toBeTruthy();
    expect(screen.getByText('Graduated')).toBeTruthy();
    expect(document.body.textContent).not.toContain('undefinedL');
  });

  it('C1: Student Ledger has no Academic Progression action or modal and client has no createAcademicEnrollment/recordProgression', async () => {
    render(
      <MemoryRouter>
        <StudentsPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Student Registry')).toBeTruthy();
    });

    expect(screen.queryByTitle(/Academic Progression/i)).toBeNull();
    expect(screen.queryByText(/Record Academic Progression/i)).toBeNull();
    expect((api as any).createAcademicEnrollment).toBeUndefined();
    expect((api as any).recordProgression).toBeUndefined();
  });
});

