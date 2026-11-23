/**
 * Shared Type Contract for DevTestAccess
 *
 * Defines explicit profile and prop contracts shared between test mock,
 * empty production stub, and login page.
 *
 * This is a type-only module. All interfaces are erased at build time
 * and introduce zero runtime code into production bundles.
 */

export interface DevTestProfile {
  userId: string;
  username: string;
  password: string;
  role: string;
  name?: string;
  title?: string;
  badge?: string;
  capability?: 'session_capture' | null;
}

export interface DevTestAccessProps {
  onSelectRole: (profile: DevTestProfile) => void;
  loadingRole?: string | null;
  disabled?: boolean;
}

