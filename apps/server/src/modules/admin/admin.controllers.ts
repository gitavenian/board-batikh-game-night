import { GAME_KEYS, type GameKey } from '@board-batikh/shared';
import { BadRequestException, Body, Controller, Delete, Get, Header, HttpCode, Param, Patch, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Readable } from 'node:stream';
import type { Model } from 'mongoose';
import { z } from 'zod';
import { AppConfigService } from '../../config/app-config.service';
import { HostAuthGuard } from '../auth/host-auth.guard';
import type { HttpResponseLike } from '../auth/request-security';
import { NIGHT_MODEL, type NightDoc } from '../night/schemas/night.schema';
import { AdminBackupService } from './admin-backup.service';
import { assertObjectId, parseBody, readRawBody } from './admin-common';
import { AdminContentService, CardInput, CardPatch, CardQuery, PackInput, PackPatch } from './admin-content.service';
import { AdminGamesService } from './admin-games.service';
import { AdminHistoryService, RESET_KINDS, type ResetKind } from './admin-history.service';
import { AdminImportService } from './admin-import.service';
import { AdminPlayersService, PlayerInput, PlayerPatch } from './admin-players.service';

/**
 * /admin HTTP API (laptop only). EVERY controller here carries HostAuthGuard: laptop loopback in
 * laptop mode · valid host session cookie · allowed Origin + CSRF token on every write. Phone device
 * tokens never authenticate here, and the designated admin PLAYER gets no /admin access from it.
 */
type RawReq = Readable & { headers: Record<string, string | string[] | undefined> };
const IMAGE_MAX = 20_000_000;
const WORKBOOK_MAX = 15_000_000;
const gameParam = (g: string): GameKey => {
  if (!(GAME_KEYS as readonly string[]).includes(g)) throw new BadRequestException('Unknown game');
  return g as GameKey;
};
const Confirm = z.object({ fingerprint: z.string().min(8).max(128), backupId: z.string().max(80).optional(), confirmDatabase: z.string().min(1).max(80) }).strict();
const headerStr = (req: RawReq, name: string) => {
  const v = req.headers[name];
  return Array.isArray(v) ? v[0] : v;
};
const fileName = (req: RawReq) => decodeURIComponent(headerStr(req, 'x-file-name') ?? 'upload').replace(/[^\w .()-]/g, '_').slice(0, 120);

@Controller('admin')
@UseGuards(HostAuthGuard)
export class AdminOverviewController {
  constructor(
    private readonly backups: AdminBackupService,
    private readonly config: AppConfigService,
    @InjectModel(NIGHT_MODEL) private readonly nights: Model<NightDoc>,
  ) {}

  /** Sidebar footer: which database, open night, and the (not yet available) services. */
  @Get('overview')
  async overview() {
    const open = await this.nights.findOne({ status: 'open' }, { isTest: 1, date: 1, ending: 1 }).lean<NightDoc>();
    return {
      database: { kind: this.config.get('DATABASE_KIND'), name: this.backups.database },
      mode: this.config.get('NIGHT_MODE'),
      night: open ? { open: true, isTest: open.isTest, ending: !!open.ending?.startedAt } : { open: false },
      translation: { provider: null, automatic: false, note: 'Automatic translation is not set up yet (provider not chosen). Saved translations work offline and can be edited by hand.' },
      cloud: { configured: false, note: 'Cloud mode is not set up.' },
      backups: { location: this.backups.location, problem: this.backups.problem },
    };
  }

  /** Makes a verified backup of the whole connected database (outside the repo). */
  @Post('backups')
  @HttpCode(200)
  async backup(@Body() body: unknown) {
    const { purpose } = parseBody(z.object({ purpose: z.string().min(1).max(40) }).strict(), body);
    return this.backups.create(purpose);
  }
}

@Controller('admin/players')
@UseGuards(HostAuthGuard)
export class AdminPlayersController {
  constructor(private readonly players: AdminPlayersService) {}

  @Get()
  list() {
    return this.players.list();
  }

  @Post()
  @HttpCode(201)
  create(@Body() body: unknown) {
    return this.players.create(parseBody(PlayerInput, body));
  }

  @Get('name-backups')
  nameBackups() {
    return this.players.nameBackups();
  }

  @Get('names-compare')
  compare(@Query('backup') backup: string) {
    if (!backup) throw new BadRequestException('Choose a backup');
    return this.players.compareNames(backup);
  }

  @Post('names-restore')
  @HttpCode(200)
  restore(@Body() body: unknown) {
    const b = parseBody(z.object({ backup: z.string().min(1).max(80), fingerprint: z.string().min(8), fields: z.array(z.object({ playerId: z.string().regex(/^[0-9a-f]{24}$/i), field: z.enum(['en', 'ar', 'hy']) }).strict()).min(1).max(100) }).strict(), body);
    return this.players.restoreNames(b.backup, b.fields, b.fingerprint);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() body: unknown) {
    return this.players.update(assertObjectId(id), parseBody(PlayerPatch, body));
  }

