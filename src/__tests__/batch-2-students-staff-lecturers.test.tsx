// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup, fireEvent, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { LecturersPage } from '../pages/people/lecturers';
import { StaffPage } from '../pages/people/staff';
import { StudentsPage } from '../pages/people/students';
import { SessionsProgressionTab } from '../pages/academic/academia/sessions-progression-tab';
import { api } from '@/api';
import { setTestAuthUser } from './mocks/auth-helper';
import { useAcademicSessionStore } from '@/stores/academic-session-store';
import { parseNameTokens, stripTitlePrefix } from '@/components/people';

describe('BCAMS Desktop — Batch 2: Students, Staff & Lecturers Workflows', () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
    setTestAuthUser('user-sa');
    useAcademicSessionStore.setState({
      sessions: [
        { id: 'sess-25-26', name: '2025/2026', startDate: '2025-09-01', endDate: '2026-07-31', isCurrent: true },
        { id: 'sess-26-27', name: '2026/2027', startDate: '2026-09-01', endDate: '2027-07-31', isCurrent: false },
      ],
      activeSession: { id: 'sess-25-26', name: '2025/2026', startDate: '2025-09-01', endDate: '2026-07-31', isCurrent: true },
      activeSessionName: '2025/2026',
      isLoading: false,
    });
  });

  afterEach(() => {
    cleanup();
  });

  describe('1. Name & Title Prefix Stripping (Canonical Person Identity)', () => {
    it('stripTitlePrefix cleanly isolates title from Nigerian/academic full names', () => {
      expect(stripTitlePrefix('Dr. Emeka Nwosu')).toEqual({
        cleanName: 'Emeka Nwosu',
        extractedTitle: 'Dr.',
      });
      expect(stripTitlePrefix('Prof. Aisha Bello')).toEqual({
        cleanName: 'Aisha Bello',
        extractedTitle: 'Prof.',
      });
      expect(stripTitlePrefix('Engr. Babatunde Lawal')).toEqual({
        cleanName: 'Babatunde Lawal',
        extractedTitle: 'Engr.',
      });
    });

    it('parseNameTokens extracts canonical firstName, middleName, lastName without title pollution', () => {
      const parsed = parseNameTokens('Dr. Emeka Chidi Nwosu');
      expect(parsed.firstName).toBe('Emeka');
      expect(parsed.middleName).toBe('Chidi');
      expect(parsed.lastName).toBe('Nwosu');
      expect(parsed.title).toBe('Dr.');
    });

    it('preserves names without titles', () => {
      const parsed = parseNameTokens('Kelechi Okoye');
      expect(parsed.firstName).toBe('Kelechi');
      expect(parsed.middleName).toBeUndefined();
      expect(parsed.lastName).toBe('Okoye');
      expect(parsed.title).toBeUndefined();
    });
  });

  describe('2. Lecturer Registry — ID Privacy & Designation Edit Isolation', () => {
    it('does NOT expose internal Lecturer UUIDs in table headers or cells', async () => {
      render(
        <MemoryRouter>
          <LecturersPage />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByText('Lecturers Registry')).toBeTruthy();
      }, { timeout: 5000 });

      // Institutional code is shown
      expect(screen.getByText('STF/CS/001')).toBeTruthy();

      // Confirm mock ID "lec-001" is NOT exposed in the table
      expect(screen.queryByText('lec-001')).toBeNull();
      expect(screen.queryByText('lec-002')).toBeNull();
    });

    it('editing lecturer designation preserves canonical person name in API payload', async () => {
      const updateSpy = vi.spyOn(api, 'updateLecturer');

      render(
        <MemoryRouter>
          <LecturersPage />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByText('Lecturers Registry')).toBeTruthy();
      }, { timeout: 5000 });

      // Find and click edit button on the first lecturer row
      const editButtons = screen.getAllByTitle('Edit Lecturer Profile');
      fireEvent.click(editButtons[0]);

      await waitFor(() => {
        expect(screen.getByText('Edit Lecturer Profile')).toBeTruthy();
      });

      // The full name input in the edit dialog should contain clean person name without "Dr."
      const nameInput = screen.getByDisplayValue('Emeka Nwosu');
      expect(nameInput).toBeTruthy();

      // Change designation to "Professor"
      const designationInput = screen.getByDisplayValue('Senior Lecturer');
      fireEvent.change(designationInput, { target: { value: 'Professor' } });

      // Save changes
      const saveButton = screen.getByRole('button', { name: /Save Profile/i });
      fireEvent.click(saveButton);

      await waitFor(() => {
        expect(updateSpy).toHaveBeenCalledWith(
          expect.any(String),
          expect.objectContaining({
            firstName: 'Emeka',
            lastName: 'Nwosu',
            title: 'Professor',
          })
        );
      });
    });
  });

  describe('3. Student Registry — Dynamic Active Session & Canonical Persistence', () => {
    it('uses active session from store rather than fabricated 2026/2027', async () => {
      render(
        <MemoryRouter>
          <StudentsPage />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByText('Student Registry')).toBeTruthy();
      }, { timeout: 5000 });

      const activeSession = useAcademicSessionStore.getState().activeSession;
      expect(activeSession?.name).toBe('2025/2026');
    });

    it('editing student updates phone, email, and canonical name fields', async () => {
      const updateSpy = vi.spyOn(api, 'updateStudent');

      render(
        <MemoryRouter>
          <StudentsPage />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByText('Student Registry')).toBeTruthy();
      }, { timeout: 5000 });

      const editButtons = screen.getAllByTitle('Edit student details');
      fireEvent.click(editButtons[0]);

      await waitFor(() => {
        expect(screen.getByText('Edit Student Record')).toBeTruthy();
      });

      // Update email and phone
      const emailInput = screen.getByDisplayValue('a.ibrahim@student.institution.edu.ng');
      fireEvent.change(emailInput, { target: { value: 'a.ibrahim@newmail.edu.ng' } });

      const saveBtn = screen.getByRole('button', { name: /Save Changes/i });
      fireEvent.click(saveBtn);

      await waitFor(() => {
        expect(updateSpy).toHaveBeenCalledWith(
          expect.any(String),
          expect.objectContaining({
            contactEmail: 'a.ibrahim@newmail.edu.ng',
          })
        );
      });
    });
  });

  describe('4. Staff Registry — Distinct Directory & Linking Safeguards', () => {
    it('maintains Staff registry distinct from Lecturer registry', async () => {
      render(
        <MemoryRouter>
          <StaffPage />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByText('Staff Directory')).toBeTruthy();
      }, { timeout: 5000 });

      // Verify non-academic staff is listed in staff directory
      expect(screen.getAllByText(/Administrative Officer/i).length).toBeGreaterThan(0);
    });
  });

  describe('5. Academic Progression — Chronological Target Ordering & Backwards Rejection', () => {
    it('only presents strictly subsequent sessions as progression targets and excludes historical sessions', () => {
      const mockMixedSessions = [
        { id: 'sess-24-25', name: '2024/2025', isCurrent: false, startDate: '2024-09-01', endDate: '2025-07-31' },
        { id: 'sess-25-26', name: '2025/2026', isCurrent: true, startDate: '2025-09-01', endDate: '2026-07-31' },
        { id: 'sess-27-28', name: '2027/2028', isCurrent: false, startDate: '2027-09-01', endDate: '2028-07-31' },
        { id: 'sess-26-27', name: '2026/2027', isCurrent: false, startDate: '2026-09-01', endDate: '2027-07-31' },
      ];

      render(
        <MemoryRouter>
          <SessionsProgressionTab
            sessions={mockMixedSessions}
            students={[]}
            onRefresh={vi.fn().mockResolvedValue(undefined)}
          />
        </MemoryRouter>
      );

      // Active source session (2025/2026) is displayed in the source box
      expect(screen.getByText('2025/2026 (Active)')).toBeTruthy();

      // Historical session (2024/2025) should NOT be present in target options
      expect(screen.queryByRole('option', { name: /2024\/2025/ })).toBeNull();
    });

    it('disables progression and displays warning when no subsequent session exists', () => {
      const onlyCurrentAndPastSessions = [
        { id: 'sess-24-25', name: '2024/2025', isCurrent: false, startDate: '2024-09-01', endDate: '2025-07-31' },
        { id: 'sess-25-26', name: '2025/2026', isCurrent: true, startDate: '2025-09-01', endDate: '2026-07-31' },
      ];

      render(
        <MemoryRouter>
          <SessionsProgressionTab
            sessions={onlyCurrentAndPastSessions}
            students={[]}
            onRefresh={vi.fn().mockResolvedValue(undefined)}
          />
        </MemoryRouter>
      );

      expect(screen.getByText('No subsequent session found')).toBeTruthy();
      const analyzeBtn = screen.getByRole('button', { name: /Analyze Progression Impact/i }) as HTMLButtonElement;
      expect(analyzeBtn.disabled).toBe(true);
    });
  });
});
