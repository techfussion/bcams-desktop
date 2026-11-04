/**
 * BCAMS Desktop — API Entry Point (C2.4 / L7)
 *
 * Real OpenAPI-generated HTTP client for production builds.
 * Mocks and test doubles are completely isolated from this production module.
 */

import { RealApiClient, ApiError, ALLOWED_API_HEADERS, type AllowedApiHeader } from './client';
import type { BcamsApi } from './types';

export const api: BcamsApi = new RealApiClient();

export { RealApiClient, ApiError, ALLOWED_API_HEADERS };
export type { BcamsApi, AllowedApiHeader } from './types';
