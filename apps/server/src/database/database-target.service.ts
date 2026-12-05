import { Injectable, Logger } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { AppConfigService } from '../config/app-config.service';
import { assertConnectedTo, describeMongoServer, describeTarget, type DatabaseTarget } from '../config/database-target';

/**
 * The database this server is allowed to use (resolved from DATA_SET / MONGODB_TEST_DB at start-up)
 * and a check that the live connection really points at it. Used by the start-up guard and /health.
 */
@Injectable()
export class DatabaseTargetService {
  private readonly logger = new Logger('Database');
  readonly target: DatabaseTarget;
  private readonly server: string;

  constructor(
    @InjectConnection() private readonly connection: Connection,
    config: AppConfigService,
  ) {
    this.target = { kind: config.get('DATABASE_KIND'), dbName: config.get('MONGODB_DB') };
    this.server = describeMongoServer(config.get('MONGODB_URI'));
  }

  /** Verifies the ACTUAL connected database (not just the configured name). Throws on mismatch. */
  verifyConnected(): void {
    assertConnectedTo(this.connection.db?.databaseName, this.target);
    const line = `DATA: ${describeTarget(this.target)} (server ${this.server})`;
    if (this.target.kind === 'real') this.logger.warn(`${line} — REAL players and game-night data`);
    else this.logger.log(line);
  }
}
