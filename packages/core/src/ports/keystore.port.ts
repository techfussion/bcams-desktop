/**
 * KeyStore Port Interface
 * 
 * Provides hardware/OS-backed identity keys and server pinned certificate/key.
 */

export interface KeyStorePort {
  /** Returns the enrolled unique device UUID */
  getDeviceId(): Promise<string>;

  /** Returns device private key (PEM or JWK format) */
  getDevicePrivateKey(): Promise<string>;

  /** Returns device public key (PEM or JWK format) */
  getDevicePublicKey(): Promise<string>;

  /** Returns pinned central server public key for lease and time-anchor verification */
  getServerPinnedPublicKey(): Promise<string>;
}

