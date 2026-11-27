// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { server } from './setup';
import { api } from '../api';
import { DeviceConsolePage } from '../pages/admin/devices';
import { formatDateTime } from '../lib/utils';
import { DeviceManager } from '../../electron/device/device-manager';
import { DeviceKeyManager } from '../../electron/device/device-key-manager';

describe('Batch 15 Part A — Heartbeat Ledger & DeviceManager Token Recovery', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('renders formatted timestamp from backend lastHeartbeatAt and Never only when truly missing', async () => {
    const hbIso = '2026-11-27T14:15:00.000Z';
    const expectedText = formatDateTime(hbIso);

    server.use(
      http.get('*/admin/devices', () =>
        HttpResponse.json([
          {
            id: 'dev-hb-1',
            deviceId: 'WS-HB-01',
            deviceRole: 'WORKSTATION',
            status: 'ACTIVE',
            assignedLocation: 'Lab 1',
            appVersion: '1.0.0',
            lastHeartbeatAt: hbIso,
          },
          {
            id: 'dev-hb-2',
            deviceId: 'GT-NEVER-02',
            deviceRole: 'GATE_TERMINAL',
            status: 'PENDING',
            assignedLocation: 'Main Gate',
            appVersion: '1.0.0',
            lastHeartbeatAt: null,
          },
        ]),
      ),
    );

    const mapped = await api.getAdminDevices();
    expect(mapped[0].lastHeartbeat).toBe(hbIso);
    expect(mapped[0].lastHeartbeatAt).toBe(hbIso);
    expect(mapped[1].lastHeartbeat).toBeNull();

    render(<DeviceConsolePage />);

    await waitFor(() => {
      expect(screen.getByText('WS-HB-01')).toBeTruthy();
      expect(screen.getByText(expectedText)).toBeTruthy();
      expect(screen.getByText('GT-NEVER-02')).toBeTruthy();
      expect(screen.getByText('Never')).toBeTruthy();
    });
  });

  it('automatically refreshes expired device token and signs heartbeat requests', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bcams-b15-a-unit-'));
    try {
      const keyMgr = new DeviceKeyManager(path.join(tmpDir, 'device.key'), {
        isAvailable: () => true,
        encrypt: (pt: string) => Buffer.from(pt, 'utf8').toString('hex'),
        decrypt: (ct: string) => Buffer.from(ct, 'hex').toString('utf8'),
      });
      keyMgr.generateAndWrapKeyPair();

      const record: any = {
        device_id: 'dev-uuid-01',
        status: 'ACTIVE',
        device_role: 'GATE_TERMINAL',
        token: 'stale-expired-token',
        token_expires_at: new Date(Date.now() - 60000).toISOString(),
        scanner_serial: null,
        is_wiped: 0,
      };

      const devMgr = new DeviceManager({
        keyManager: keyMgr,
        getRawDb: () => ({
          prepare: () => ({
            get: () => record,
            run: (...args: any[]) => {
              if (args.length >= 4) {
                record.token = args[3];
                record.token_expires_at = args[4];
              }
              return { changes: 1 };
            },
          }),
        }),
        appVersion: '1.0.0',
      });

      const calls: Array<{ url: string; headers: Record<string, string> }> = [];
      server.use(
        http.post('http://127.0.0.1:3999/devices/token', ({ request }) => {
          calls.push({ url: request.url, headers: Object.fromEntries(request.headers.entries()) });
          return HttpResponse.json({
            deviceToken: 'fresh-token-123',
            expiresAt: new Date(Date.now() + 3600000).toISOString(),
            deviceRole: 'GATE_TERMINAL',
            assignedLocation: 'Main Gate',
          });
        }),
        http.post('http://127.0.0.1:3999/devices/heartbeat', ({ request }) => {
          calls.push({ url: request.url, headers: Object.fromEntries(request.headers.entries()) });
          return HttpResponse.json({
            status: 'HEALTHY',
            updateRequired: false,
            minVersion: '1.0.0',
            serverTime: new Date().toISOString(),
            wipe: false,
          });
        }),
      );

      const res = await devMgr.sendHeartbeat('http://127.0.0.1:3999', { pendingEventsCount: 1 });
      expect(res?.status).toBe('HEALTHY');
      expect(calls.some((c) => c.url.endsWith('/devices/token'))).toBe(true);
      const hbCall = calls.find((c) => c.url.endsWith('/devices/heartbeat'));
      expect(hbCall?.headers['authorization']).toBe('Bearer fresh-token-123');
      expect(hbCall?.headers['x-bcams-signature']).toBeTruthy();
      expect(hbCall?.headers['x-device-id']).toBe('dev-uuid-01');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
