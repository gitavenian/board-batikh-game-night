export type DatabaseState = 'connected' | 'connecting' | 'disconnected' | 'disconnecting' | 'unknown';

/** Active data set: synthetic (board_batikh_dev), real (board_batikh) or test (temporary test database). */
export type HealthDataSet = 'synthetic' | 'real' | 'test';

export interface HealthResponse {
  status: 'ok' | 'degraded';
  service: 'board-batikh-server';
  version: string;
  uptimeSeconds: number;
  serverTime: number;
  dataSet: HealthDataSet;
  database: { state: DatabaseState };
}
