import { Module } from '@nestjs/common';
import { ContentImportService } from './import/content-import.service';

/** Content: packs, cards, import. HTTP endpoints wait for the /admin protection decision. */
@Module({
  providers: [ContentImportService],
  exports: [ContentImportService],
})
export class ContentModule {}
