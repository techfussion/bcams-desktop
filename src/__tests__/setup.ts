/**
 * BCAMS Desktop — Vitest Global Test Setup (C2.4 / L7)
 *
 * Configures Mock Service Worker (MSW) to intercept HTTP requests from RealApiClient
 * during UI integration test runs.
 */

import { setupServer } from 'msw/node';
import { handlers } from './mocks/msw-handlers';
import { beforeAll, afterEach, afterAll } from 'vitest';

export const server = setupServer(...handlers);

beforeAll(() => {
  server.listen({ onUnhandledRequest: 'bypass' });
});

afterEach(() => {
  server.resetHandlers();
});

afterAll(() => {
  server.close();
});

