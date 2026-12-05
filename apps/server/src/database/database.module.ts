import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AppConfigService } from '../config/app-config.service';
import { IndexGuardService } from './index-guard.service';
import { autoIndexEnabled } from './index-verification';

@Module({
  imports: [
    MongooseModule.forRootAsync({
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => ({
        uri: config.get('MONGODB_URI'),
        serverSelectionTimeoutMS: 5000,
        retryAttempts: 3,
        retryDelay: 1000,
        // On in development/test, off in production (production uses `pnpm db:indexes`).
        autoIndex: autoIndexEnabled(config.get('NODE_ENV')),
      }),
    }),
  ],
  // Verifies required indexes at start-up, before the server accepts requests.
  providers: [IndexGuardService],
})
export class DatabaseModule {}
