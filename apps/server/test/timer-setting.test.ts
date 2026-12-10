import { describe, expect, it } from 'vitest';
import { buildViews, createLiveGame, dispatch, seededRng, type LiveGame } from '../src/modules/engine';
import { checkSetting } from '../src/modules/engine/settings';
import { cahGame, CAH_SETTINGS, type CahState } from '../src/modules/games/cah/cah';
import { herdGame } from '../src/modules/games/herd/herd';
import { memeGame } from '../src/modules/games/meme/meme';

/**
 * Global "No limit" timer control (owner 2026-12-10): the authoritative value stays 'noLimit' (never a
 * big number); finite ranges and defaults are unchanged; a No-limit phase never times out, shows no
 * countdown and offers no +30 s. Synthetic data only.
 */
describe('timer settings: direct No limit', () => {
  it('every implemented game: each timer accepts No limit, keeps its finite range, refuses huge numbers', () => {
    for (const mod of [herdGame, cahGame, memeGame]) {
      for (const [key, spec] of Object.entries(mod.settingsSpec)) {
        if (spec.kind !== 'seconds') continue;
        expect(spec.allowNoLimit, `${mod.key}.${key}`).toBe(true);
        expect(checkSetting(mod.settingsSpec, key, 'noLimit')).toEqual({ ok: true, value: 'noLimit' });
        expect(checkSetting(mod.settingsSpec, key, spec.min).ok).toBe(true);
        expect(checkSetting(mod.settingsSpec, key, spec.max).ok).toBe(true);
        expect(checkSetting(mod.settingsSpec, key, spec.max + 1).ok).toBe(false);
        expect(checkSetting(mod.settingsSpec, key, 999_999).ok).toBe(false);
        expect(checkSetting(mod.settingsSpec, key, 'unlimited').ok).toBe(false);
      }
    }
    // defaults unchanged
    expect(CAH_SETTINGS.pickSeconds.default).toBe(60);
    expect(herdGame.settingsSpec.answerSeconds).toMatchObject({ default: 30, min: 10, max: 120 });
    expect(memeGame.settingsSpec.uploadSeconds).toMatchObject({ default: 60, min: 20, max: 180 });
  });

  it('a No-limit phase: no countdown, no automatic timeout, no +30 s; a finite phase keeps its timer', () => {
    const P = ['p1', 'p2', 'p3'];
    let now = 1_000_000;
    const deps = () => ({ now, rng: seededRng(3) });
    const make = (pickSeconds: number | 'noLimit'): LiveGame<CahState> =>
      createLiveGame(cahGame, { players: P, joinOrder: P, starter: 'p1', settings: { target: 3, handSize: 3, pickSeconds, writeSeconds: 60, options: 2, swapHand: false, swaps: 1, writeMode: 'slot', blankCards: 1, showExample: false } }, deps());
    // no content → the judge writes a black card, then the playing phase uses the pick timer
    const toPlaying = (live: LiveGame<CahState>) => {
      let l = dispatch(cahGame, live, { kind: 'player', playerId: 'p1' }, { type: 'next' }, deps());
      if (!l.ok) throw new Error(l.code);
      l = dispatch(cahGame, l.live, { kind: 'player', playerId: 'p1' }, { type: 'gameAction', action: { type: 'write' } }, deps());
      if (!l.ok) throw new Error(l.code);
      l = dispatch(cahGame, l.live, { kind: 'player', playerId: 'p1' }, { type: 'submit', payload: { text: 'Synthetic ___.' } }, deps());
      if (!l.ok) throw new Error(l.code);
      now += 3100;
      l = dispatch(cahGame, l.live, { kind: 'system' }, { type: 'tick' }, deps());
      if (!l.ok) throw new Error(l.code);
      return l.live;
    };
    const unlimited = toPlaying(make('noLimit'));
    expect(unlimited.state.stage).toBe('playing');
    expect(unlimited.timer.kind).toBe('noLimit');
    const view = buildViews(cahGame, unlimited, { now, players: P.map((id) => ({ id }) as never) });
    expect(view.projector.timer).toMatchObject({ kind: 'noLimit' });
    expect(JSON.stringify(view.projector.timer)).not.toMatch(/endsAt|remaining/);
    expect(dispatch(cahGame, unlimited, { kind: 'player', playerId: 'p2' }, { type: 'addTime' }, deps()).ok).toBe(false);
    now += 24 * 60 * 60 * 1000; // a day later: still no timeout
    expect(dispatch(cahGame, unlimited, { kind: 'system' }, { type: 'tick' }, deps()).ok).toBe(false);
    const finite = toPlaying(make(60));
    expect(finite.timer.kind).toBe('running');
    expect(dispatch(cahGame, finite, { kind: 'player', playerId: 'p2' }, { type: 'addTime' }, deps()).ok).toBe(true);
  });
});
