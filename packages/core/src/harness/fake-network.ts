/**
 * Deterministic Simulation Fake Network
 * 
 * Simulates real-world network anomalies: offline disconnection, drops,
 * delays, duplicates, reordering, and partial server batch failures.
 */
import type { NetworkPort, NetworkRequest, NetworkResponse } from '../ports/network.port.js';

export interface PartialFailurePolicy {
  rejectEventIds?: Set<string>;
  quarantineEventIds?: Set<string>;
  dropNextResponse?: boolean;
}

export type RouteHandler = (
  req: NetworkRequest
) => Promise<NetworkResponse> | NetworkResponse;

export class FakeNetwork implements NetworkPort {
  private online = true;
  private dropRate = 0; // 0.0 to 1.0
  private dropSeed = 42;
  private latencyMs = 0;
  private duplicateCounter = 0;
  private partialFailurePolicy: PartialFailurePolicy | null = null;

  public requestHistory: NetworkRequest[] = [];
  public responseHistory: NetworkResponse[] = [];
  private routes = new Map<string, RouteHandler>();

  goOffline(): void {
    this.online = false;
  }

  goOnline(): void {
    this.online = true;
  }

  isOnline(): boolean {
    return this.online;
  }

  setDropRate(rate: number): void {
    this.dropRate = Math.max(0, Math.min(1, rate));
  }

  setLatency(ms: number): void {
    this.latencyMs = ms;
  }

  setDuplicateNextRequest(): void {
    this.duplicateCounter = 1;
  }

  setPartialFailurePolicy(policy: PartialFailurePolicy | null): void {
    this.partialFailurePolicy = policy;
  }

  registerRoute(urlPath: string, handler: RouteHandler): void {
    this.routes.set(urlPath, handler);
  }

  async send<T = any>(request: NetworkRequest): Promise<NetworkResponse<T>> {
    this.requestHistory.push(JSON.parse(JSON.stringify(request)));

    // 1. Offline check
    if (!this.online) {
      throw new Error('Network offline (ENETUNREACH)');
    }

    // 2. Simulated Latency
    if (this.latencyMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.latencyMs));
    }

    // 3. Drop Simulation (using deterministic PRNG, avoiding Math.random in core)
    this.dropSeed = (this.dropSeed * 9301 + 49297) % 233280;
    if (this.dropRate > 0 && (this.dropSeed / 233280) < this.dropRate) {
      throw new Error('Network packet dropped (ETIMEDOUT)');
    }

    // 4. Duplicate Check
    if (this.duplicateCounter > 0) {
      this.duplicateCounter--;
      // Push copy to requestHistory
      this.requestHistory.push(JSON.parse(JSON.stringify(request)));
    }

    // 5. Partial Failure Policy: Drop response after server processed request
    if (this.partialFailurePolicy?.dropNextResponse) {
      this.partialFailurePolicy.dropNextResponse = false;
      throw new Error('Connection closed before response received (ECONNRESET)');
    }

    // 6. Find Route Handler
    for (const [pattern, handler] of this.routes.entries()) {
      if (request.url.includes(pattern)) {
        const response = await handler(request);

        // Apply partial failure mutations to sync batch results if requested
        if (
          this.partialFailurePolicy &&
          request.url.includes('/sync/events') &&
          response.data?.results &&
          Array.isArray(response.data.results)
        ) {
          const { rejectEventIds, quarantineEventIds } = this.partialFailurePolicy;
          response.data.results = response.data.results.map((r: any) => {
            if (rejectEventIds?.has(r.id)) {
              return { id: r.id, status: 'rejected', reasons: ['Simulated domain rejection'] };
            }
            if (quarantineEventIds?.has(r.id)) {
              return { id: r.id, status: 'quarantined', reasons: ['Simulated sequence gap'] };
            }
            return r;
          });
        }

        this.responseHistory.push(response);
        return response as NetworkResponse<T>;
      }
    }

    // Default 404 response
    const notFound: NetworkResponse = {
      status: 404,
      data: { error: `No route registered for: ${request.url}` },
    };
    this.responseHistory.push(notFound);
    return notFound as NetworkResponse<T>;
  }

  clearHistory(): void {
    this.requestHistory = [];
    this.responseHistory = [];
  }
}

