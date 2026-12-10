import { Controller, Get, NotFoundException, Param, Query, Req, Res, StreamableFile } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Types, type Model } from 'mongoose';
import { AppConfigService } from '../../config/app-config.service';
import { headerValue, isAllowedOrigin, type HttpRequestLike, type HttpResponseLike } from '../auth/request-security';
import { CHECK_IMAGE_ID, checkImage } from './check-image';
import { PhotoUrlSigner } from './photo-urls';
import { PHOTO_MODEL, type PhotoDoc } from './schemas/photo.schema';
import { TempPhotoStore } from './temp-photo-store';

/**
 * GET /photos/:id?e=&s= — serves a photo ONLY for a valid, unexpired signed URL that the server put
 * into an authorized view (see PhotoUrlSigner). Everything else is a plain 404 (no hint whether the
 * photo exists). Bytes are sent as stored (validated WebP), never re-encoded; private caching only.
 *
 * Embedding (LAN testing fix, 2026-12-08): on localhost the page (:3000) and this server (:4000) are
 * "same-site", but on a bare Wi-Fi IP browsers treat them as different sites, so
 * `Cross-Origin-Resource-Policy: same-site` blocked every avatar on the phones (and over plain HTTP to
 * an IP, browsers send no Sec-Fetch-* headers). Rule now, by the Referer browsers send for images:
 *  - Referer from one of the app's own WEB_ORIGINS → served with CORP `cross-origin`;
 *  - Referer from any other page → 404 (other sites can't embed it);
 *  - Sec-Fetch-Site: cross-site without an app Referer → 404;
 *  - no Referer (direct / non-browser) → CORP `same-site`, as before.
 * The signed, expiring URL is still required in every case.
 */
@Controller('photos')
export class PhotosController {
  private readonly origins: string[];

  constructor(
    private readonly signer: PhotoUrlSigner,
    private readonly temp: TempPhotoStore,
    config: AppConfigService,
    @InjectModel(PHOTO_MODEL) private readonly photos: Model<PhotoDoc>,
  ) {
    this.origins = config.get('WEB_ORIGINS');
  }

  /** 'app' = Referer from one of the app's origins · 'other' = another page · 'none' = no Referer. */
  private refererKind(req: HttpRequestLike): 'app' | 'other' | 'none' {
    const referer = headerValue(req.headers.referer);
    if (!referer) return 'none';
    try {
      return isAllowedOrigin(new URL(referer).origin, this.origins) ? 'app' : 'other';
    } catch {
      return 'other';
    }
  }

  /**
   * GET /photos/temp/:id?e=&s= — a What Do You Meme judge upload, only while it is still in server memory
   * (its round is running) and only with the signed link the server put into the authorized views (the
   * projector and the judge's preview). Never cached.
   */
  @Get('temp/:id')
  getTemp(@Param('id') id: string, @Query('e') expires: unknown, @Query('s') signature: unknown, @Req() req: HttpRequestLike, @Res({ passthrough: true }) res: HttpResponseLike): StreamableFile {
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(id) || !this.signer.verifyTemp(id, expires, signature)) throw new NotFoundException();
    const from = this.refererKind(req);
    if (from === 'other') throw new NotFoundException();
    if (from === 'none' && headerValue(req.headers['sec-fetch-site']) === 'cross-site') throw new NotFoundException();
    const photo = this.temp.get(id);
    if (!photo) throw new NotFoundException();
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', from === 'app' ? 'cross-origin' : 'same-site');
    res.setHeader('Vary', 'Referer, Sec-Fetch-Site');
    res.setHeader('Content-Security-Policy', "default-src 'none'");
    return new StreamableFile(photo.data, { type: photo.mime, length: photo.data.length });
  }

  @Get(':id')
  async get(@Param('id') id: string, @Query('e') expires: unknown, @Query('s') signature: unknown, @Req() req: HttpRequestLike, @Res({ passthrough: true }) res: HttpResponseLike): Promise<StreamableFile> {
    if (!/^[0-9a-f]{24}$/.test(id) || !this.signer.verify(id, expires, signature)) throw new NotFoundException();
    const from = this.refererKind(req);
    if (from === 'other') throw new NotFoundException();
    if (from === 'none' && headerValue(req.headers['sec-fetch-site']) === 'cross-site') throw new NotFoundException();
    // connection check: the neutral test image (generated, never stored) under its reserved id
    const photo = id === CHECK_IMAGE_ID ? { data: await checkImage(), mime: 'image/webp' } : await this.photos.findById(new Types.ObjectId(id)).select('+data').lean<{ data: { buffer: ArrayBuffer } | Buffer; mime: string }>();
    if (!photo) throw new NotFoundException();
    const bytes = Buffer.isBuffer(photo.data) ? photo.data : Buffer.from((photo.data as { buffer: ArrayBuffer }).buffer);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', from === 'app' ? 'cross-origin' : 'same-site');
    res.setHeader('Vary', 'Referer, Sec-Fetch-Site');
    res.setHeader('Content-Security-Policy', "default-src 'none'");
    return new StreamableFile(bytes, { type: photo.mime, length: bytes.length });
  }
}
