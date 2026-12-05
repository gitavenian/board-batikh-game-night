import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { AppConfigService } from '../config/app-config.service';
import { assertConnectedTo } from '../config/database-target';
import { DatabaseTargetService } from './database-target.service';
import { IndexGuardService } from './index-guard.service';
import { autoIndexEnabled } from './index-verification';

@Module({
  imports: [
    MongooseModule.forRootAsync({
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => {
        const target = { kind: config.get('DATABASE_KIND'), dbName: config.get('MONGODB_DB') };
        return {
          // Server address (local or Atlas). The database is always the resolved, validated one.
          uri: config.get('MONGODB_URI'),
          dbName: target.dbName,
          serverSelectionTimeoutMS: 5000,
          retryAttempts: 3,
          retryDelay: 1000,
          // On in development/test, off in production (production uses `pnpm db:indexes`).
          autoIndex: autoIndexEnabled(config.get('NODE_ENV')),
          // Checked as soon as the connection object exists, before any model or index is created.
          connectionFactory: (connection: Connection) => {
            assertConnectedTo(connection.name, target);
            return connection;
          },
        };
      },
    }),
  ],
  // DatabaseTargetService: which database + live check. IndexGuardService: required indexes.
  providers: [DatabaseTargetService, IndexGuardService],
  exports: [DatabaseTargetService],
})
export class DatabaseModule {}
