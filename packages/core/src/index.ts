/**
 * @bcams/core — Framework-Agnostic Core Engine
 * 
 * Satisfies Locked Decision L13:
 * Framework-agnostic client engine shared between desktop and future mobile app.
 * All environment-specific interactions (storage, clock, crypto, keystore, network, scanner)
 * are mediated strictly via Port interfaces.
 */

export * from './ports/index.js';
export * from './canonical/index.js';
export * from './events/index.js';
export * from './clock/index.js';
export * from './outbox/index.js';
export * from './sync/index.js';
export * from './lease/index.js';
export * from './conflict/index.js';
export * from './harness/index.js';

