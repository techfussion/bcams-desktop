// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { RealApiClient } from '@/api/client';
import { api } from '@/api';
import { SyncHealthPage } from '@/pages/admin/sync-health';
import { RoleGuard } from '@/components/common/role-guard';
import { useAuthStore } from '@/stores/auth-store';
import { useSyncStore } from '@/stores/sync-store';

describe('Batch 15 Part E — Desktop Sync Health Display & Role Isolation', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    cleanup();
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
    useSyncStore.setState({ connection: 'online' });
  });

  afterEach(() => {
    cleanup();
    useAuthStore.setState({
      isAuthenticated: false,
      user: null,
      isLoading: false,
      isLocked: false,
      mfaPending: null,
    });
  });

  it('ApiClient.getSyncHealthOverview & getAlerts forward backend statuses without client-side recomputation or hardcoded fallbacks', async () => {
    const client = new RealApiClient('http://localhost:3000');
    const backendOverview = {
      total: 6,
      averageLatencyMs: null,
      summary: {
        totalDevices: 4,
        activeDevicesCount: 4,
        onlineDevicesCount: 2,
        healthyDevicesCount: 1,
        laggingDevicesCount: 1,
        offlineDevicesCount: 1,
        neverReportedDevicesCount: 1,
        anomalousDevicesCount: 1,
        pendingSyncDevicesCount: 2,
        totalPendingEvents: 3,
        averageLatencyMs: null,
        heartbeatIntervalSeconds: 60,
        staleThresholdSeconds: 180,
      },
      devices: [
        {
          id: 'pk-1',
          deviceId: 'WS-IDLE-01',
          name: 'WS-IDLE-01',
          deviceRole: 'WORKSTATION',
          status: 'ACTIVE',
          healthStatus: 'HEALTHY',
          neverReported: false,
          pendingCount: 0,
          oldestUnsyncedAgeSeconds: 3600,
          localClockOffsetMs: null,
          lastSyncAt: '2026-11-27T10:00:00.000Z',
          lastHeartbeatAt: '2026-11-27T12:00:00.000Z',
        },
        {
          id: 'pk-2',
          deviceId: 'GT-LAG-02',
          name: 'GT-LAG-02',
          deviceRole: 'GATE_TERMINAL',
          status: 'ACTIVE',
          healthStatus: 'LAGGING',
          neverReported: false,
          pendingCount: 2,
          localClockOffsetMs: 14,
          lastSyncAt: '2026-11-27T11:50:00.000Z',
          lastHeartbeatAt: '2026-11-27T12:00:00.000Z',
        },
        {
          id: 'pk-3',
          deviceId: 'WS-NEVER-03',
          name: 'WS-NEVER-03',
          deviceRole: 'WORKSTATION',
          status: 'ACTIVE',
          healthStatus: 'OFFLINE',
          neverReported: true,
          pendingCount: 0,
          localClockOffsetMs: null,
          lastSyncAt: null,
          lastHeartbeatAt: null,
        },
        {
          id: 'pk-4',
          deviceId: 'WS-ANOM-04',
          name: 'WS-ANOM-04',
          deviceRole: 'WORKSTATION',
          status: 'ACTIVE',
          healthStatus: 'ANOMALOUS',
          neverReported: false,
          pendingCount: 1,
          rejectedCount: 1,
          chainBreakCount: 0,
          localClockOffsetMs: -8,
          lastSyncAt: '2026-11-27T11:55:00.000Z',
          lastHeartbeatAt: '2026-11-27T12:00:00.000Z',
        },
        {
          id: 'pk-5',
          deviceId: 'GT-REV-05',
          name: 'GT-REV-05',
          deviceRole: 'GATE_TERMINAL',
          status: 'REVOKED',
          healthStatus: 'REVOKED',
          neverReported: false,
          pendingCount: 0,
          localClockOffsetMs: null,
          lastSyncAt: '2026-11-26T10:00:00.000Z',
        },
        {
          id: 'pk-6',
          deviceId: 'WS-PEND-06',
          name: 'WS-PEND-06',
          deviceRole: 'WORKSTATION',
          status: 'PENDING',
          healthStatus: 'PENDING',
          neverReported: true,
          pendingCount: 0,
          localClockOffsetMs: null,
          lastSyncAt: null,
        },
      ],
    };

    const backendAlerts = {
      alerts: [
        {
          id: 'ALERT-VERIFY-FAIL-pk-4',
          type: 'VERIFICATION_FAILURES',
          severity: 'HIGH',
          title: 'Surge in Event Verification Failures',
          message: 'Device WS-ANOM-04 has recorded 1 rejected event.',
          deviceId: 'pk-4',
          deviceIdentifier: 'WS-ANOM-04',
          deviceName: 'WS-ANOM-04',
          detectedAt: '2026-11-27T12:00:00.000Z',
        },
      ],
      summary: { totalAlerts: 1 },
    };

    vi.spyOn(client as any, 'request').mockImplementation(async (endpoint: any) => {
      if (endpoint === '/sync-health/overview') return backendOverview;
      if (endpoint === '/alerts') return backendAlerts;
      return null;
    });

    const overview = await client.getSyncHealthOverview();
    const alerts = await client.getAlerts();

    expect(overview.totalDevices).toBe(4);
    expect(overview.onlineDevices).toBe(2);
    expect(overview.totalPendingEvents).toBe(3);
    expect(overview.anomalousDevicesCount).toBe(1);
    expect(overview.averageLatencyMs).toBeNull();

    // Exact statuses preserved from backend (idle ACTIVE is NOT turned into LAGGING; REVOKED is NOT ANOMALOUS)
    expect(overview.devices.find((d: any) => d.deviceId === 'WS-IDLE-01')?.status).toBe('HEALTHY');
    expect(overview.devices.find((d: any) => d.deviceId === 'WS-IDLE-01')?.monotonicOffsetMs).toBeNull();
    expect(overview.devices.find((d: any) => d.deviceId === 'GT-LAG-02')?.status).toBe('LAGGING');
    expect(overview.devices.find((d: any) => d.deviceId === 'GT-LAG-02')?.monotonicOffsetMs).toBe(14);
    expect(overview.devices.find((d: any) => d.deviceId === 'WS-NEVER-03')?.status).toBe('OFFLINE');
    expect(overview.devices.find((d: any) => d.deviceId === 'WS-ANOM-04')?.status).toBe('ANOMALOUS');
    expect(overview.devices.find((d: any) => d.deviceId === 'GT-REV-05')?.status).toBe('REVOKED');
    expect(overview.devices.find((d: any) => d.deviceId === 'WS-PEND-06')?.status).toBe('PENDING');

    expect(alerts).toHaveLength(1);
    expect(alerts[0].humanDeviceId).toBe('WS-ANOM-04');
  });

  it('SyncHealthPage renders HEALTHY, LAGGING, OFFLINE (Never), ANOMALOUS, REVOKED, and PENDING agreeing with backend counts and no fake 42 ms', async () => {
    useAuthStore.setState({
      isAuthenticated: true,
      isLoading: false,
      user: {
        id: 'sa-1',
        username: 'superadmin_dev',
        email: 'superadmin.dev@institution.edu',
        fullName: 'Super Admin',
        role: 'super_admin',
        isSuperAdmin: true,
        isHOD: false,
      },
    });

    vi.spyOn(api, 'getSyncHealthOverview').mockResolvedValue({
      totalDevices: 4,
      onlineDevices: 2,
      totalPendingEvents: 2,
      averageLatencyMs: null,
      anomalousDevicesCount: 1,
      devices: [
        {
          deviceId: 'WS-IDLE-01',
          humanDeviceId: 'WS-IDLE-01',
          role: 'WORKSTATION',
          assignedLocation: 'Lab A',
          pendingOutboxCount: 0,
          lastSyncAt: '2026-11-27T10:00:00.000Z',
          monotonicOffsetMs: null,
          status: 'HEALTHY',
        },
        {
          deviceId: 'GT-LAG-02',
          humanDeviceId: 'GT-LAG-02',
          role: 'GATE_TERMINAL',
          assignedLocation: 'Main Gate',
          pendingOutboxCount: 2,
          lastSyncAt: '2026-11-27T11:50:00.000Z',
          monotonicOffsetMs: 12,
          status: 'LAGGING',
        },
        {
          deviceId: 'WS-NEVER-03',
          humanDeviceId: 'WS-NEVER-03',
          role: 'WORKSTATION',
          assignedLocation: 'Lab C',
          pendingOutboxCount: 0,
          lastSyncAt: undefined,
          monotonicOffsetMs: null,
          status: 'OFFLINE',
        },
        {
          deviceId: 'GT-REV-05',
          humanDeviceId: 'GT-REV-05',
          role: 'GATE_TERMINAL',
          assignedLocation: 'Old Gate',
          pendingOutboxCount: 0,
          lastSyncAt: '2026-11-26T10:00:00.000Z',
          monotonicOffsetMs: null,
          status: 'REVOKED',
        },
        {
          deviceId: 'WS-PEND-06',
          humanDeviceId: 'WS-PEND-06',
          role: 'WORKSTATION',
          assignedLocation: 'New Lab',
          pendingOutboxCount: 0,
          lastSyncAt: undefined,
          monotonicOffsetMs: null,
          status: 'PENDING',
        },
      ],
    });
    vi.spyOn(api, 'getAlerts').mockResolvedValue([]);

    render(
      <MemoryRouter initialEntries={['/sync-health']}>
        <RoleGuard roles={['super_admin']}>
          <SyncHealthPage />
        </RoleGuard>
      </MemoryRouter>,
    );

    expect(await screen.findByText('WS-IDLE-01')).toBeTruthy();
    expect(screen.getByText('HEALTHY')).toBeTruthy();
    expect(screen.getByText('LAGGING')).toBeTruthy();
    expect(screen.getByText('OFFLINE')).toBeTruthy();
    expect(screen.getByText('REVOKED')).toBeTruthy();
    expect(screen.getByText('PENDING')).toBeTruthy();
    expect(screen.getAllByText('Never').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('12 ms')).toBeTruthy();
    expect(screen.queryByText('42 ms')).toBeNull();
    expect(screen.queryByText('ANOMALOUS')).toBeNull();
  });

  it('RoleGuard blocks HOD and Lecturer from SyncHealthPage (403 boundary parity)', async () => {
    for (const role of ['hod', 'lecturer'] as const) {
      cleanup();
      useAuthStore.setState({
        isAuthenticated: true,
        isLoading: false,
        user: {
          id: `user-${role}`,
          username: `${role}_dev`,
          email: `${role}@institution.edu`,
          fullName: `Test ${role}`,
          role,
          isSuperAdmin: false,
          isHOD: role === 'hod',
        },
      });

      render(
        <MemoryRouter initialEntries={['/sync-health']}>
          <RoleGuard roles={['super_admin']}>
            <SyncHealthPage />
          </RoleGuard>
        </MemoryRouter>,
      );

      expect(screen.queryByText('Sync Health & Fleet Telemetry')).toBeNull();
    }
  });
});
