import { BadRequestException, Controller, ForbiddenException, HttpCode, HttpException, HttpStatus, Post, Req } from '@nestjs/common';
import type { Readable } from 'node:stream';
import { AppConfigService } from '../../config/app-config.service';
import { readRawBody } from '../admin/admin-common';
import { headerValue, isAllowedOrigin, type HttpRequestLike } from '../auth/request-security';
import { NightService } from '../night/night.service';
import { SessionService } from '../night/session.service';
import { PhotoProcessingError, processImage } from '../photos/image-processing';
import { getPhotoLimits } from '../photos/photo-limits';
import { DEVICE_TOKEN } from './command-schemas';
import { GameplayBridge } from './gameplay.bridge';

type RawReq = Readable & HttpRequestLike & { headers: Record<string, string | string[] | undefined> };

/** Friendly, non-technical reasons the judge's phone can show (no internals). */
const PHOTO_REASONS: Record<string, string> = {
  empty: 'badPhoto',
  inputTooLarge: 'photoTooLarge',
  tooManyPixels: 'photoTooLarge',
  unsupportedFormat: 'photoFormat',
  corrupt: 'badPhoto',
  animated: 'photoFormat',
  tooLarge: 'photoTooLarge',
};

/**
 * POST /meme/upload — What Do You Meme: the judge's photo from their camera or gallery (decisions.md §11,
 * design.md Topic 10: uploads go over HTTP, the socket only announces them).
 *  - The phone proves who it is with its device token (header), like its socket; only an ACTIVE session
 *    of tonight's night counts, and the game itself then checks "this player is the judge, uploading now".
 *  - Same-origin only (Origin must be one of the app's WEB_ORIGINS) — no cross-site uploads.
 *  - The real file contents are validated (JPEG / PNG / WebP, static, size + pixel limits), metadata is
 *    stripped and the image re-encoded as WebP within the meme limits (existing Photo processor).
 *  - The result lives ONLY in server memory for this round (TempPhotoStore) — no Photo, Card, LiveState,
 *    file or log ever holds it; nothing is saved.
 */
@Controller('meme')
export class MemeUploadController {
  private readonly origins: string[];
  private readonly lastUpload = new Map<string, number>();

  constructor(
    private readonly sessions: SessionService,
    private readonly night: NightService,
    private readonly bridge: GameplayBridge,
    config: AppConfigService,
  ) {
    this.origins = config.get('WEB_ORIGINS');
  }

  @Post('upload')
  @HttpCode(200)
  async upload(@Req() req: RawReq): Promise<{ ok: true }> {
    const origin = headerValue(req.headers.origin);
    if (!origin || !isAllowedOrigin(origin, this.origins)) throw new ForbiddenException();
    const token = DEVICE_TOKEN.safeParse(headerValue(req.headers['x-device-token']));
    if (!token.success || !this.night.isReady) throw new ForbiddenException();
    const who = await this.sessions.hello(token.data);
    if (who?.status !== 'active') throw new ForbiddenException();
    // only the judge, only while uploading — checked BEFORE any image work (the game checks again on arrival)
    const allowed = this.bridge.memeUploadAllowed(who.playerId);
    if (allowed) throw new HttpException({ code: allowed.code }, HttpStatus.CONFLICT);
    // one upload at a time per player (a slow phone tapping twice) — 2 s apart
    const now = Date.now();
    if (now - (this.lastUpload.get(who.playerId) ?? 0) < 2000) throw new HttpException({ code: 'rateLimited' }, HttpStatus.TOO_MANY_REQUESTS);
    this.lastUpload.set(who.playerId, now);
    const raw = await readRawBody(req, getPhotoLimits().input.maxBytes).catch((e: unknown) => {
      if (e instanceof HttpException && e.getStatus() === HttpStatus.PAYLOAD_TOO_LARGE) throw new HttpException({ code: 'photoTooLarge' }, HttpStatus.PAYLOAD_TOO_LARGE);
      throw new BadRequestException({ code: 'badPhoto' });
    });
    let processed;
    try {
      processed = await processImage(raw, 'meme');
    } catch (e) {
      const code = e instanceof PhotoProcessingError ? (PHOTO_REASONS[e.code] ?? 'badPhoto') : 'badPhoto';
      throw new BadRequestException({ code });
    }
    const refusal = await this.bridge.memeUpload(who.playerId, processed.data);
    if (refusal) throw new HttpException({ code: refusal.message === 'photoMemoryFull' ? 'photoMemoryFull' : refusal.code }, HttpStatus.CONFLICT);
    return { ok: true };
  }
}
