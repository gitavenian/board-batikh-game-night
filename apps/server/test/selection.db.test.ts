import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import mongoose, { Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createBackup } from '../src/database/backup';
import { registerModels } from '../src/database/models';
import { TrackingService } from '../src/modules/night/tracking.service';
import { ContentHistoryService } from '../src/modules/selection/content-history.service';
import { ContentSnapshotService } from '../src/modules/selection/content-snapshot.service';
import { newDeckState } from '../src/modules/selection/deck';
import { RestrictionService } from '../src/modules/selection/restriction.service';
import { SeenAdminService } from '../src/modules/selection/seen-admin.service';
import { dropAndClose, openTestConnection } from './helpers/mongo';

/** Shared content selection services — SYNTHETIC data in throwaway board_batikh_test_* databases only. */
const mongoUp = inject('mongoAvailable');

describe.skipIf(!mongoUp)('shared content selection services (throwaway DB)', () => {
  let conn: mongoose.Connection;
  let m: Record<string, mongoose.Model<any>>; // eslint-disable-line @typescript-eslint/no-explicit-any
  let history: ContentHistoryService;
  let restrictions: RestrictionService;
  let snapshots: ContentSnapshotService;
  let seenAdmin: SeenAdminService;
  const ids: Record<string, string> = {};
  const backupRoot = mkdtempSync(join(tmpdir(), 'bb-selection-test-'));

  beforeAll(async () => {
    conn = registerModels(await openTestConnection());
    await Promise.all(Object.values(conn.models).map((x) => x.init()));
    m = conn.models as never;
    const tracking = new TrackingService(m.Seen as never, m.Asked as never);
    history = new ContentHistoryService(m.Playthrough as never, m.CardShown as never, m.CardNameHistory as never, tracking, m.Night as never, m.Player as never);
    restrictions = new RestrictionService(m.Restriction as never, m.Player as never, m.Card as never);
    snapshots = new ContentSnapshotService(m.Pack as never, m.Card as never, m.Player as never, m.Seen as never, m.Asked as never, m.Settings as never, history, restrictions);
    seenAdmin = new SeenAdminService(conn, m.Seen as never, m.Player as never, m.Night as never, m.Card as never);

    const mk = (key: string, i: number, isAdmin = false) => m.Player!.create({ key, names: { en: `Synthetic ${i}`, ar: `اصطناعي ${i}` }, color: `#00000${i}`, pronoun: i % 2 ? 'she' : 'he', isAdmin });
    for (const [i, k] of ['syn-a', 'syn-b', 'syn-c', 'syn-d'].entries()) ids[k] = String((await mk(k, i + 1, k === 'syn-a'))._id);
    const pack = async (name: string, game: string, language: string | null, enabled = true) =>
      String((await m.Pack!.create({ name, game, language, style: 'Synthetic', enabled, ...(language ? {} : { kind: 'photos' }) }))._id);
    ids.cahEn = await pack('CAH - English - Synthetic', 'cah', 'en');
    ids.cahAr = await pack('CAH - Arabic - Synthetic', 'cah', 'ar');
    ids.cahOff = await pack('CAH - English - SyntheticOff', 'cah', 'en', false);
    ids.fishyEn = await pack('Sounds Fishy - English - Synthetic', 'fishy', 'en');
    const card = async (cardId: string, packId: string, over: Record<string, unknown>) => String((await m.Card!.create({ cardId, pack: packId, ...over }))._id);
    ids.b1 = await card('SY-B001', ids.cahEn, { game: 'cah', cardType: 'black', text: '{player} synthetic ___', tone: 'general', translationAr: { text: '{player} اصطناعي ___', status: 'auto' } });
    ids.b2 = await card('SY-B002', ids.cahEn, { game: 'cah', cardType: 'black', text: 'Synthetic two ___', tone: 'dark', translationAr: { text: 'اثنان ___', status: 'pending' } });
    ids.b3 = await card('SY-B003', ids.cahEn, { game: 'cah', cardType: 'black', text: 'Synthetic off ___', tone: 'general', enabled: false });
    ids.a1 = await card('SY-AB01', ids.cahAr, { game: 'cah', cardType: 'black', text: 'عائلي ___', tone: 'family' });
    ids.a2 = await card('SY-AB02', ids.cahAr, { game: 'cah', cardType: 'black', text: 'داكن ___', tone: 'dark' });
    ids.x1 = await card('SY-XB01', ids.cahOff, { game: 'cah', cardType: 'black', text: 'Off pack ___', tone: 'general' });
    ids.f1 = await card('SY-F001', ids.fishyEn, { game: 'fishy', cardType: 'question', text: 'Synthetic question one?', answer: 'Synthetic answer' });
    ids.f2 = await card('SY-F002', ids.fishyEn, { game: 'fishy', cardType: 'question', text: 'Synthetic question two?', answer: 'Synthetic answer' });
  });
  afterAll(async () => {
    rmSync(backupRoot, { recursive: true, force: true });
    if (conn) await dropAndClose(conn);
  });

  const night = () => String(new Types.ObjectId());
  const players = () => ['syn-a', 'syn-b', 'syn-c'].map((k) => ids[k]!);

  it('snapshot: selected + enabled packs, enabled cards, approved tone filter, usable translations only', async () => {
    const pt = await history.startPlaythrough({ game: 'cah', night: night(), players: players() });
    const r = await snapshots.build({ game: 'cah', night: night(), playthrough: pt, players: players(), packs: [{ pack: ids.cahEn! }, { pack: ids.cahAr!, tones: ['family'] }] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.snapshot.cards.map((c) => c.id).sort()).toEqual([ids.b1, ids.b2, ids.a1].sort());
    const b1 = r.snapshot.cards.find((c) => c.id === ids.b1)!;
    expect(b1.slots).toEqual([1]);
    expect(b1.translationAr).toEqual({ text: '{player} اصطناعي ___' }); // auto → usable
    expect(r.snapshot.cards.find((c) => c.id === ids.b2)!.translationAr).toBeNull(); // pending → unavailable
    expect(r.snapshot.players.map((p) => p.id)).toEqual(players());
    const bad = await snapshots.build({ game: 'cah', night: night(), playthrough: pt, players: players(), packs: [{ pack: ids.cahOff! }, { pack: ids.cahEn!, tones: ['dark'] }] });
    expect(bad).toEqual({ ok: false, issues: expect.arrayContaining(['packDisabled', 'toneFilterNotAllowed']) });
  });

  it('history: idempotent persistence; recent playthroughs (N) and tonight; test-night history kept', async () => {
    const n1 = night();
    const p1 = await history.startPlaythrough({ game: 'cah', night: n1, players: players() });
    const deck = { ...newDeckState(), shown: [ids.b1!, ids.b2!], namesUsed: { [ids.b1!]: [ids['syn-a']!] } };
    await history.persistDeck({ playthrough: p1, game: 'cah', deck, storedNameHistory: {} });
    await history.persistDeck({ playthrough: p1, game: 'cah', deck, storedNameHistory: {} }); // crash replay
    expect(await m.CardShown!.countDocuments({ playthrough: p1 })).toBe(2);
    expect((await m.CardNameHistory!.findOne({ card: ids.b1 }).lean())!.combos).toEqual([ids['syn-a']]);
    await history.endPlaythrough(p1);
    const p2 = await history.startPlaythrough({ game: 'cah', night: n1, players: players() });
    await history.persistDeck({ playthrough: p2, game: 'cah', deck: { ...newDeckState(), shown: [ids.a1!] }, storedNameHistory: {} });
    const p3 = await history.startPlaythrough({ game: 'cah', night: night(), players: players() });
    expect((await history.recentShown('cah', 1, p3)).sort()).toEqual([ids.a1]);
    expect((await history.recentShown('cah', 3, p3)).sort()).toEqual([ids.a1, ids.b1, ids.b2].sort());
    expect(await history.recentShown('cah', 0, p3)).toEqual([]);
    expect((await history.shownTonight('cah', n1, p2)).sort()).toEqual([ids.b1, ids.b2].sort());
    // name history reset: the card restarts from this playthrough's combinations only
    await history.persistDeck({ playthrough: p3, game: 'cah', deck: { ...newDeckState(), namesUsed: { [ids.b1!]: [ids['syn-b']!] }, namesReset: [ids.b1!] }, storedNameHistory: { [ids.b1!]: [ids['syn-a']!] } });
    expect((await m.CardNameHistory!.findOne({ card: ids.b1 }).lean())!.combos).toEqual([ids['syn-b']]);
  });

  it('test night: repetition history survives deletion of the temporary night record', async () => {
    const tmp = await m.Night!.collection.insertOne({ status: 'ended', test: true, players: [], gamesPlayed: [] });
    const pt = await history.startPlaythrough({ game: 'herd', night: String(tmp.insertedId), players: players() });
    await history.persistDeck({ playthrough: pt, game: 'herd', deck: { ...newDeckState(), shown: [ids.b2!] }, storedNameHistory: {} });
    await m.Night!.collection.deleteOne({ _id: tmp.insertedId }); // what End night does for a test night
    const next = await history.startPlaythrough({ game: 'herd', night: night(), players: players() });
    expect(await history.recentShown('herd', 3, next)).toEqual([ids.b2]);
    expect(await m.Playthrough!.countDocuments({ night: tmp.insertedId })).toBe(1);
  });

  it('strict Seen flows through the deck persistence and into the next snapshot', async () => {
    const real = await m.Night!.collection.insertOne({ status: 'ended', isTest: false, players: [], gamesPlayed: [] });
    const pt = await history.startPlaythrough({ game: 'fishy', night: String(real.insertedId), players: players() });
    await history.persistDeck({ playthrough: pt, game: 'fishy', deck: { ...newDeckState(), shown: [ids.f1!], seenAdded: [{ card: ids.f1!, players: players() }] }, storedNameHistory: {} });
    expect(await m.Seen!.countDocuments({ card: ids.f1 })).toBe(3);
    const r = await snapshots.build({ game: 'fishy', night: night(), playthrough: String(new Types.ObjectId()), players: players(), packs: [{ pack: ids.fishyEn! }] });
    expect(r.ok && r.snapshot.seenBy[ids['syn-b']!]).toEqual([ids.f1]);
  });

  it('TEST night: Sounds Fishy Seen is kept only for the one admin player (also after the test night is deleted); other players untouched', async () => {
    const test = await m.Night!.collection.insertOne({ status: 'open', isTest: true, players: [], gamesPlayed: [] });
    const pt = await history.startPlaythrough({ game: 'fishy', night: String(test.insertedId), players: players() });
    const before = await m.Seen!.countDocuments({ player: { $ne: new Types.ObjectId(ids['syn-a']) } });
    const deck = { ...newDeckState(), shown: [ids.f2!], seenAdded: [{ card: ids.f2!, players: players() }] };
    await history.persistDeck({ playthrough: pt, game: 'fishy', deck, storedNameHistory: {} });
    expect((await m.Seen!.find({ card: ids.f2 }).lean()).map((x) => String(x.player))).toEqual([ids['syn-a']]);
    await m.Night!.collection.deleteOne({ _id: test.insertedId }); // End night deletes a test night
    await history.persistDeck({ playthrough: pt, game: 'fishy', deck, storedNameHistory: {} }); // crash replay
    expect(await m.Seen!.countDocuments({ card: ids.f2 })).toBe(1);
    expect(await m.Seen!.countDocuments({ player: { $ne: new Types.ObjectId(ids['syn-a']) } })).toBe(before);
    expect(await m.CardShown!.countDocuments({ playthrough: new Types.ObjectId(pt) })).toBe(1); // repetition still kept
    await m.Seen!.deleteMany({ card: ids.f2 });
  });

  it('restrictions: neutral import preview → apply (fingerprint), exact-text check, never deletes, never relaxed on drift', async () => {
    const file = {
      format: 'board-batikh-restrictions',
      version: 1,
      topics: [{ topic: 'synthetic-topic', players: ['syn-b'] }],
      cards: [{ game: 'cah', cardId: 'SY-B001', text: '{player} synthetic ___', topics: ['synthetic-topic'], notNamed: ['syn-c'] }],
      pairs: [['syn-d', 'syn-a']],
    };
    expect((await restrictions.previewImport({ ...file, pairs: [['syn-a', 'nobody-here']] })).issues.join()).toMatch(/player key/);
    expect((await restrictions.previewImport({ ...file, cards: [{ ...file.cards[0], text: 'wrong text' }] })).issues.join()).toMatch(/does not match/);
    expect((await restrictions.previewImport({ ...file, extra: 1 })).ok).toBe(false); // strict format
    const p = await restrictions.previewImport(file);
    expect(p).toMatchObject({ ok: true, counts: { new: 4, changed: 0, byKind: { topic: 1, cardTopic: 1, notNamed: 1, pair: 1 } } });
    await expect(restrictions.applyImport(file, { fingerprint: 'stale' })).rejects.toThrow(/changed since the preview/);
    expect(await restrictions.applyImport(file, { fingerprint: p.fingerprint })).toEqual({ created: 4, updated: 0, unchanged: 0 });
    const again = await restrictions.previewImport(file);
    expect(again.counts).toMatchObject({ new: 0, unchanged: 4 });
    const changed = { ...file, topics: [{ topic: 'synthetic-topic', players: ['syn-b', 'syn-d'] }], pairs: [] };
    const pc = await restrictions.previewImport(changed);
    expect(pc.counts).toMatchObject({ changed: 1, untouchedExisting: 1 });
    await expect(restrictions.applyImport(changed, { fingerprint: pc.fingerprint })).rejects.toThrow(/allow updates/);
    expect(await m.Restriction!.countDocuments()).toBe(4); // nothing deleted
    const { rules, drift } = await restrictions.compile();
    expect(rules.notNamed[ids.b1!]).toEqual([ids['syn-c']]);
    expect(rules.cardTopics[ids.b1!]).toEqual(['synthetic-topic']);
    expect(rules.topicPlayers['synthetic-topic']).toEqual([ids['syn-b']]);
    expect(rules.pairs).toHaveLength(1);
    expect(drift).toBe(0);
    await m.Card!.updateOne({ _id: ids.b1 }, { $set: { text: '{player} edited synthetic ___' } });
    const after = await restrictions.compile();
    expect(after.drift).toBe(2); // cardTopic + notNamed still applied, flagged for admin review
    expect(after.rules.notNamed[ids.b1!]).toEqual([ids['syn-c']]);
    // the snapshot carries the rules (server-only)
    const s = await snapshots.build({ game: 'cah', night: night(), playthrough: String(new Types.ObjectId()), players: players(), packs: [{ pack: ids.cahEn! }] });
    expect(s.ok && s.snapshot.restrictions.notNamed[ids.b1!]).toEqual([ids['syn-c']]);
  });

  it('selective Seen reset: fail closed on identity, unfinished night, backup and changes; keeps the admin player and everything else', async () => {
    // Seed: admin (syn-a) and others have Seen; Asked exists; restrictions exist (previous test).
    await m.Seen!.create([{ player: ids['syn-a'], card: ids.f2 }, { player: ids['syn-d'], card: ids.f2 }]);
    await m.Asked!.collection.insertOne({ subject: new Types.ObjectId(ids['syn-b']), card: new Types.ObjectId(ids.f1), askedAt: new Date() });
    const adminBefore = await m.Seen!.countDocuments({ player: ids['syn-a'] });
    const restrictionsBefore = await m.Restriction!.countDocuments();

    const preview = await seenAdmin.previewSelectiveReset();
    expect(preview).toMatchObject({ ok: true, protectedPlayer: ids['syn-a'], keep: adminBefore });
    expect(preview.remove).toBe(await m.Seen!.countDocuments({ player: { $ne: ids['syn-a'] } }));
    const base = { expectedProtectedPlayer: ids['syn-a']!, fingerprint: preview.fingerprint, confirmDatabase: conn.db!.databaseName };

    await expect(seenAdmin.applySelectiveReset({ ...base, backupDir: join(backupRoot, 'none') })).rejects.toThrow(/no backup manifest/);
    await expect(seenAdmin.applySelectiveReset({ ...base, confirmDatabase: 'board_batikh', backupDir: backupRoot })).rejects.toThrow(/confirmation/);

    // ambiguous identity → fail closed
    await m.Player!.updateOne({ _id: ids['syn-b'] }, { $set: { isAdmin: true } });
    expect((await seenAdmin.previewSelectiveReset()).blockers).toContain('multipleAdminPlayers');
    await m.Player!.updateOne({ _id: ids['syn-a'] }, { $set: { isAdmin: false } });
    await expect(seenAdmin.applySelectiveReset({ ...base, backupDir: backupRoot })).rejects.toThrow(/identity changed/);
    await m.Player!.updateOne({ _id: ids['syn-b'] }, { $set: { isAdmin: false } });
    expect((await seenAdmin.previewSelectiveReset()).blockers).toContain('noAdminPlayer');
    await m.Player!.updateOne({ _id: ids['syn-a'] }, { $set: { isAdmin: true } });

    // unfinished night → blocked
    const open = await m.Night!.collection.insertOne({ status: 'open', players: [], gamesPlayed: [] });
    expect((await seenAdmin.previewSelectiveReset()).blockers).toContain('unfinishedNight');
    await m.Night!.collection.deleteOne({ _id: open.insertedId });

    // stale backup → refused; changed Seen after preview → refused
    const first = await createBackup(conn, join(backupRoot, 'b1'));
    expect(first.verified).toBe(true);
    await m.Seen!.create({ player: ids['syn-c'], card: ids.f2 });
    await expect(seenAdmin.applySelectiveReset({ ...base, backupDir: join(backupRoot, 'b1') })).rejects.toThrow(/changed since the preview/);
    const fresh = await seenAdmin.previewSelectiveReset();
    await expect(seenAdmin.applySelectiveReset({ ...base, fingerprint: fresh.fingerprint, backupDir: join(backupRoot, 'b1') })).rejects.toThrow(/not current/);

    const second = await createBackup(conn, join(backupRoot, 'b2'));
    expect(second.verified).toBe(true);
    const done = await seenAdmin.applySelectiveReset({ ...base, fingerprint: fresh.fingerprint, backupDir: join(backupRoot, 'b2') });
    expect(done).toEqual({ removed: fresh.remove, kept: adminBefore });
    expect(await m.Seen!.countDocuments({ player: { $ne: ids['syn-a'] } })).toBe(0);
    expect(await m.Seen!.countDocuments({ player: ids['syn-a'] })).toBe(adminBefore);
    expect(await m.Asked!.countDocuments()).toBe(1);
    expect(await m.Restriction!.countDocuments()).toBe(restrictionsBefore);
    expect(await m.CardShown!.countDocuments()).toBeGreaterThan(0);
    expect(await m.Player!.countDocuments()).toBe(4);
  });

  it('mark known: the admin player\'s prepared questions count as seen (additive, previewed)', async () => {
    const p = await seenAdmin.previewMarkKnown();
    expect(p).toMatchObject({ ok: true, questions: 2, protectedPlayer: ids['syn-a'] });
    const added = await seenAdmin.applyMarkKnown({ expectedProtectedPlayer: ids['syn-a']!, fingerprint: p.fingerprint, confirmDatabase: conn.db!.databaseName });
    expect(added.added).toBe(p.toAdd);
    expect(await m.Seen!.countDocuments({ player: ids['syn-a'] })).toBe(2);
    expect((await seenAdmin.previewMarkKnown(['SY-F001', 'SY-NOPE'])).unknownIds).toBe(1);
  });
});
