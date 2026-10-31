/**
 * KeyStore Port Interface
 * 
 * Provides hardware/OS-backed identity keys and server pinned certificate/key.
 */

export interface KeyStorePort {
  /** Returns the enrolled unique device UUID */
  getDeviceId(): Promise<string>;

  /** Returns device public key (PEM or JWK format) */
  getDevicePublicKey(): Promise<string>;

  /** Signs a canonical UTF-8 payload using the device's hardware/OS-wrapped private key (sign-only port) */
  sign(canonicalPayload: string): Promise<string>;

  /** Returns pinned central server public key for lease and time-anchor verification */
  getServerPinnedPublicKey(): Promise<string>;

  /** Updates pinned central server public key upon verified dual-signed rotation */
  updateServerPinnedPublicKey?(newKey: string): Promise<void>;
}

