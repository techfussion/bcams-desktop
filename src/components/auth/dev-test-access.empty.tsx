/**
 * Production Empty Stub for DevTestAccess
 *
 * Replaces dev persona switchers during production builds via Vite build-time alias.
 * Ensures zero mock data or personas are compiled into distribution bundles.
 */

import React from 'react';
import type { DevTestProfile, DevTestAccessProps } from '@/types/dev-test';

export type { DevTestProfile, DevTestAccessProps };

export function DevTestAccess(_props?: DevTestAccessProps): React.ReactElement | null {
  return null;
}

export const TEST_ROLE_PROFILES: DevTestProfile[] = [];
