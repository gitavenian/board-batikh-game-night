import { Injectable } from '@nestjs/common';

export type PresenceChange = { playerId: string; online: boolean };

/**
 * Which players have at least one live phone connection right now (in memory; rebuilt as phones
 * reconnect after a restart). The realtime layer reports socket connects/disconnects; the game
 * runner turns the first-connection / last-disconnection transitions into engine events.
 */
@Injectable()
export class PresenceService {
  private readonly sockets = new Map<string, number>();
  private readonly listeners = new Set<(change: PresenceChange) => void>();

  connected(playerId: string): void {
    const before = this.sockets.get(playerId) ?? 0;
    this.sockets.set(playerId, before + 1);
    if (before === 0) this.emit({ playerId, online: true });
  }

  disconnected(playerId: string): void {
    const before = this.sockets.get(playerId) ?? 0;
    if (before <= 1) {
      this.sockets.delete(playerId);
      if (before === 1) this.emit({ playerId, online: false });
    } else {
      this.sockets.set(playerId, before - 1);
    }
  }

  isOnline(playerId: string): boolean {
    return (this.sockets.get(playerId) ?? 0) > 0;
  }

  online(): Set<string> {
    return new Set(this.sockets.keys());
  }

  onChange(listener: (change: PresenceChange) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(change: PresenceChange): void {
    for (const l of this.listeners) l(change);
  }
}
