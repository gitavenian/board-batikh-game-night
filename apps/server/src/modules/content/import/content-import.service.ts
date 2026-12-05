import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { GameKey, Language } from '@board-batikh/shared';
import { Model } from 'mongoose';
import { CARD_MODEL, type CardDoc } from '../schemas/card.schema';
import { PACK_MODEL, type PackDoc } from '../schemas/pack.schema';
import { computeImportPreview, type CardData, type ExistingContent, type ImportPreview } from './import-preview';
import { readWorkbook } from './workbook-reader';

/**
 * Excel import — PREVIEW ONLY. Reads the database, never writes it.
 * Applying an import (non-destructive upsert) is a later, owner-approved step.
 */
@Injectable()
export class ContentImportService {
  constructor(
    @InjectModel(PACK_MODEL) private readonly packs: Model<PackDoc>,
    @InjectModel(CARD_MODEL) private readonly cards: Model<CardDoc>,
  ) {}

  async preview(game: GameKey, file: ArrayBuffer | Uint8Array): Promise<ImportPreview> {
    const workbook = await readWorkbook(file);
    return computeImportPreview(game, workbook, await this.loadExisting(game));
  }

  async loadExisting(game: GameKey): Promise<ExistingContent> {
    const packs = await this.packs.find().lean();
    const gamePackIds = packs.filter((p) => p.game === game).map((p) => p._id);
    const packNameById = new Map(packs.map((p) => [String(p._id), p.name]));
    const cards = await this.cards.find({ pack: { $in: gamePackIds } }).lean();

    return {
      packs: packs.map((p) => ({
        name: p.name,
        game: p.game as GameKey,
        kind: (p.kind ?? 'cards') as 'cards' | 'photos',
        language: (p.language ?? null) as Language | null,
        style: p.style,
        credit: p.credit ?? null,
        enabled: p.enabled ?? true,
      })),
      cards: cards.map((c) => ({
        packName: packNameById.get(String(c.pack)) ?? '',
        cardId: c.cardId,
        cardType: c.cardType,
        data: cardDataFromDoc(c),
      })),
    };
  }
}

function cardDataFromDoc(c: CardDoc): CardData {
  const data: CardData = { enabled: c.enabled ?? true };
  if (c.text) data.text = c.text;
  if (c.safetyQuips?.length) data.safetyQuips = [...c.safetyQuips];
  if (c.answer) data.answer = c.answer;
  if (c.leftEnd) data.leftEnd = c.leftEnd;
  if (c.rightEnd) data.rightEnd = c.rightEnd;
  if (c.clue) data.clue = c.clue;
  if (c.targetPercent != null) data.targetPercent = c.targetPercent;
  if (c.tone) data.tone = c.tone;
  if (c.fillTiming) data.fillTiming = c.fillTiming;
  if (c.translationAr?.text) data.translationAr = c.translationAr.text;
  return data;
}
