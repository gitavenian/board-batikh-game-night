import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PhotosModule } from '../photos/photos.module';
import { PrecheckHostController, PrecheckPublicController } from './precheck.controller';
import { PrecheckGateway } from './precheck.gateway';
import { PrecheckService } from './precheck.service';

/** Independent pre-game connection check (/hostcheck + /checkphone). No database access at all. */
@Module({
  imports: [AuthModule, PhotosModule],
  controllers: [PrecheckPublicController, PrecheckHostController],
  providers: [PrecheckService, PrecheckGateway],
})
export class PrecheckModule {}
