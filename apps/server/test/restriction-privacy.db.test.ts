import mongoose, { Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { registerModels } from '../src/database/models';
import { buildViews, createLiveGame, dispatch, seededRng, type Actor, type EngineCommand, type LiveGame } from '../src/modules/engine';
import type { GameModule } from '../src/modules/engine/contract';
import { defaultSettings, type SettingsSpec, type SettingsValues } from '../src/modules/engine/settings';
import { cahGame } from '../src/modules/games/cah/cah';
import { eayGame } from '../src/modules/games/eay/eay';
import { fishyGame } from '../src/modules/games/fishy/fishy';
import { herdGame } from '../src/modules/games/herd/herd';
import { TrackingService } from '../src/modules/night/tracking.service';
import { ContentHistoryService } from '../src/modules/selection/content-history.service';
import { ContentSnapshotService } from '../src/modules/selection/content-snapshot.service';
import { RestrictionService } from '../src/modules/selection/restriction.service';
import type { ContentSnapshot } from '../src/modules/selection/types';
import { dropAndClose, openTestConnection } from './helpers/mongo';

/**
 * P2-6 privacy (2026-12-13): with SYNTHETIC private restrictions ACTIVE (every scope kind the schema
 * has: topic, cardTopic, notNamed, notOnTurnOf, onlyRecipients, pair), the real game modules are set up
 * and played for several phases from the real content snapshot, and EVERY projector view and EVERY
 * player view produced along the way is serialized and scanned: no restriction ids or keys, no rule
 * field names, no topic slugs, no pair keys, nothing called "restriction". Throwaway test DB only.
 */
const mongoUp = inject('mongoAvailable');
const TOPIC = 'zq-private-scope-topic';
const RULE_WORDS = /restriction|notnamed|notonturnof|cardtopics?|topicplayers|onlyrecipients|cardtextsha256|"pairs"/i;

describe.skipIf(!mongoUp)('private restrictions never reach a device (throwaway DB)', () => {
  let conn: mongoose.Connection;
  let snapshots: ContentSnapshotService;
  const P: Record<string, string> = {};
  const packs: Record<string, string> = {};
  let restrictionIds: string[] = [];
  let restrictionKeys: string[] = [];
  let pairKeys: string[] = [];

  beforeAll(async () => {
    conn = registerModels(await openTestConnection());
    await Promise.all(Object.values(conn.models).map((x) => x.init()));
    const m = conn.models as Record<string, mongoose.Model<any>>; // eslint-disable-line @typescript-eslint/no-explicit-any
    const tracking = new TrackingService(m.Seen as never, m.Asked as never);
    const history = new ContentHistoryService(m.Playthrough as never, m.CardShown as never, m.CardNameHistory as never, tracking, m.Night as never, m.Player as never);
    const restrictions = new RestrictionService(m.Restriction as never, m.Player as never, m.Card as never);
    snapshots = new ContentSnapshotService(m.Pack as never, m.Card as never, m.Player as never, m.Seen as never, m.Asked as never, m.Settings as never, history, restrictions);

    for (const [i, key] of ['syn-a', 'syn-b', 'syn-c', 'syn-d', 'syn-e'].entries()) {
      P[key] = String((await m.Player!.create({ key, names: { en: `Synthetic ${i + 1}` }, color: `#00000${i}`, pronoun: i % 2 ? 'she' : 'he' }))._id);
    }
    const pack = async (game: string, name: string) => (packs[game] = String((await m.Pack!.create({ name: `${name} - English - SyntheticP`, game, language: 'en', style: 'Synthetic', enabled: true }))._id));
    await pack('cah', 'CAH');
    await pack('herd', 'Herd Mentality');
    await pack('fishy', 'Sounds Fishy');
    await pack('eay', 'Enough About You');
    const card = (game: string, cardType: string, cardId: string, over: Record<string, unknown>) => m.Card!.create({ game, cardType, cardId, pack: packs[game], ...over });
    for (let i = 1; i <= 12; i += 1) await card('cah', 'black', `SY-PB${i}`, { text: i % 2 ? `{player} synthetic black ${i} ___` : `Synthetic black ${i} ___`, tone: 'general' });
    for (let i = 1; i <= 90; i += 1) await card('cah', 'white', `SY-PW${i}`, { text: i % 3 ? `Synthetic white ${i}.` : `With {player} synthetic ${i}.`, tone: 'general' });
    for (let i = 1; i <= 20; i += 1) await card('herd', 'question', `SY-PH${i}`, { text: i % 2 ? `Synthetic herd question ${i} about {player}?` : `Synthetic herd question ${i}?`, tone: 'general' });
    for (let i = 1; i <= 30; i += 1) await card('fishy', 'question', `SY-PF${i}`, { text: `Synthetic fishy question ${i}?`, answer: `Synthetic answer ${i}` });
    for (let i = 1; i <= 20; i += 1) await card('eay', 'question', `SY-PE${i}`, { text: `Synthetic question ${i} about {player}?`, tone: 'general' });
    for (let i = 1; i <= 8; i += 1) await card('eay', 'helpTopic', `SY-PT${i}`, { text: `Synthetic help topic ${i}` });

    const file = {
      format: 'board-batikh-restrictions',
      version: 1,
      topics: [{ topic: TOPIC, players: ['syn-b'] }],
      cards: [
        { game: 'cah', cardId: 'SY-PB1', text: '{player} synthetic black 1 ___', topics: [TOPIC], notNamed: ['syn-c'], notOnTurnOf: ['syn-d'] },
        { game: 'cah', cardId: 'SY-PW3', text: 'With {player} synthetic 3.', notNamed: ['syn-a'] },
        { game: 'herd', cardId: 'SY-PH1', text: 'Synthetic herd question 1 about {player}?', topics: [TOPIC], notNamed: ['syn-e'], notOnTurnOf: ['syn-a'] },
        { game: 'fishy', cardId: 'SY-PF1', text: 'Synthetic fishy question 1?', notOnTurnOf: ['syn-a', 'syn-b'] },
        { game: 'eay', cardId: 'SY-PE1', text: 'Synthetic question 1 about {player}?', topics: [TOPIC], notNamed: ['syn-c'] },
        { game: 'eay', cardId: 'SY-PT1', text: 'Synthetic help topic 1', onlyRecipients: ['syn-c'] },
      ],
      pairs: [['syn-b', 'syn-d']],
    };
    const preview = await restrictions.previewImport(file);
    expect(preview.ok).toBe(true);
    await restrictions.applyImport(file, { fingerprint: preview.fingerprint });
    const stored = await m.Restriction!.find().lean<{ _id: Types.ObjectId; key: string; kind: string; players: Types.ObjectId[] }[]>();
    expect(new Set(stored.map((r) => r.kind))).toEqual(new Set(['topic', 'cardTopic', 'notNamed', 'notOnTurnOf', 'onlyRecipients', 'pair']));
    restrictionIds = stored.map((r) => String(r._id));
    restrictionKeys = stored.map((r) => r.key);
    pairKeys = stored.filter((r) => r.kind === 'pair').flatMap((r) => [`${r.players[0]}|${r.players[1]}`, `${r.players[1]}|${r.players[0]}`]);
  });
  afterAll(async () => {
    if (conn) await dropAndClose(conn);
  });

  /** Timed settings (no "no limit") so the clock can move every phase on. */
  const timed = (spec: SettingsSpec): SettingsValues => {
    const s = defaultSettings(spec);
    for (const [k, v] of Object.entries(spec)) if (v.kind === 'seconds' && s[k] === 'noLimit') s[k] = Math.max(v.min, 20);
    return s;
  };

  const leaks = (json: string): string[] => {
    const found: string[] = [];
    if (RULE_WORDS.test(json)) found.push(`rule word: ${json.match(RULE_WORDS)![0]}`);
    if (json.includes(TOPIC)) found.push('topic slug');
    for (const id of restrictionIds) if (json.includes(id)) found.push('restriction id');
    for (const key of restrictionKeys) if (json.includes(key)) found.push('restriction key');
    for (const pk of pairKeys) if (json.includes(pk)) found.push('pair key');
    return found;
  };

  /**
   * Plays the game generically from the devices' own views: Begin / Next by anyone, picks of any offered
   * draw, simple submissions, and timers running out (time-outs move every game on). Returns every
   * payload (projector + each player's view) seen along the way and the distinct phases reached.
   */
  function play<S>(module: GameModule<S>, content: ContentSnapshot, players: string[], steps: number) {
    let now = 1_000_000;
    const rng = seededRng(7);
    const deps = () => ({ now, rng, content });
    let live = createLiveGame(module, { players, joinOrder: players, starter: players[0]!, settings: timed(module.settingsSpec) }, deps()) as LiveGame<S>;
    const publicPlayers = players.map((id, i) => ({ id, name: `Synthetic ${i + 1}`, color: '#000000', photoUrl: null, joinNumber: i + 1, connected: true }));
    const payloads: string[] = [];
    const phases = new Set<string>();
    const tryRun = (actor: Actor, cmd: EngineCommand): boolean => {
      const r = dispatch(module, live, actor, cmd, deps());
      if (r.ok) live = r.live;
      return r.ok;
    };
    for (let step = 0; step < steps && !live.finished; step += 1) {
      const views = buildViews(module, live, { now, players: publicPlayers });
      payloads.push(JSON.stringify(views.projector));
      for (const v of Object.values(views.players)) payloads.push(JSON.stringify(v));
      phases.add(live.phaseId);
      for (const p of players) {
        const own = JSON.stringify(views.players[p] ?? {});
        const draws = [...own.matchAll(/"(?:drawId|id)":"([^"]+)"/g)].map((x) => x[1]!);
        const actor: Actor = { kind: 'player', playerId: p };
        if (tryRun(actor, { type: 'next' })) continue;
        let acted = false;
        for (const drawId of draws) if (!acted && tryRun(actor, { type: 'gameAction', action: { type: 'pick', drawId } })) acted = true;
        if (acted) continue;
        // turn controls of the content games (Sounds Fishy speak / remove, Herd merge Done…)
        const rev = Number(own.match(/"(?:mergeRev|rev)":(\d+)/)?.[1] ?? 0);
        const controls = [{ type: 'startRemoving' }, ...players.map((x) => ({ type: 'speak', player: x })), ...players.map((x) => ({ type: 'remove', player: x })), { type: 'done', rev }];
        for (const action of controls) if (!acted && tryRun(actor, { type: 'gameAction', action })) acted = true;
        if (acted) continue;
        for (const payload of ['Synthetic typed answer', { text: 'Synthetic typed answer' }, { answer: 'Synthetic typed answer' }, { cards: draws.slice(0, 1).map((card) => ({ card })) }]) {
          if (tryRun(actor, { type: 'submit', payload })) break;
        }
      }
      now += 31_000;
      tryRun({ kind: 'system' }, { type: 'tick' });
    }
    const last = buildViews(module, live, { now, players: publicPlayers });
    payloads.push(JSON.stringify(last.projector), ...Object.values(last.players).map((v) => JSON.stringify(v)));
    return { payloads, phases, live };
  }

  const cases = [
    ['cah', cahGame],
    ['herd', herdGame],
    ['fishy', fishyGame],
    ['eay', eayGame],
  ] as const;

  for (const [game, module] of cases) {
    it(`${game}: the snapshot carries the active rules, yet no projector or player payload contains any of them`, async () => {
      const players = Object.values(P);
      const built = await snapshots.build({ game, night: String(new Types.ObjectId()), playthrough: String(new Types.ObjectId()), players, packs: [{ pack: packs[game]! }] });
      expect(built.ok).toBe(true);
      if (!built.ok) return;
      const rules = built.snapshot.restrictions;
      expect(rules.pairs.length).toBe(1); // rules active (server-side only)
      expect(Object.keys(rules.topicPlayers)).toEqual([TOPIC]);
      const { payloads, phases } = play(module as GameModule<unknown>, built.snapshot, players, 40);
      expect(leaks(JSON.stringify(built.snapshot)).length).toBeGreaterThan(0); // the scanner does find the rules where they are (server-side)
      expect(phases.size).toBeGreaterThanOrEqual(4); // setup + several rounds' phases really ran
      expect(payloads.length).toBeGreaterThan(40);
      const found = new Set(payloads.flatMap(leaks));
      expect([...found]).toEqual([]);
    });
  }
});
