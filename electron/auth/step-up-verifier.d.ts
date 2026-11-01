export interface VerifyStepUpOptions {
  currentUserId?: string | null;
  jwtSecret?: string | null;
}

export declare function verifyStepUpToken(
  token: string,
  options?: VerifyStepUpOptions,
): { valid: boolean; payload: any };

