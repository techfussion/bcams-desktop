/**
 * Deterministic Simulation Fake KeyStore
 * 
 * Provides mock device identity, keys, and pinned server public key.
 */
import type { KeyStorePort } from '../ports/keystore.port.js';
import { sha256Pure } from './fake-crypto.js';

export class FakeKeyStore implements KeyStorePort {
  constructor(
    private readonly deviceId = '0192a5d4-4a2e-7000-8000-000000000001',
    private readonly devicePrivateKey = 'mock-device-private-key',
    private readonly devicePublicKey = 'mock-device-public-key',
    private serverPinnedPublicKey = 'mock-server-public-key'
  ) {}

  async getDeviceId(): Promise<string> {
    return this.deviceId;
  }

  async getDevicePublicKey(): Promise<string> {
    return this.devicePublicKey;
  }

  async sign(canonicalPayload: string): Promise<string> {
    const hash = sha256Pure(canonicalPayload + '::' + this.devicePrivateKey);
    return `MEYCIQ${hash.substring(0, 32)}Ah${hash.substring(32, 64)}==`;
  }

  async getServerPinnedPublicKey(): Promise<string> {
    return this.serverPinnedPublicKey;
  }

  async updateServerPinnedPublicKey(newKey: string): Promise<void> {
    this.serverPinnedPublicKey = newKey;
  }
}

