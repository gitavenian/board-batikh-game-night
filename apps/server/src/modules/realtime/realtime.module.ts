import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { GameplayModule } from '../gameplay/gameplay.module';
import { NightModule } from '../night/night.module';
import { GameplayBridge } from './gameplay.bridge';
import { HostGateway } from './host.gateway';
import { PlayGateway } from './play.gateway';
import { RealtimeGateway } from './realtime.gateway';
import { ViewService } from './view.service';

/** Socket.IO: diagnostics (default namespace), /play (phones), /host (authenticated laptop). */
@Module({
  imports: [AuthModule, NightModule, GameplayModule],
  providers: [RealtimeGateway, PlayGateway, HostGateway, ViewService, GameplayBridge],
  exports: [RealtimeGateway, ViewService, GameplayBridge],
})
export class RealtimeModule {}
