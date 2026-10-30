/**
 * Deterministic Simulation Fake KeyStore
 * 
 * Provides mock device identity, keys, and pinned server public key.
 */
import type { KeyStorePort } from '../ports/keystore.port';

export class FakeKeyStore implements KeyStorePort {
  constructor(
    private readonly deviceId = '0192a5d4-4a2e-7000-8000-000000000001',
    private readonly devicePrivateKey = 'mock-device-private-key',
    private readonly devicePublicKey = 'mock-device-public-key',
    private readonly serverPinnedPublicKey = 'mock-server-public-key'
  ) {}

  async getDeviceId(): Promise<string> {
    return this.deviceId;
  }

  async getDevicePrivateKey(): Promise<string> {
    return this.devicePrivateKey;
  }

  async getDevicePublicKey(): Promise<string> {
    return this.devicePublicKey;
  }

  async getServerPinnedPublicKey(): Promise<string> {
    return this.serverPinnedPublicKey;
  }
}

