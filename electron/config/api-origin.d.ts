export interface ResolveApiOriginOptions {
  isPackaged?: boolean;
  configPath?: string;
  envUrl?: string;
  buildTimeConstant?: string;
  userDataPath?: string;
}

export function normalizeApiOrigin(rawUrl: string, isPackaged: boolean): string | null;
export function resolveApiOrigin(options?: ResolveApiOriginOptions): string | null;
export function getMachineProvisionedConfigPath(): string;
