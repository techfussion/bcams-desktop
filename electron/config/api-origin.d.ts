export interface ResolveApiOriginOptions {
  isPackaged?: boolean;
  configPath?: string;
  envUrl?: string;
  buildTimeConstant?: string;
}

export const DEFAULT_DEV_API_ORIGIN: string;
export function normalizeApiOrigin(rawUrl: string, isPackaged: boolean): string | null;
export function resolveApiOrigin(options?: ResolveApiOriginOptions): string | null;
export function getMachineProvisionedConfigPath(): string;