  @Post(':id/avatar')
  @HttpCode(200)
  async avatar(@Param('id') id: string, @Req() req: RawReq) {
    return this.players.setAvatar(assertObjectId(id), await readRawBody(req, IMAGE_MAX), headerStr(req, 'x-expected-updated-at'));
  }

  @Get(':id/delete-preview')
  deletePreview(@Param('id') id: string) {
    return this.players.deletePreview(assertObjectId(id));
  }

  @Post(':id/delete')
  @HttpCode(200)
  remove(@Param('id') id: string, @Body() body: unknown) {
    const b = parseBody(Confirm.extend({ confirmName: z.string().max(60) }), body);
    return this.players.remove(assertObjectId(id), b);
  }
}

@Controller('admin/content')
@UseGuards(HostAuthGuard)
export class AdminContentController {
  constructor(private readonly content: AdminContentService) {}

  @Get('summary')
  summary() {
    return this.content.summary();
  }

  @Get('packs')
  packs(@Query('game') game: string) {
    return this.content.listPacks(gameParam(game));
  }

  @Post('packs')
  @HttpCode(201)
  createPack(@Body() body: unknown) {
    return this.content.createPack(parseBody(PackInput, body));
  }

  @Patch('packs/:id')
  updatePack(@Param('id') id: string, @Body() body: unknown) {
    return this.content.updatePack(assertObjectId(id), parseBody(PackPatch, body));
  }

  @Delete('packs/:id')
  deletePack(@Param('id') id: string) {
    return this.content.deletePack(assertObjectId(id));
  }

  @Get('cards')
  cards(@Query() query: unknown) {
    return this.content.listCards(parseBody(CardQuery, query));
  }

  @Get('cards/next-id')
  nextId(@Query('game') game: string, @Query('pack') pack: string, @Query('type') type: string) {
    return this.content.nextCardId(gameParam(game), assertObjectId(pack), String(type ?? '').slice(0, 20)).then((cardId) => ({ cardId }));
  }

  @Get('cards/:id')
  card(@Param('id') id: string) {
    return this.content.getCard(assertObjectId(id));
  }

  @Post('cards')
  @HttpCode(201)
  createCard(@Body() body: unknown) {
    return this.content.createCard(parseBody(CardInput, body));
  }

  @Patch('cards/:id')
  updateCard(@Param('id') id: string, @Body() body: unknown) {
    return this.content.updateCard(assertObjectId(id), parseBody(CardPatch, body));
  }

  @Get('cards/:id/references')
  references(@Param('id') id: string) {
    return this.content.cardReferences(assertObjectId(id));
  }

  @Post('cards/:id/delete')
  @HttpCode(200)
  deleteCard(@Param('id') id: string, @Body() body: unknown) {
    return this.content.deleteCard(assertObjectId(id), parseBody(z.object({ expectedUpdatedAt: z.string().min(1) }).strict(), body).expectedUpdatedAt);
  }

  @Get('meme-photos/:which')
  memePhotos(@Param('which') which: string) {
    return this.content.listMemePhotos(memeWhich(which));
  }

  @Post('meme-photos/:which')
  @HttpCode(201)
  async addMeme(@Param('which') which: string, @Req() req: RawReq) {
    return this.content.addMemePhoto(memeWhich(which), await readRawBody(req, IMAGE_MAX));
  }

  @Post('meme-photos/card/:id/replace')
  @HttpCode(200)
  async replaceMeme(@Param('id') id: string, @Req() req: RawReq) {
    return this.content.replaceMemePhoto(assertObjectId(id), await readRawBody(req, IMAGE_MAX), headerStr(req, 'x-expected-updated-at'));
  }
}

function memeWhich(which: string): 'general' | 'personal' {
  if (which !== 'general' && which !== 'personal') throw new BadRequestException('Unknown photo pack');
  return which;
}

@Controller('admin/import')
@UseGuards(HostAuthGuard)
export class AdminImportController {
  constructor(private readonly imports: AdminImportService) {}

  @Get('template/:game')
  async template(@Param('game') game: string, @Res() res: HttpResponseLike & { end(b: Buffer): void }) {
    const file = await this.imports.template(gameParam(game));
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.end(file);
  }

  @Post('content/:game/preview')
  @HttpCode(200)
  async preview(@Param('game') game: string, @Req() req: RawReq) {
    return this.imports.previewContent(gameParam(game), fileName(req), await readRawBody(req, WORKBOOK_MAX));
  }

