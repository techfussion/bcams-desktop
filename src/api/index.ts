/**
 * BCAMS Desktop — API Entry Point (C2.4 / L7)
 *
 * Real OpenAPI-generated HTTP client for production builds.
 * Mocks and test doubles are completely isolated from this production module.
 */

import { RealApiClient, ApiError } from './client';
import type { BcamsApi } from './types';

export const api: BcamsApi = new RealApiClient();

export { RealApiClient, ApiError };
export type { BcamsApi } from './types';
