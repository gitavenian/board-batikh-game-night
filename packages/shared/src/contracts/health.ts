export type DatabaseState = 'connected' | 'connecting' | 'disconnected' | 'disconnecting' | 'unknown';

export interface HealthResponse {
  status: 'ok' | 'degraded';
  service: 'board-batikh-server';
  version: string;
  uptimeSeconds: number;
  serverTime: number;
  database: { state: DatabaseState };
}
