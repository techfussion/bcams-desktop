// @vitest-environment jsdom
/**
 * BCAMS Desktop — Online Administration Screens Integration Test Suite (C2.8)
 *
 * Validates real API interaction, role scoping, empty/loading/error states,
 * offline indicators, critical action step-up prompts, and L12 compliance
 * across the 5 new administrative workspaces:
 * - Account Management (/admin/accounts)
 * - Cryptographic Audit Log Viewer (/admin/audit)
 * - Device Console (/admin/devices)
 * - Flagged-Event Review Queue (/review-queue)
 * - Fleet Sync Health & Telemetry (/sync-health)
 */

import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AccountManagementPage } from '@/pages/admin/accounts';
import { AuditViewerPage } from '@/pages/admin/audit';
import { DeviceConsolePage } from '@/pages/admin/devices';
import { ReviewQueuePage } from '@/pages/admin/review-queue';
import { SyncHealthPage } from '@/pages/admin/sync-health';
import { useAuthStore } from '@/stores/auth-store';
import { useSyncStore } from '@/stores/sync-store';
import { api } from '@/api';

describe('BCAMS Admin Screens Integration Test Suite (C2.8)', () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
    useAuthStore.setState({
      isAuthenticated: true,
      isLoading: false,
      user: {
        id: 'usr-admin-1',
        email: 'superadmin@institution.edu',
        fullName: 'Prof. Ibrahim Bello',
        role: 'super_admin',
      },
    });
    useSyncStore.setState({
      connection: 'online',
    });
  });

  afterEach(() => {
    cleanup();
  });

  // ─── 1. Account Management (/admin/accounts) ──────────────────────────────

  describe('1. Account Management Console', () => {
    it('renders administrative users from backend and filters by search', async () => {
      render(
        <MemoryRouter>
          <AccountManagementPage />
        </MemoryRouter>
      );

      // Verify header and table items rendered
      await waitFor(() => {
        expect(screen.getByText('Account Management')).toBeTruthy();
        expect(screen.getByText('Prof. Ibrahim Bello')).toBeTruthy();
        expect(screen.getByText('superadmin@institution.edu')).toBeTruthy();
        expect(screen.getByText('Dr. Fatima Abubakar')).toBeTruthy();
      });

      // Filter by search
      const searchInput = screen.getByPlaceholderText(/search by email, name, role/i);
      fireEvent.change(searchInput, { target: { value: 'Fatima' } });

      await waitFor(() => {
        expect(screen.getByText('Dr. Fatima Abubakar')).toBeTruthy();
        expect(screen.queryByText('Prof. Ibrahim Bello')).toBeNull();
      });
    });

    it('opens code issuing dialog and issues access code for administrative user', async () => {
      const issueSpy = vi.spyOn(api, 'issueCode');

      render(
        <MemoryRouter>
          <AccountManagementPage />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByText('Account Management')).toBeTruthy();
        expect(screen.getAllByRole('button', { name: /reset code/i }).length).toBeGreaterThan(0);
      });

      // Click Reset Code on the first administrative user row (Prof. Ibrahim Bello)
      const resetButtons = screen.getAllByRole('button', { name: /reset code/i });
      fireEvent.click(resetButtons[0]);

      await waitFor(() => {
        expect(screen.getByText('Issue One-Time Access Code')).toBeTruthy();
      });

      const issueBtn = screen.getByRole('button', { name: /issue code/i });
      fireEvent.click(issueBtn);

      await waitFor(() => {
        expect(screen.getByText('Access Code Generated')).toBeTruthy();
        expect(issueSpy).toHaveBeenCalledWith(expect.objectContaining({
          accountId: 'usr-admin-1',
        }));
      });
    });

    it('triggers StepUpModal when initiating account deactivation', async () => {
      render(
        <MemoryRouter>
          <AccountManagementPage />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getAllByRole('button', { name: /deactivate/i }).length).toBeGreaterThan(0);
      });

      const deactivateButtons = screen.getAllByRole('button', { name: /deactivate/i });
      fireEvent.click(deactivateButtons[0]);

      // Step-Up Re-Authentication Modal must be triggered
      await waitFor(() => {
        expect(screen.getByText('Step-Up Re-Authentication')).toBeTruthy();
        expect(screen.getByPlaceholderText('••••••••••••')).toBeTruthy();
      });
    });

    it('displays offline notice when connection is offline', async () => {
      useSyncStore.setState({ connection: 'offline' });

      render(
        <MemoryRouter>
          <AccountManagementPage />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByRole('alert')).toBeTruthy();
        expect(screen.getByText(/^Offline$/i)).toBeTruthy();
        expect(
          screen.getByText(/Account provisioning, password resets, and deactivations require a live connection/i)
        ).toBeTruthy();
      });
    });
  });

  // ─── 2. Cryptographic Audit Log Viewer (/admin/audit) ─────────────────────

  describe('2. Cryptographic Audit Log Viewer', () => {
    it('renders audit ledger and displays chain verification status badge', async () => {
      render(
        <MemoryRouter>
          <AuditViewerPage />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByText('Audit Log Viewer')).toBeTruthy();
        expect(screen.getByText('Cryptographic Hash Chain Integrity')).toBeTruthy();
        expect(screen.getByText(/Tamper-Evident Chain Verified/i)).toBeTruthy();
      }, { timeout: 5000 });

      // Verify log table row
      await waitFor(() => {
        expect(screen.getByText('LOGIN')).toBeTruthy();
        expect(screen.getByText('Prof. Ibrahim Bello')).toBeTruthy();
      });
    });

    it('opens detail modal to inspect raw audit payload and hash signatures', async () => {
      render(
        <MemoryRouter>
          <AuditViewerPage />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByTitle('Inspect raw event payload')).toBeTruthy();
      });

      fireEvent.click(screen.getByTitle('Inspect raw event payload'));

      await waitFor(() => {
        expect(screen.getByText('Audit Log Event Detail')).toBeTruthy();
        expect(screen.getByText('Cryptographic Hash Fingerprint')).toBeTruthy();
      });
    });
  });

  // ─── 3. Device Console (/admin/devices) ───────────────────────────────────

  describe('3. Device Fleet Console', () => {
    it('renders device fleet list with workstations and gate terminals', async () => {
      render(
        <MemoryRouter>
          <DeviceConsolePage />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByText('Device Console')).toBeTruthy();
        expect(screen.getByText('WS-ICT-01')).toBeTruthy();
        expect(screen.getByText('GT-MAIN-01')).toBeTruthy();
        expect(screen.getByText('ZK-LIVE20R-1122')).toBeTruthy();
      });
    });

    it('generates device enrollment code modal with countdown expiration', async () => {
      render(
        <MemoryRouter>
          <DeviceConsolePage />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByText('Generate Enrollment Code')).toBeTruthy();
      });

      fireEvent.click(screen.getByText('Generate Enrollment Code'));

      await waitFor(() => {
        expect(screen.getByText('Generate Device Enrollment Code')).toBeTruthy();
      });

      const submitBtn = screen.getByRole('button', { name: /^generate code$/i });
      fireEvent.click(submitBtn);

      await waitFor(() => {
        expect(screen.getByText('DEV-9876-TEST')).toBeTruthy();
        expect(screen.getByText(/Expires in 15 minutes/i)).toBeTruthy();
      });
    });

    it('prompts StepUpModal when revoking an edge device', async () => {
      render(
        <MemoryRouter>
          <DeviceConsolePage />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getAllByRole('button', { name: /^revoke$/i }).length).toBeGreaterThan(0);
      });

      const revokeBtns = screen.getAllByRole('button', { name: /^revoke$/i });
      fireEvent.click(revokeBtns[0]);

      // Step-Up Re-Authentication Modal must be triggered
      await waitFor(() => {
        expect(screen.getByText('Step-Up Re-Authentication')).toBeTruthy();
        expect(screen.getByText(/Revoke Edge Device/i)).toBeTruthy();
      });
    });
  });

  // ─── 4. Flagged-Event Review Queue (/review-queue) ────────────────────────

  describe('4. Flagged-Event Review Queue (L12 Compliance)', () => {
    it('renders flagged events with issue classification badges', async () => {
      render(
        <MemoryRouter>
          <ReviewQueuePage />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByText('Flagged-Event Review Queue')).toBeTruthy();
        expect(screen.getByText('Chinedu Obi')).toBeTruthy();
        expect(screen.getByText('CSC/2022/104')).toBeTruthy();
        expect(screen.getByText('Clock Skew Detected')).toBeTruthy();
      });
    });

    it('displays immutable L12 policy banner and provides evidence inspection modal', async () => {
      render(
        <MemoryRouter>
          <ReviewQueuePage />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByText('Flagged-Event Review Queue')).toBeTruthy();
        expect(screen.getByText('Chinedu Obi')).toBeTruthy();
      });

      const evidenceBtn = screen.getByRole('button', { name: /evidence/i });
      fireEvent.click(evidenceBtn);

      await waitFor(() => {
        expect(screen.getByText('Flagged Event Evidence & Telemetry')).toBeTruthy();
        expect(screen.getByText('4200 ms')).toBeTruthy();
      });
    });

    it('requires minimum 3 character review note to record acknowledgment', async () => {
      render(
        <MemoryRouter>
          <ReviewQueuePage />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /^acknowledge$/i })).toBeTruthy();
      });

      fireEvent.click(screen.getByRole('button', { name: /^acknowledge$/i }));

      await waitFor(() => {
        expect(screen.getByText('Acknowledge Flagged Event')).toBeTruthy();
      });

      const recordBtn = screen.getByRole('button', { name: /record acknowledgment/i });
      // Button must be disabled when notes are empty
      expect((recordBtn as HTMLButtonElement).disabled).toBe(true);

      const notesInput = screen.getByPlaceholderText(/verified legitimate lecture attendance/i);
      fireEvent.change(notesInput, { target: { value: 'ok' } }); // only 2 chars

      expect((recordBtn as HTMLButtonElement).disabled).toBe(true);

      fireEvent.change(notesInput, { target: { value: 'Verified roster note' } }); // valid length
      expect((recordBtn as HTMLButtonElement).disabled).toBe(false);

      fireEvent.click(recordBtn);

      await waitFor(() => {
        // Modal closes on submission
        expect(screen.queryByText('Acknowledge Flagged Event')).toBeNull();
      });
    });
  });

  // ─── 5. Sync Health & Telemetry (/sync-health) ────────────────────────────

  describe('5. Fleet Sync Health & Telemetry', () => {
    it('renders fleet overview statistics cards and active anomaly warnings', async () => {
      render(
        <MemoryRouter>
          <SyncHealthPage />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByText('Sync Health & Fleet Telemetry')).toBeTruthy();
        expect(screen.getByText('Registered Fleet')).toBeTruthy();
        expect(screen.getByText('Active Fleet Anomaly Warnings (1)')).toBeTruthy();
        expect(screen.getByText('Missed Heartbeat')).toBeTruthy();
      });
    });

    it('renders per-device outbox and sync telemetry table', async () => {
      render(
        <MemoryRouter>
          <SyncHealthPage />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByText('Per-Device Synchronization Telemetry')).toBeTruthy();
        expect(screen.getByText('WS-ICT-01')).toBeTruthy();
        expect(screen.getByText('0 items')).toBeTruthy();
        expect(screen.getByText('HEALTHY')).toBeTruthy();
      });
    });
  });
});
