import { Global, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { MODEL_DEFINITIONS } from './models';

const features = MongooseModule.forFeature([...MODEL_DEFINITIONS]);

/** Makes every model injectable with @InjectModel(NAME). */
@Global()
@Module({ imports: [features], exports: [features] })
export class ModelsModule {}
