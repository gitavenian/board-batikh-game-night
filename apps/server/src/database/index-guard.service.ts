import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { AppConfigService } from '../config/app-config.service';
import { DatabaseTargetService } from './database-target.service';
import { MODEL_DEFINITIONS } from './models';
import { autoIndexEnabled, formatIndexReport, inspectIndexes } from './index-verification';

/**
 * Start-up index check. Nest runs `onApplicationBootstrap` inside `app.init()`, which `app.listen()`
 * awaits BEFORE the HTTP/socket server starts listening — so if this throws, the server never
 * accepts a single request.
 *
 * - Development/test (autoIndex on): first waits for Mongoose's index building to finish
 *   (a failed build, e.g. due to duplicate data, is no longer silent), then checks.
 * - Production (autoIndex off): only checks. Missing indexes must be created with `pnpm db:indexes`.
 * Never creates, drops or changes indexes itself, and never touches documents.
 * Step 1 verifies the live connection is the allowed database (DatabaseTargetService).
 */
@Injectable()
export class IndexGuardService implements OnApplicationBootstrap {
  private readonly logger = new Logger('IndexGuard');

  constructor(
    @InjectConnection() private readonly connection: Connection,
    private readonly config: AppConfigService,
    private readonly databaseTarget: DatabaseTargetService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    // 1. Make sure we are really connected to the allowed database before anything else.
    this.databaseTarget.verifyConnected();

    const nodeEnv = this.config.get('NODE_ENV');
    const buildErrors: string[] = [];

    if (autoIndexEnabled(nodeEnv)) {
      const results = await Promise.allSettled(
        MODEL_DEFINITIONS.map(({ name }) => this.connection.models[name]?.init() ?? Promise.resolve()),
      );
      results.forEach((result, i) => {
        if (result.status === 'rejected') {
          const reason = result.reason instanceof Error ? result.reason.message : String(result.reason);
          buildErrors.push(`${MODEL_DEFINITIONS[i]!.name}: ${reason}`);
        }
      });
    }

    const report = await inspectIndexes(this.connection);
    if (report.ok && buildErrors.length === 0) {
      this.logger.log(`All ${report.results.length} required indexes present in "${report.database}"`);
      return;
    }

    const hint = autoIndexEnabled(nodeEnv)
      ? 'Index building failed — usually duplicate records that break a UNIQUE index. Fix the data; nothing was deleted.'
      : 'Production mode does not build indexes. Run "pnpm db:indexes" against this database, then start again.';
    const message = [
      'Refusing to start: required MongoDB indexes are missing or misconfigured.',
      formatIndexReport(report),
      ...(buildErrors.length ? ['Index build errors:', ...buildErrors.map((e) => `  ${e}`)] : []),
      hint,
    ].join('\n');
    this.logger.error(message);
    throw new Error(message);
  }
}
