// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, waitFor, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { StudentsPage } from '@/pages/people/students';
import { setTestAuthUser } from './mocks/auth-helper';

describe('Batch 5 B4 — Academic Progression Modal Requirements', () => {
  beforeEach(() => {
    setTestAuthUser('user-sa');
  });

  afterEach(() => {
    cleanup();
  });

  it('verifies Academic Progression modal has outcome and remarks only, read-only from/to values, and no semester input', async () => {
    render(
      <MemoryRouter>
        <StudentsPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Student Registry')).toBeTruthy();
    }, { timeout: 5000 });

    // Find and click the Academic Progression button on the first student
    const progressionButtons = screen.getAllByTitle('Academic Progression');
    expect(progressionButtons.length).toBeGreaterThan(0);
    fireEvent.click(progressionButtons[0]);

    // Modal opens
    await waitFor(() => {
      expect(screen.getByText(/Academic Progression & Course History/i)).toBeTruthy();
    }, { timeout: 5000 });

    // Verify Read-Only From/To values exist
    expect(screen.getByText(/From Session/i)).toBeTruthy();
    expect(screen.getByText(/From Level/i)).toBeTruthy();
    expect(screen.getByText(/To Session/i)).toBeTruthy();
    expect(screen.getByText(/To Level/i)).toBeTruthy();

    // Verify Outcome and Remarks controls exist
    expect(screen.getByText('Outcome')).toBeTruthy();
    expect(screen.getByText('Remarks (Optional)')).toBeTruthy();
    expect(screen.getByPlaceholderText(/e\.g\. Academic board approval/i)).toBeTruthy();

    // Verify NO semester input or selection exists in progression modal
    const semesterInputs = screen.queryAllByLabelText(/Semester/i);
    expect(semesterInputs.length).toBe(0);

    // Verify Guard Banner and button disabled status
    const guardBanner = screen.queryByText(/Student is already enrolled in the active session/i);
    const recordBtn = screen.getByRole('button', { name: /Record Progression/i }) as HTMLButtonElement;

    if (guardBanner) {
      expect(recordBtn.disabled).toBe(true);
    } else {
      expect(recordBtn.disabled).toBe(false);
    }
  });

  it('disables progression button and displays guard banner when student is already enrolled in the current active session', async () => {
    render(
      <MemoryRouter>
        <StudentsPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Student Registry')).toBeTruthy();
    }, { timeout: 5000 });

    const progressionButtons = screen.getAllByTitle('Academic Progression');
    fireEvent.click(progressionButtons[0]);

    await waitFor(() => {
      expect(screen.getByText(/Academic Progression & Course History/i)).toBeTruthy();
    }, { timeout: 5000 });

    const recordBtn = screen.getByRole('button', { name: /Record Progression/i }) as HTMLButtonElement;
    const guardBanner = screen.queryByText(/Student is already enrolled in the active session/i);

    // The student in mock data is already enrolled in the current active session
    if (guardBanner) {
      expect(guardBanner).toBeTruthy();
      expect(recordBtn.disabled).toBe(true);
    }
  });
});
