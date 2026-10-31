import type { KeyStorePort } from '../../packages/core/src/ports/keystore.port';
import type { DeviceKeyManager } from '../device/device-key-manager';

export interface ElectronKeyStorePortOptions {
  deviceKeyManager: DeviceKeyManager;
  getRawDb: () => any;
  defaultServerPinnedPublicKey?: string | null;
}

export declare class ElectronKeyStorePort implements KeyStorePort {
  constructor(options: ElectronKeyStorePortOptions);
  getDeviceId(): Promise<string>;
  getDevicePublicKey(): Promise<string>;
  sign(canonicalPayload: string): Promise<string>;
  getServerPinnedPublicKey(): Promise<string>;
  updateServerPinnedPublicKey(newKey: string): Promise<void>;
}