  @Post('content/apply')
  @HttpCode(200)
  apply(@Body() body: unknown) {
    return this.imports.applyContent(parseBody(z.object({ token: z.string().min(10).max(60), confirmDatabase: z.string().min(1), allowUpdates: z.boolean().default(false), backupId: z.string().max(80).optional() }).strict(), body));
  }

  @Get('translations/audit')
  audit() {
    return this.imports.translationAudit();
  }

  @Get('translations/workbook/:game')
  async workbook(@Param('game') game: string, @Res() res: HttpResponseLike & { end(b?: Buffer): void; statusCode: number }) {
    const wb = await this.imports.translationWorkbook(gameParam(game));
    if (!wb) {
      res.statusCode = 204;
      res.end();
      return;
    }
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.end(wb.buffer);
  }

  @Post('translations/preview')
  @HttpCode(200)
  async previewTranslations(@Req() req: RawReq, @Query('game') game?: string) {
    return this.imports.previewTranslations(game ? gameParam(game) : undefined, fileName(req), await readRawBody(req, WORKBOOK_MAX));
  }

  @Post('translations/apply')
  @HttpCode(200)
  applyTranslations(@Body() body: unknown) {
    return this.imports.applyTranslations(parseBody(z.object({ token: z.string().min(10).max(60), confirmDatabase: z.string().min(1), allowUpdates: z.boolean().default(false), backupId: z.string().max(80).optional() }).strict(), body));
  }
}

@Controller('admin/games')
@UseGuards(HostAuthGuard)
export class AdminGamesController {
  constructor(private readonly games: AdminGamesService) {}

  @Get()
  overview() {
    return this.games.overview();
  }

  @Post('champion/sticker')
  @HttpCode(200)
  async champion(@Req() req: RawReq) {
    return this.games.setChampionSticker(await readRawBody(req, IMAGE_MAX));
  }

  @Post(':key/sticker')
  @HttpCode(200)
  async sticker(@Param('key') key: string, @Req() req: RawReq) {
    return this.games.setGameSticker(gameParam(key), await readRawBody(req, IMAGE_MAX));
  }

  @Patch('repetition')
  repetition(@Body() body: unknown) {
    const b = parseBody(z.object({ avoidPlaythroughs: z.number().int().min(0).max(20), expectedUpdatedAt: z.string().min(1) }).strict(), body);
    return this.games.setRepetition(b.avoidPlaythroughs, b.expectedUpdatedAt);
  }
}

@Controller('admin/nights')
@UseGuards(HostAuthGuard)
export class AdminNightsController {
  constructor(private readonly games: AdminGamesService) {}

  @Get()
  list() {
    return this.games.nights_();
  }

  @Get('export.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  csv() {
    return this.games.nightsCsv();
  }
}

@Controller('admin/history')
@UseGuards(HostAuthGuard)
export class AdminHistoryController {
  constructor(private readonly history: AdminHistoryService) {}

  @Get()
  overview() {
    return this.history.overview();
  }

  @Get('player/:id/:kind/preview')
  playerPreview(@Param('id') id: string, @Param('kind') kind: string) {
    return this.history.playerResetPreview(assertObjectId(id), resetKind(kind));
  }

  @Post('player/:id/:kind/reset')
  @HttpCode(200)
  playerReset(@Param('id') id: string, @Param('kind') kind: string, @Body() body: unknown) {
    return this.history.playerReset(assertObjectId(id), resetKind(kind), parseBody(Confirm, body));
  }

  @Get('seen-others/preview')
  othersPreview() {
    return this.history.selectiveResetPreview();
  }

  @Post('seen-others/reset')
  @HttpCode(200)
  othersReset(@Body() body: unknown) {
    return this.history.selectiveReset(parseBody(Confirm.extend({ expectedProtectedPlayer: z.string().regex(/^[0-9a-f]{24}$/i) }), body));
  }

  @Get('mark-known/preview')
  markKnownPreview() {
    return this.history.markKnownPreview();
  }

  @Post('mark-known/apply')
  @HttpCode(200)
  markKnown(@Body() body: unknown) {
    const b = parseBody(z.object({ fingerprint: z.string().min(8), expectedProtectedPlayer: z.string().regex(/^[0-9a-f]{24}$/i), confirmDatabase: z.string().min(1) }).strict(), body);
    return this.history.markKnown(b);
  }

  @Get('full-reset/preview')
  fullPreview() {
    return this.history.fullResetPreview();
  }

  @Post('full-reset/apply')
  @HttpCode(200)
  fullReset(@Body() body: unknown) {
    return this.history.fullReset(parseBody(Confirm.extend({ confirmPhrase: z.string().max(40) }), body));
  }
}

function resetKind(kind: string): ResetKind {
  if (!(RESET_KINDS as readonly string[]).includes(kind)) throw new BadRequestException('Unknown history kind');
  return kind as ResetKind;
}
