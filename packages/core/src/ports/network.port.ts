/**
 * Network Port Interface
 * 
 * Provides HTTP client capabilities without binding to window.fetch,
 * Node http/https, or Axios.
 */

export interface NetworkRequest {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';
  url: string;
  headers?: Record<string, string>;
  body?: any;
  timeoutMs?: number;
}

export interface NetworkResponse<T = any> {
  status: number;
  headers?: Record<string, string>;
  data?: T;
}

export interface NetworkPort {
  send<T = any>(request: NetworkRequest): Promise<NetworkResponse<T>>;
}

