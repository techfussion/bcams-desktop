/**
 * Versioned Policy Cache
 * 
 * Manages institutional and departmental attendance policies with monotonic versions.
 */
import type { StoragePort } from '../ports/storage.port.js';

export interface PolicyRecord {
  id: string;
  type: string; // e.g. 'INSTITUTION_SETTINGS', 'ATTENDANCE_RULES'
  version: number;
  config: Record<string, any>;
  updatedAt: string;
}

export const POLICIES_TABLE = 'policies';

export class PolicyCache {
  constructor(private readonly storage: StoragePort) {}

  async storePolicy(policy: PolicyRecord): Promise<void> {
    await this.storage.put(POLICIES_TABLE, policy.type, policy);
  }

  async getPolicy(type: string): Promise<PolicyRecord | null> {
    return this.storage.get<PolicyRecord>(POLICIES_TABLE, type);
  }

  async getPolicyVersion(type: string): Promise<number> {
    const policy = await this.getPolicy(type);
    return policy ? policy.version : 0;
  }

  async listAll(): Promise<PolicyRecord[]> {
    return this.storage.list<PolicyRecord>(POLICIES_TABLE);
  }
}

