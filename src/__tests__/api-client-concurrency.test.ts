/**
 * API Client 401 Concurrency & Session Expiry Test Suite (C2.R3 / Item 15)
 *
 * Verifies that:
 * - Concurrent 401 responses trigger exactly one token rotation call
 * - In-flight refresh is shared across all concurrent requests
 * - Upon refresh success, all pending requests retry and resolve
 * - Refresh failure (e.g. reuse detection) causes all pending requests to fail
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { RealApiClient, ApiError } from '../api/client';

describe('RealApiClient 401 Concurrency & Rotation Deduplication (Item 15)', () => {
  let mockRefreshToken: ReturnType<typeof vi.fn>;
  let mockGetAccessToken: ReturnType<typeof vi.fn>;

  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
    mockRefreshToken = vi.fn();
    mockGetAccessToken = vi.fn().mockResolvedValue('initial-access-token');

    (globalThis as any).window = {
      bcamsDesktop: {
        auth: {
          getAccessToken: mockGetAccessToken,
          refreshToken: mockRefreshToken,
          storeTokens: vi.fn(),
        },
      },
    };
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('triggers exactly one refresh call when multiple concurrent requests receive 401', async () => {
    const client = new RealApiClient('http://test-api.local');

    let refreshCount = 0;
    mockRefreshToken.mockImplementation(async () => {
      refreshCount++;
      // Simulate network delay for token rotation
      await new Promise((r) => setTimeout(r, 50));
      mockGetAccessToken.mockResolvedValue('rotated-fresh-token');
      return { accessToken: 'rotated-fresh-token' };
    });

    let fetchCalls = 0;
    // Global fetch mock: First call to /students, /courses, /departments returns 401.
    // Retried calls (with Bearer rotated-fresh-token) return 200 OK.
    globalThis.fetch = vi.fn().mockImplementation(async (url: string, init: any) => {
      fetchCalls++;
      const authHeader = init?.headers?.Authorization;

      if (authHeader === 'Bearer initial-access-token') {
        return {
          ok: false,
          status: 401,
          statusText: 'Unauthorized',
          json: async () => ({ message: 'Token expired', code: 'UNAUTHORIZED' }),
        } as any;
      }

      if (authHeader === 'Bearer rotated-fresh-token') {
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          json: async () => ({ data: `Success for ${url}` }),
        } as any;
      }

      return {
        ok: false,
        status: 500,
        json: async () => ({ message: 'Unexpected auth header' }),
      } as any;
    });

    // Fire 3 concurrent API requests simultaneously
    const results = await Promise.all([
      (client as any).request('/students'),
      (client as any).request('/courses'),
      (client as any).request('/departments'),
    ]);

    // 1. Exactly one refreshToken call was dispatched despite 3 concurrent 401s
    expect(mockRefreshToken).toHaveBeenCalledTimes(1);
    expect(refreshCount).toBe(1);

    // 2. All 3 requests successfully recovered with retried results
    expect(results[0]).toEqual({ data: 'Success for http://test-api.local/students' });
    expect(results[1]).toEqual({ data: 'Success for http://test-api.local/courses' });
    expect(results[2]).toEqual({ data: 'Success for http://test-api.local/departments' });

    // 3. 3 initial 401 calls + 3 retried 200 calls = 6 total fetch calls
    expect(fetchCalls).toBe(6);
  });

  it('forces session failure on all concurrent requests when refresh token fails/reused', async () => {
    const client = new RealApiClient('http://test-api.local');

    mockRefreshToken.mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 30));
      throw new Error('Refresh token revoked due to reuse violation');
    });

    globalThis.fetch = vi.fn().mockImplementation(async () => {
      return {
        ok: false,
        status: 401,
        statusText: 'Unauthorized',
        json: async () => ({ message: 'Access token expired', code: 'UNAUTHORIZED' }),
      } as any;
    });

    // Fire 3 concurrent requests simultaneously
    const promises = [
      (client as any).request('/students'),
      (client as any).request('/courses'),
      (client as any).request('/departments'),
    ];

    const results = await Promise.allSettled(promises);

    // Exactly one refresh attempt occurred
    expect(mockRefreshToken).toHaveBeenCalledTimes(1);

    // All 3 requests rejected with typed ApiError indicating session expired
    for (const res of results) {
      expect(res.status).toBe('rejected');
      if (res.status === 'rejected') {
        expect(res.reason).toBeInstanceOf(ApiError);
        expect((res.reason as ApiError).status).toBe(401);
        expect((res.reason as ApiError).message).toContain('Session expired. Please log in again.');
      }
    }
  });
});
