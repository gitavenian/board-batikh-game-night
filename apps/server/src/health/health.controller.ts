import { Controller, Get } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { HealthResponse } from '@board-batikh/shared';
import type { Connection } from 'mongoose';
import { describeConnectionState } from '../database/connection-state';
import { DatabaseTargetService } from '../database/database-target.service';

const VERSION = '0.1.0';

@Controller('health')
export class HealthController {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    private readonly databaseTarget: DatabaseTargetService,
  ) {}

  @Get()
  check(): HealthResponse {
    const state = describeConnectionState(this.connection.readyState);
    return {
      status: state === 'connected' ? 'ok' : 'degraded',
      service: 'board-batikh-server',
      version: VERSION,
      uptimeSeconds: Math.round(process.uptime()),
      serverTime: Date.now(),
      // Which data set is active (synthetic / real / test). No address, database URI or credentials.
      dataSet: this.databaseTarget.target.kind,
      database: { state },
    };
  }
}
