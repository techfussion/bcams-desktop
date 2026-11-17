/**
 * BCAMS Desktop — Auth API Response Contracts
 *
 * Explicitly typed contracts matching the backend OpenAPI specifications.
 * Enforces contract alignment across RealApiClient and Mock Service Worker (MSW) handlers.
 */

export interface LoginResponseContract {
  accessToken: string;
  refreshToken?: string;
  mfaRequired: boolean;
  user?: {
    id: string;
    username?: string;
    email?: string;
    role: string;
    person?: any;
    departmentId?: string;
    departmentName?: string;
    staffId?: string;
    staffPersonId?: string;
    isLecturer?: boolean;
    isHOD?: boolean;
  };
}

export interface RefreshTokenResponseContract {
  accessToken: string;
  refreshToken?: string;
  session?: any;
}

export interface StepUpResponseContract {
  stepUpToken: string;
  expiresAt: number;
}

export interface MfaSetupResponseContract {
  secret: string;
  otpauthUrl: string;
  recoveryCodes: string[];
}

export interface MfaConfirmResponseContract {
  message: string;
  accessToken?: string;
  refreshToken?: string;
  user?: any;
}

export interface LogoutResponseContract {
  success: boolean;
  message?: string;
}

export interface ActivationResponseContract {
  success: boolean;
  message: string;
}

export interface PasswordResetResponseContract {
  success: boolean;
  message: string;
}

