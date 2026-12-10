import { Logger, Module } from '@nestjs/common';
import { AppConfigService } from '../../config/app-config.service';
import { setPhotoLimits } from './photo-limits';
import { PhotosController } from './photos.controller';
import { PhotoUrlSigner } from './photo-urls';
import { TempPhotoStore } from './temp-photo-store';

/**
 * Photos: applies the configured photo limits (PHOTO_LIMITS) at start-up so the Photo schema and
 * image processing use them; serves photos only through short-lived signed URLs (PhotoUrlSigner).
 * Upload endpoints come in later tasks.
 */
@Module({
  controllers: [PhotosController],
  providers: [{ provide: PhotoUrlSigner, useFactory: () => new PhotoUrlSigner() }, { provide: TempPhotoStore, useFactory: () => new TempPhotoStore() }],
  exports: [PhotoUrlSigner, TempPhotoStore],
})
export class PhotosModule {
  constructor(config: AppConfigService) {
    const limits = config.get('PHOTO_LIMITS_RESOLVED');
    setPhotoLimits(limits);
    new Logger('Photos').log(
      `Photo limits: avatar ${limits.avatar.width}×${limits.avatar.height} ≤${limits.avatar.maxBytes} B · ` +
        `sticker ${limits.sticker.width}×${limits.sticker.height} ≤${limits.sticker.maxBytes} B · ` +
        `meme ≤${limits.meme.maxWidth}×${limits.meme.maxHeight} ≤${limits.meme.maxBytes} B`,
    );
  }
}
