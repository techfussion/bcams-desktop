import type { NetworkPort, NetworkRequest, NetworkResponse } from '../../packages/core/src/ports/network.port';
import type { DeviceKeyManager } from '../device/device-key-manager';
import type { TokenManager } from '../auth/token-manager';

export interface ElectronNetworkPortOptions {
  getApiBaseUrl: () => string;
  keyManager: DeviceKeyManager;
  tokenManager?: TokenManager | null;
  getDeviceId?: () => Promise<string> | string;
  notifyUi?: (channel: string, payload: any) => void;
  fetchFn?: typeof fetch;
}

export declare class ElectronNetworkPort implements NetworkPort {
  constructor(options: ElectronNetworkPortOptions);
  send<T = any>(request: NetworkRequest): Promise<NetworkResponse<T>>;
}

