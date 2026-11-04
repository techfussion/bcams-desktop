/**
 * BCAMS Desktop — Electron Connectivity & Security Headers Test (Chunk I1c)
 *
 * Verifies:
 * 1. getCspPolicy generates strict CSP headers for dev and packaged origins
 *    containing strictly the configured API origin and nothing broader (no wildcards).
 * 2. dist/index.html and index.html contain no static CSP meta tags.
 * 3. RealApiClient strictly filters and sends only headers present in ALLOWED_API_HEADERS,
 *    matching the backend CORS allowedHeaders specification and omitting X-Client-Platform.
 */

import { describe, it, expect, vi } from 'vitest';
import path from 'node:path';
import fs from 'node:fs';
import { RealApiClient, ALLOWED_API_HEADERS } from '@/api/client';

const { getCspPolicy } = require('../../electron/security-config');

describe('Chunk I1c: Electron Connectivity & Header Allow-list', () => {
  describe('1. CSP Header Policy Generation (getCspPolicy)', () => {
    it('produces strict CSP for local development containing the API origin and dev ports without wildcards', () => {
      const devCsp = getCspPolicy({
        isPackaged: false,
        apiUrl: 'http://localhost:3000',
      });

      // Must enforce connect-src with self and the configured API origin
      expect(devCsp).toContain("default-src 'none'");
      expect(devCsp).toContain("script-src 'self'");
      expect(devCsp).toContain("frame-ancestors 'none'");
      expect(devCsp).toContain("base-uri 'none'");
      expect(devCsp).toContain("form-action 'none'");

      // Connect-src verification
      const match = devCsp.match(/connect-src ([^;]+);/);
      expect(match).not.toBeNull();
      const connectOrigins = match![1].split(' ');

      // Must include exactly 'self', dev server (http/ws 5173), and configured api (http/ws 3000)
      expect(connectOrigins).toContain("'self'");
      expect(connectOrigins).toContain('http://localhost:5173');
      expect(connectOrigins).toContain('ws://localhost:5173');
      expect(connectOrigins).toContain('http://localhost:3000');
      expect(connectOrigins).toContain('ws://localhost:3000');

      // Must NOT contain wildcards or broader ports
      expect(connectOrigins).not.toContain('*');
      expect(connectOrigins).not.toContain('http://localhost:8000');
      expect(connectOrigins).toHaveLength(5);
    });

    it('produces strict CSP for packaged mode containing strictly the configured production API origin', () => {
      const prodCsp = getCspPolicy({
        isPackaged: true,
        apiUrl: 'https://api.institution.edu',
      });

      expect(prodCsp).toContain("default-src 'none'");
      expect(prodCsp).toContain("script-src 'self'");
      expect(prodCsp).toContain("frame-ancestors 'none'");

      const match = prodCsp.match(/connect-src ([^;]+);/);
      expect(match).not.toBeNull();
      const connectOrigins = match![1].split(' ');

      // Must include strictly 'self' and https/wss of configured host
      expect(connectOrigins).toContain("'self'");
      expect(connectOrigins).toContain('https://api.institution.edu');
      expect(connectOrigins).toContain('wss://api.institution.edu');

      // Excludes dev servers, wildcards, and localhost
      expect(connectOrigins).not.toContain('http://localhost:5173');
      expect(connectOrigins).not.toContain('http://localhost:3000');
      expect(connectOrigins).not.toContain('*');
      expect(connectOrigins).toHaveLength(3);
    });

    it('produces offline-safe CSP when no API origin is configured in packaged mode', () => {
      const offlineCsp = getCspPolicy({
        isPackaged: true,
        apiUrl: '',
      });

      const match = offlineCsp.match(/connect-src ([^;]+);/);
      expect(match).not.toBeNull();
      expect(match![1]).toBe("'self'");
    });
  });

  describe('2. Absence of Static CSP Meta Tag in HTML', () => {
    it('verifies source index.html contains no CSP meta tag', () => {
      const indexPath = path.resolve(__dirname, '../../index.html');
      const content = fs.readFileSync(indexPath, 'utf8');

      expect(content).not.toContain('http-equiv="Content-Security-Policy"');
      expect(content).not.toContain('connect-src');
    });

    it('verifies dist/index.html contains no CSP meta tag if dist exists', () => {
      const distIndexPath = path.resolve(__dirname, '../../dist/index.html');
      if (fs.existsSync(distIndexPath)) {
        const content = fs.readFileSync(distIndexPath, 'utf8');
        expect(content).not.toContain('http-equiv="Content-Security-Policy"');
        expect(content).not.toContain('connect-src');
      }
    });
  });

  describe('3. Client Outgoing Headers Allow-List (CORS Parity)', () => {
    const EXPECTED_BACKEND_CORS_HEADERS = [
      'Content-Type',
      'Authorization',
      'X-Request-Id',
      'X-Device-Id',
      'X-Device-Signature',
      'X-Bcams-Signature',
      'X-Bcams-Timestamp',
      'X-Bcams-Nonce',
      'X-Scanner-Serial',
      'X-Bcams-Scanner-Serial',
      'X-Client-Device-Id',
    ];

    it('matches the exact documented backend CORS allowedHeaders list', () => {
      expect(ALLOWED_API_HEADERS).toEqual(EXPECTED_BACKEND_CORS_HEADERS);
      // X-Client-Platform is strictly NOT present
      expect(ALLOWED_API_HEADERS).not.toContain('X-Client-Platform');
      expect(ALLOWED_API_HEADERS).not.toContain('x-client-platform');
    });

    it('sends only allowed headers on standard API requests and drops unlisted headers', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ status: 'ok' }),
        text: async () => JSON.stringify({ status: 'ok' }),
      });
      global.fetch = mockFetch;

      const client = new RealApiClient('http://localhost:3000');

      // Attempt to pass arbitrary custom headers including X-Client-Platform
      await (client as any).request('/test-endpoint', {
        method: 'POST',
        headers: {
          'X-Client-Platform': 'bcams-desktop',
          'X-Custom-Forbidden-Header': 'malicious-data',
          'X-Request-Id': 'req-test-1234',
        },
        body: JSON.stringify({ ping: 'pong' }),
      });

      expect(mockFetch).toHaveBeenCalledTimes(1);
      const [, requestInit] = mockFetch.mock.calls[0];
      const sentHeaders = requestInit.headers;

      // Must contain allowed headers
      expect(sentHeaders['Content-Type']).toBe('application/json');
      expect(sentHeaders['X-Request-Id']).toBe('req-test-1234');

      // Must strictly NOT contain forbidden or unlisted headers
      expect(sentHeaders['X-Client-Platform']).toBeUndefined();
      expect(sentHeaders['x-client-platform']).toBeUndefined();
      expect(sentHeaders['X-Custom-Forbidden-Header']).toBeUndefined();

      // Verify every sent header is in ALLOWED_API_HEADERS
      for (const headerName of Object.keys(sentHeaders)) {
        expect(ALLOWED_API_HEADERS).toContain(headerName);
      }
    });

    it('sends only allowed headers on signed device requests', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ status: 'ok' }),
        text: async () => JSON.stringify({ status: 'ok' }),
      });
      global.fetch = mockFetch;

      // Mock window.bcamsDesktop.device.signRequest
      const mockSignRequest = vi.fn().mockResolvedValue({
        deviceId: 'dev-mock-uuid-999',
        signature: 'MEQCIAz7tY6...DER_SIGNATURE',
      });

      (global as any).window = {
        bcamsDesktop: {
          auth: {
            getAccessToken: vi.fn().mockResolvedValue('jwt-token-xyz'),
          },
          device: {
            signRequest: mockSignRequest,
          },
        },
      };

      const client = new RealApiClient('http://localhost:3000');
      await (client as any).request('/devices/heartbeat', {
        method: 'POST',
        body: JSON.stringify({ status: 'ok' }),
      });

      expect(mockFetch).toHaveBeenCalledTimes(1);
      const [, requestInit] = mockFetch.mock.calls[0];
      const sentHeaders = requestInit.headers;
      const headersMap = new Headers(sentHeaders);

      expect(headersMap.get('Content-Type')).toBe('application/json');
      expect(headersMap.get('Authorization')).toBe('Bearer jwt-token-xyz');
      expect(headersMap.get('X-Device-Id')).toBe('dev-mock-uuid-999');
      expect(headersMap.get('X-Device-Signature')).toBe('MEQCIAz7tY6...DER_SIGNATURE');
      expect(headersMap.get('X-Bcams-Signature')).toBe('MEQCIAz7tY6...DER_SIGNATURE');
      expect(headersMap.get('X-Bcams-Timestamp')).toBeDefined();
      expect(headersMap.get('X-Bcams-Nonce')).toBeDefined();

      // Verify no unallowed headers (like x-device-timestamp or x-client-platform) are sent
      expect(headersMap.get('X-Client-Platform')).toBeNull();
      expect(headersMap.get('x-device-timestamp')).toBeNull();
      expect(headersMap.get('x-device-nonce')).toBeNull();

      const allowedCaseInsensitive = new Set(ALLOWED_API_HEADERS.map((h) => h.toLowerCase()));
      for (const headerName of Object.keys(sentHeaders)) {
        expect(allowedCaseInsensitive).toContain(headerName.toLowerCase());
      }
    });
  });
});
