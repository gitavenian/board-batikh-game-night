import { Module } from '@nestjs/common';
import { RealtimeModule } from '../realtime/realtime.module';
import { LanPauseService } from './lan-pause.service';

/** LAN gate support (P1-5): the network pause hook used by main.ts when BB_LAN_GATE_IP is set. */
@Module({
  imports: [RealtimeModule],
  providers: [LanPauseService],
  exports: [LanPauseService],
})
export class LanModule {}
