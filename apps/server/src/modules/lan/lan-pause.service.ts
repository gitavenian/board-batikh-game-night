import { Injectable, Logger } from '@nestjs/common';
import { GameplayBridge } from '../realtime/gameplay.bridge';

export type NetworkPauseResult = 'paused' | 'alreadyPaused' | 'noGame' | 'refused';

/**
 * Pauses the running game when the LAN gate closes (network uncertain, P1-5). Uses exactly the laptop
 * host's ⚙️ Pause command path (GameplayBridge.hostCommand('pause') → engine `pause`, reason 'host'),
 * so after the network comes back the game stays paused until someone taps Resume (the engine never
 * resumes a 'host' pause by itself; reconnecting phones only clear their disconnect popups).
 */
@Injectable()
export class LanPauseService {
  private readonly logger = new Logger('LanGate');

  constructor(private readonly bridge: GameplayBridge) {}

  async pauseForNetwork(): Promise<NetworkPauseResult> {
    const info = this.bridge.hostGameInfo();
    if (!info || info.finished) return 'noGame';
    if (info.paused) return 'alreadyPaused';
    const refusal = await this.bridge.hostCommand('pause', { reason: 'host' });
    if (refusal) {
      this.logger.warn(`Network pause refused (${refusal.code})`);
      return 'refused';
    }
    this.logger.log('Game paused: LAN network uncertain (it stays paused until someone taps Resume)');
    return 'paused';
  }
}
