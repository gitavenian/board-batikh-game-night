import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { GameKey, Language } from '@board-batikh/shared';
import type { Model } from 'mongoose';
import { CARD_MODEL, type CardDoc } from '../schemas/card.schema';
import { PACK_MODEL, type PackDoc } from '../schemas/pack.schema';
import { computeImportPreview, type CardData, type ExistingContent, type ImportPreview, type TranslationData } from './import-preview';
import { readWorkbook } from './workbook-reader';

/**
 * Excel import — PREVIEW (read-only) for /admin. Writing is done by `applyContentImport`
 * (content-apply.ts, the CLI procedure); the admin UI is not implemented yet.
 */
@Injectable()
export class ContentImportService {
  constructor(
    @InjectModel(PACK_MODEL) private readonly packs: Model<PackDoc>,
    @InjectModel(CARD_MODEL) private readonly cards: Model<CardDoc>,
  ) {}

  async preview(game: GameKey, file: ArrayBuffer | Uint8Array): Promise<ImportPreview> {
    const workbook = await readWorkbook(file);
    return computeImportPreview(game, workbook, await loadExistingContent(this.packs, this.cards, game));
  }
}

/** READ-ONLY: all packs (any game, for name clashes) + every card of `game` (identity = game + card ID). */
export async function loadExistingContent(packs: Model<PackDoc>, cards: Model<CardDoc>, game: GameKey): Promise<ExistingContent> {
  const packDocs = await packs.find().lean();
  const packNameById = new Map(packDocs.map((p) => [String(p._id), p.name]));
  const cardDocs = await cards.find({ game }).lean();
  return {
    packs: packDocs.map((p) => ({
      name: p.name,
      game: p.game as GameKey,
      kind: (p.kind ?? 'cards') as 'cards' | 'photos',
      language: (p.language ?? null) as Language | null,
      style: p.style,
      credit: p.credit ?? null,
      license: p.license ?? null,
      enabled: p.enabled ?? true,
    })),
    cards: cardDocs.map((c) => ({
      packName: packNameById.get(String(c.pack)) ?? '',
      cardId: c.cardId,
      cardType: c.cardType,
      data: cardDataFromDoc(c),
    })),
  };
}

export function cardDataFromDoc(c: CardDoc): CardData {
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
  const t = c.translationAr;
  if (t) {
    const tr: TranslationData = {};
    if (t.text) tr.text = t.text;
    if (t.safetyQuips?.length) tr.safetyQuips = [...t.safetyQuips];
    if (t.answer) tr.answer = t.answer;
    if (t.leftEnd) tr.leftEnd = t.leftEnd;
    if (t.rightEnd) tr.rightEnd = t.rightEnd;
    if (t.clue) tr.clue = t.clue;
    if (Object.keys(tr).length) data.translationAr = tr;
  }
  return data;
}
