/**
 * BCAMS Desktop — API Origin & CSP Consistency Suite
 *
 * Asserts:
 * 1. Single source of truth for unpackaged dev origin (defaults to http://localhost:3000).
 * 2. CSP connect-src contains the configured origin and nothing hardcoded beyond it (zero 8000).
 * 3. A changed VITE_API_URL changes CSP connect-src and websocket origin dynamically.
 * 4. Packaged mode without a provisioned origin resolves to null and restricts CSP strictly to 'self'.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { getCspPolicy } from '../../electron/security-config';
import { resolveApiOrigin } from '../../electron/config/api-origin';
import { DEFAULT_DEV_API_ORIGIN } from '../../electron/config/api-origin.constants';
import { getClientApiBaseUrl } from '../api/client';
import { getWebsocketUrl } from '../services/websocket-service';

describe('API Origin & CSP Consistency', () => {
  const originalBcamsUrl = process.env.BCAMS_API_URL;
  const originalViteUrl = process.env.VITE_API_URL;
  const originalWsUrl = process.env.VITE_WS_URL;

  beforeEach(() => {
    delete process.env.BCAMS_API_URL;
    delete process.env.VITE_API_URL;
    delete process.env.VITE_WS_URL;
  });

  afterEach(() => {
    if (originalBcamsUrl !== undefined) process.env.BCAMS_API_URL = originalBcamsUrl;
    else delete process.env.BCAMS_API_URL;

    if (originalViteUrl !== undefined) process.env.VITE_API_URL = originalViteUrl;
    else delete process.env.VITE_API_URL;

    if (originalWsUrl !== undefined) process.env.VITE_WS_URL = originalWsUrl;
    else delete process.env.VITE_WS_URL;
  });

  describe('1. Single Source of Truth & Unpackaged Default', () => {
    it('defaults unpackaged dev origin to http://localhost:3000', () => {
      expect(DEFAULT_DEV_API_ORIGIN).toBe('http://localhost:3000');
      const origin = resolveApiOrigin({ isPackaged: false });
      expect(origin).toBe('http://localhost:3000');
    });

    it('defaults renderer client base URL to http://localhost:3000 when VITE_API_URL is unset', () => {
      expect(getClientApiBaseUrl()).toBe('http://localhost:3000');
    });

    it('defaults websocket URL to ws://localhost:3000/ws/events when unset', () => {
      expect(getWebsocketUrl()).toBe('ws://localhost:3000/ws/events');
    });
  });

  describe('2. CSP connect-src Contains Configured Origin & Nothing Hardcoded Beyond It', () => {
    it('contains default dev origin and Vite HMR but zero hardcoded port 8000', () => {
      const csp = getCspPolicy({ isPackaged: false });
      expect(csp).toContain('http://localhost:3000');
      expect(csp).toContain('ws://localhost:3000');
      expect(csp).toContain('http://localhost:5173');
      expect(csp).toContain('ws://localhost:5173');
      expect(csp).not.toContain('8000');
    });

    it('contains only explicitly passed origin and excludes default dev origin when custom apiUrl is provided', () => {
      const csp = getCspPolicy({ isPackaged: false, apiUrl: 'http://localhost:4000' });
      expect(csp).toContain('http://localhost:4000');
      expect(csp).toContain('ws://localhost:4000');
      expect(csp).not.toContain('http://localhost:3000');
      expect(csp).not.toContain('8000');
    });
  });

  describe('3. Changed VITE_API_URL Changes CSP and WebSocket Origin', () => {
    it('dynamically adapts CSP connect-src when VITE_API_URL is changed', () => {
      process.env.VITE_API_URL = 'http://localhost:5000';
      const csp = getCspPolicy({ isPackaged: false });
      expect(csp).toContain('http://localhost:5000');
      expect(csp).toContain('ws://localhost:5000');
      expect(csp).not.toContain('http://localhost:3000');
      expect(csp).not.toContain('8000');
    });

    it('dynamically adapts WebSocket URL to wss:// when API origin uses HTTPS', () => {
      const wsUrl = getWebsocketUrl('https://api.institution.edu:8443');
      expect(wsUrl).toBe('wss://api.institution.edu:8443/ws/events');
    });

    it('honors explicit VITE_WS_URL override if configured', () => {
      process.env.VITE_WS_URL = 'wss://custom-ws.institution.edu/events';
      expect(getWebsocketUrl()).toBe('wss://custom-ws.institution.edu/events');
    });
  });

  describe('4. Packaged Mode Invariants (Zero Localhost Fallback)', () => {
    it('returns null in packaged mode without provisioned file or constant', () => {
      process.env.VITE_API_URL = 'http://localhost:3000';
      process.env.BCAMS_API_URL = 'http://localhost:3000';
      const origin = resolveApiOrigin({ isPackaged: true });
      expect(origin).toBeNull();
    });

    it('restricts CSP connect-src strictly to self when unpackaged origin is absent in production', () => {
      const prodCsp = getCspPolicy({ isPackaged: true, apiUrl: '' });
      const match = prodCsp.match(/connect-src ([^;]+);/);
      expect(match).not.toBeNull();
      expect(match![1].trim()).toBe("'self'");
      expect(prodCsp).not.toContain('localhost');
      expect(prodCsp).not.toContain('3000');
      expect(prodCsp).not.toContain('8000');
    });
  });
});

