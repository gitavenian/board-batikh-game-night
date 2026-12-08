import { Injectable } from '@nestjs/common';
import type { GameViews } from '../engine/views';
import { HostGateway } from './host.gateway';
import { PlayGateway } from './play.gateway';

/**
 * Role-specific delivery of server-built views (design.md Topic 7, decided 2026-12-08):
 * the projector view goes only to authenticated host sockets; each player's view only to that
 * player's ACTIVE device(s). Return-only devices, anonymous phones and other players never get it.
 * The views themselves are built by the engine (buildViews), which never includes other players'
 * secrets or server-only state.
 */
@Injectable()
export class ViewService {
  constructor(
    private readonly host: HostGateway,
    private readonly play: PlayGateway,
  ) {}

  async publish(views: GameViews): Promise<void> {
    this.host.sendProjectorView(views.projector);
    for (const [playerId, view] of Object.entries(views.players)) await this.play.sendPlayerView(playerId, view);
  }
}
