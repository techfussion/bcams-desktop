export const APP_CUSTOM_SCHEME: string;
export const TRUSTED_APP_ORIGINS: Set<string>;
export const ALLOWED_EXTERNAL_DOMAINS: Set<string>;
export const WEB_PREFERENCES: {
  preload: string;
  contextIsolation: boolean;
  nodeIntegration: boolean;
  sandbox: boolean;
  webSecurity: boolean;
  allowRunningInsecureContent: boolean;
  [key: string]: any;
};
export function getWebPreferences(options?: { isPackaged?: boolean }): {
  preload: string;
  contextIsolation: boolean;
  nodeIntegration: boolean;
  sandbox: boolean;
  webSecurity: boolean;
  allowRunningInsecureContent: boolean;
  devTools: boolean;
  [key: string]: any;
};
export const CSP_POLICY: string;
export function getCspPolicy(options?: { isPackaged?: boolean; apiUrl?: string }): string;
export const AUTHORITATIVE_FUSES: {
  runAsNode: boolean;
  enableCookieEncryption: boolean;
  enableNodeOptionsEnvironmentVariable: boolean;
  enableNodeCliInspectArguments: boolean;
  enableEmbeddedAsarIntegrityValidation: boolean;
  onlyLoadAppFromAsar: boolean;
  grantFileProtocolExtraPrivileges: boolean;
};
export const ELECTRON_FUSES_CONFIG: typeof AUTHORITATIVE_FUSES;
export const ALLOWED_IPC_CHANNELS: Set<string>;
export const CHANNEL_CLASSES: {
  readonly PUBLIC: 'public';
  readonly USER: 'user';
  readonly DEVICE_CAPABILITY: 'device-capability';
};
export const IPC_CHANNEL_CLASSES: Record<string, 'public' | 'user' | 'device-capability'>;
export function getChannelClass(channel: string): 'public' | 'user' | 'device-capability' | null;
export function assertAllChannelsClassified(channels?: Iterable<string>): void;
export const IPC_SCHEMAS: Record<string, any>;
export const NO_PAYLOAD_SCHEMA: { validate: (args: any[]) => { valid: boolean; data?: any; error?: string } };
export function validateIpcSender(senderUrl: string | null | undefined): boolean;
export function validateIpcPayload(
  channel: string,
  args?: any[]
): { valid: boolean; data?: any; error?: string };
export function isNavigationAllowed(url: string | null | undefined): boolean;
export function shouldAllowWindowOpen(url: string | null | undefined): boolean;
export function resolveAppAssetPath(
  requestUrl: string | null | undefined,
  distDir: string | null | undefined
): string | null;
