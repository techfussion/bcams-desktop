/**
 * @bcams/core — Framework-Agnostic Core Engine
 * 
 * Satisfies Locked Decision L13:
 * Framework-agnostic client engine shared between desktop and future mobile app.
 * All environment-specific interactions (storage, clock, crypto, keystore, network, scanner)
 * are mediated strictly via Port interfaces.
 */

export * from './ports';
export * from './canonical';
export * from './events';
export * from './clock';
export * from './outbox';
export * from './sync';
export * from './lease';
export * from './conflict';
export * from './harness';

