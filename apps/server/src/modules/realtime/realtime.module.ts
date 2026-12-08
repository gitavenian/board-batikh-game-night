import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { NightModule } from '../night/night.module';
import { HostGateway } from './host.gateway';
import { PlayGateway } from './play.gateway';
import { RealtimeGateway } from './realtime.gateway';
import { ViewService } from './view.service';

/** Socket.IO: diagnostics (default namespace), /play (phones), /host (authenticated laptop). */
@Module({
  imports: [AuthModule, NightModule],
  providers: [RealtimeGateway, PlayGateway, HostGateway, ViewService],
  exports: [RealtimeGateway, ViewService],
})
export class RealtimeModule {}
