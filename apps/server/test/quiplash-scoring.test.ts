import { describe, expect, it } from 'vitest';
import { buildViews, createLiveGame, dispatch, restoreAfterCrash, seededRng, type Actor, type EngineCommand, type LiveGame } from '../src/modules/engine';
import { quiplashGame, type QuiplashState } from '../src/modules/games/quiplash/quiplash';
import { EMPTY_RESTRICTIONS, type ContentSnapshot, type SnapshotCard } from '../src/modules/selection/types';

/**
 * Quiplash scoring chain, end to end through the shared engine (owner request 2026-12-12: scoreboard discrepancy).
 * Whole games are played with seeded random votes; the EXPECTED totals come from an independent oracle written
 * from the approved formula (decisions.md §6 + QL-1…3), and answer authorship is learned only from each author's
 * own phone view (never from server state). After every reveal, scoreboard and final the authoritative
 * live.scores, the projector view and the phones must all equal the oracle. SYNTHETIC prompts only.
 */
type Opts = {
  n: number;
  seed: number;
  bonus?: boolean;
  rounds?: number;
  same?: boolean; // every answer text identical
  restartEvery?: number; // restore-after-crash + Resume every k-th step
  skipVoteAt?: number; // ⚙️ Skip during the vote of this matchup (global index) → nobody scores it
  skipRevealAt?: number; // ⚙️ Skip during the reveal → points already given stay
  voterLeavesAt?: number; // a voter leaves before voting in this matchup
  authorLeavesInWriting?: boolean; // one player leaves during round-1 writing (never submits)
  abstain?: number; // probability a voter does not vote (missing vote = no vote)
  pattern?: 'random' | 'unanimous' | 'tie' | 'none';
};

const card = (i: number): SnapshotCard => ({ id: `c${i}`, cardId: `SY-QS${i}`, game: 'quiplash', cardType: 'prompt', language: 'en', tone: null, fields: { text: `Synthetic scoring prompt ${i}`, safetyQuips: [`SAFE-${i}-A`, `SAFE-${i}-B`] }, fillTiming: null, translationAr: null, slots: [] });
const snapFor = (players: string[]): ContentSnapshot => ({ game: 'quiplash', playthroughId: 'pt', players: players.map((id) => ({ id, names: { en: `Name-${id}` }, pronoun: 'he' })), cards: Array.from({ length: 120 }, (_, i) => card(i)), restrictions: EMPTY_RESTRICTIONS, recentShown: [], shownTonight: [], nameHistory: {}, seenBy: {}, askedAbout: {} });
const pl = (id: string): Actor => ({ kind: 'player', playerId: id });
const SYS: Actor = { kind: 'system' };
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loose test access to view objects
type View = Record<string, any>;
const HOST: Actor = { kind: 'host' };

/** Independent oracle (approved formula): % of votes cast, rounded → ×10 × round; all cast votes → +250 × round. */
function oracleMatchup(counts: Record<string, number>, round: number, bonus: boolean): Record<string, number> {
  const cast = Object.values(counts).reduce((a, b) => a + b, 0);
  const out: Record<string, number> = {};
  for (const [author, c] of Object.entries(counts)) {
    out[author] = cast ? Math.round((c * 100) / cast) * 10 * round : 0;
    if (bonus && cast > 0 && c === cast) out[author]! += 250 * round;
  }
  return out;
}

function play(o: Opts) {
  const players = Array.from({ length: o.n }, (_, i) => `p${i + 1}`);
  const rounds = o.rounds ?? 2;
  const bonus = o.bonus ?? true;
  let now = 50_000_000 + o.seed;
  const r0 = seededRng(o.seed * 7 + 1);
  const rng = () => r0.next();
  const rand = (k: number) => Math.floor(rng() * k);
  const content = snapFor(players);
  const deps = () => ({ now, rng: seededRng(o.seed), content });
  const res = (l: LiveGame<QuiplashState>, actor: Actor, cmd: EngineCommand) => dispatch(quiplashGame, l, actor, cmd, deps());
  const run = (l: LiveGame<QuiplashState>, actor: Actor, cmd: EngineCommand) => {
    const r = res(l, actor, cmd);
    if (!r.ok) throw new Error(`refused ${cmd.type}: ${r.code}`);
    return r.live;
  };
  const tick = (l: LiveGame<QuiplashState>, ms: number) => ((now += ms), run(l, SYS, { type: 'tick' }));
  let live = createLiveGame(quiplashGame, { players, joinOrder: players, starter: null, settings: { rounds, perPlayer: 2, writeSeconds: 90, voteSeconds: 15, finalVotes: 3, resultSeconds: 7, bonus, showExample: true } }, deps());
  const views = (l: LiveGame<QuiplashState>) => buildViews(quiplashGame, l, { now, players: l.players.map((id) => ({ id }) as never) });
  const g = (l: LiveGame<QuiplashState>, p: string) => views(l).players[p]?.game?.game as View | undefined;
  const proj = (l: LiveGame<QuiplashState>) => views(l).projector.game!.game as View;
  const expected: Record<string, number> = Object.fromEntries(players.map((p) => [p, 0]));
  const inGame = new Set(players);
  let step = 0;
  const maybeRestart = () => {
    step += 1;
    if (!o.restartEvery || step % o.restartEvery) return;
    live = restoreAfterCrash(JSON.parse(JSON.stringify(live)), quiplashGame);
    expect(live.scores).toEqual(expect.objectContaining(Object.fromEntries([...inGame].map((p) => [p, expected[p]]))));
    live = run(live, pl([...inGame][0]!), { type: 'resume' });
  };
  const checkScores = (where: string) => {
    for (const p of inGame) expect(live.scores[p] ?? 0, `${where}: server score of ${p}`).toBe(expected[p]);
    const ps = proj(live).scores as Record<string, number>;
    for (const p of inGame) expect(ps[p] ?? 0, `${where}: projector score of ${p}`).toBe(expected[p]);
  };

  live = run(live, pl(players[rand(players.length)]!), { type: 'next' });
  let mGlobal = 0;
  for (let round = 1; round <= rounds; round++) {
    expect(live.state.stage).toBe('writing');
    const roundStart = { ...expected };
    // ── writing (answers keyed by MY prompt ids from my own phone view)
    const leaver = o.authorLeavesInWriting && round === 1 ? players[o.n - 1]! : null;
    if (leaver) {
      live = run(live, pl(leaver), { type: 'leave' });
      inGame.delete(leaver);
    }
    const silent = o.n > 3 && !o.same ? [...inGame][rand(inGame.size)]! : null; // one player never submits → draft/Safety Quip on timeout
    for (const p of inGame) {
      if (p === silent) continue;
      const prompts = g(live, p)!.prompts as { id: string }[];
      expect(prompts.length).toBeGreaterThan(0);
      live = run(live, pl(p), { type: 'submit', payload: { answers: Object.fromEntries(prompts.map((x) => [x.id, { text: o.same ? 'SAME' : `T-${p}-${x.id}` }])) } });
      expect(res(live, pl(p), { type: 'submit', payload: { answers: {} } }).ok).toBe(false); // duplicate submit refused
      maybeRestart();
    }
    live = silent ? tick(live, 91_000) : tick(live, 3_500);
    // ── matchups
    while (live.state.stage === 'vote') {
      const mNo = proj(live).matchupNo as number;
      // authorship learned ONLY from each author's own phone (the one answer it can see)
      const authorOf: Record<string, string> = {};
      const voters: string[] = [];
      for (const p of inGame) {
        const m = g(live, p)!.matchup as { mine: boolean; answers: { id: string }[] };
        if (m.mine) authorOf[m.answers[0]!.id] = p;
        else voters.push(p);
      }
      const ids = (proj(live).matchup.answers as { id: string }[]).map((a) => a.id);
      expect(ids).toHaveLength(2);
      for (const id of ids) if (!authorOf[id]) authorOf[id] = '(departed)';
      if (o.skipVoteAt === mGlobal) {
        live = run(live, HOST, { type: 'skipRound' });
        mGlobal += 1;
        checkScores(`after skipping matchup ${mGlobal} during the vote`);
        continue;
      }
      if (o.voterLeavesAt === mGlobal && voters.length > 1) {
        const out = voters.pop()!;
        live = run(live, pl(out), { type: 'leave' });
        inGame.delete(out);
      }
      const counts: Record<string, number> = Object.fromEntries(ids.map((id) => [authorOf[id]!, 0]));
      let missing = false;
      voters.forEach((v, i) => {
        const pattern = o.pattern ?? 'random';
        if (pattern === 'none' || (pattern === 'random' && o.abstain && rng() < o.abstain)) return void (missing = true);
        const mine = g(live, v)!.matchup.answers as { id: string }[];
        const pick = pattern === 'unanimous' ? ids[0]! : pattern === 'tie' ? ids[i % 2]! : mine[rand(2)]!.id;
        live = run(live, pl(v), { type: 'submit', payload: { answer: pick } });
        expect(res(live, pl(v), { type: 'submit', payload: { answer: pick } }).ok).toBe(false); // duplicate vote refused
        counts[authorOf[pick]!]! += 1;
      });
      maybeRestart();
      live = missing || !voters.length ? tick(live, 15_100) : tick(live, 3_500);
      expect(live.state.stage).toBe('reveal');
      const gain = oracleMatchup(counts, round, bonus);
      for (const [a, pts] of Object.entries(gain)) if (inGame.has(a)) expected[a] = (expected[a] ?? 0) + pts; // a departed author scores nothing
      checkScores(`reveal of matchup ${mNo} (round ${round})`);
      // projector reveal shows the same authors + points; the author's phone shows its own points
      for (const a of proj(live).matchup.answers as { id: string; author: string; points: number }[]) {
        expect(a.author === authorOf[a.id] || authorOf[a.id] === '(departed)').toBe(true);
        if (inGame.has(a.author)) {
          expect(a.points).toBe(gain[a.author]);
          expect(g(live, a.author)!.matchup.myPoints).toBe(gain[a.author]);
        }
      }
      // extra ticks / restarts never pay twice
      expect(res(live, SYS, { type: 'tick' }).ok).toBe(false); // nothing due → refused, never re-scored
      maybeRestart();
      checkScores('after repeated ticks');
      if (o.skipRevealAt === mGlobal) live = run(live, HOST, { type: 'skipRound' });
      else live = tick(live, 9_200);
      mGlobal += 1;
      checkScores('after leaving the reveal');
    }
    expect(live.state.stage).toBe('scoreboard');
    expect(proj(live).roundStart).toEqual(expect.objectContaining(Object.fromEntries([...inGame].map((p) => [p, roundStart[p]]))));
    checkScores(`scoreboard after round ${round}`);
    maybeRestart();
    live = tick(live, 7_100);
  }
  // ── final round: stackable votes, never your own
  expect(live.state.stage).toBe('finalWrite');
  for (const p of inGame) live = run(live, pl(p), { type: 'submit', payload: { text: o.same ? 'SAME' : `F-${p}` } });
  live = tick(live, 3_500);
  const allIds = (proj(live).final.answers as { id: string }[]).map((a) => a.id);
  const fAuthor: Record<string, string> = {};
  const fCounts: Record<string, number> = {};
  for (const p of inGame) {
    const visible = (g(live, p)!.final.answers as { id: string }[]).map((a) => a.id);
    const own = allIds.filter((id) => !visible.includes(id));
    expect(own).toHaveLength(1); // exactly my own answer is hidden from me
    fAuthor[own[0]!] = p;
  }
  for (const p of inGame) {
    const visible = (g(live, p)!.final.answers as { id: string }[]).map((a) => a.id);
    const votes: Record<string, number> = {};
    // owner 2026-12-13 (clarification B): exactly 4 players → 2 votes each; 5+ → the setting (3 here)
    const each = (g(live, p)!.settings as { finalVotes: number }).finalVotes;
    expect(each).toBe(inGame.size <= 4 ? 2 : 3);
    for (let k = 0; k < each; k++) {
      const id = visible[rand(visible.length)]!;
      votes[id] = (votes[id] ?? 0) + 1;
    }
    live = run(live, pl(p), { type: 'submit', payload: { votes } });
    for (const [id, c] of Object.entries(votes)) fCounts[fAuthor[id]!] = (fCounts[fAuthor[id]!] ?? 0) + c;
  }
  maybeRestart();
  live = tick(live, 3_500);
  expect(live.state.stage).toBe('finalReveal');
  for (const [a, c] of Object.entries(fCounts)) expected[a] = (expected[a] ?? 0) + c * 100 * (rounds + 1);
  checkScores('final reveal');
  for (const p of inGame) expect(g(live, p)!.final.myPoints).toBe((fCounts[p] ?? 0) * 100 * (rounds + 1));
  live = tick(live, 7_000 + 900 * inGame.size + 100);
  const best = Math.max(...[...inGame].map((p) => expected[p]!));
  const top = [...inGame].filter((p) => expected[p] === best);
  if (top.length === 1) expect(live.finished?.winners).toEqual(top);
  else {
    expect(live.state.stage).toBe('tbWrite');
    expect([...live.state.tied].sort()).toEqual([...top].sort());
  }
  checkScores('end');
  return { live, expected };
}

describe('Quiplash scoring chain — server is the single source of truth', () => {
  for (const n of [4, 6, 9])
    for (let seed = 1; seed <= 12; seed++)
      it(`${n} players · seed ${seed} · random votes with missing votes${seed % 3 === 0 ? ' · restarts' : ''}${seed % 4 === 0 ? ' · bonus off' : ''}`, () => {
        play({ n, seed, abstain: 0.2, bonus: seed % 4 !== 0, restartEvery: seed % 3 === 0 ? 3 : undefined });
      });

  it('identical answers by different players keep their own authors and points', () => {
    for (const n of [4, 6, 9]) play({ n, seed: 40 + n, same: true });
  });
  it('unanimous votes → QUIPLASH! bonus (round 2 doubled); bonus off → plain 1000 × round', () => {
    const on = play({ n: 4, seed: 51, pattern: 'unanimous' });
    const off = play({ n: 4, seed: 51, pattern: 'unanimous', bonus: false });
    expect(Object.values(on.expected).reduce((a, b) => a + b, 0)).toBeGreaterThan(Object.values(off.expected).reduce((a, b) => a + b, 0));
  });
  it('tied votes (50 / 50) and zero votes (nobody votes → nobody scores)', () => {
    play({ n: 4, seed: 52, pattern: 'tie' });
    play({ n: 9, seed: 53, pattern: 'tie' });
    play({ n: 4, seed: 54, pattern: 'none' });
  });
  it('one round only and three rounds (×3 multiplier, final 400 per vote)', () => {
    play({ n: 4, seed: 55, rounds: 1 });
    play({ n: 5, seed: 56, rounds: 3 });
  });
  it('⚙️ Skip during a vote throws the matchup away; Skip after the reveal keeps its points', () => {
    play({ n: 4, seed: 57, skipVoteAt: 1 });
    play({ n: 4, seed: 58, skipRevealAt: 2 });
    play({ n: 9, seed: 59, skipVoteAt: 0, skipRevealAt: 5 });
  });
  it('departures: a voter leaves before voting; an author leaves while writing (their prompts get Safety Quips, they score nothing)', () => {
    play({ n: 5, seed: 60, voterLeavesAt: 1 });
    play({ n: 5, seed: 61, authorLeavesInWriting: true });
    play({ n: 9, seed: 62, authorLeavesInWriting: true, voterLeavesAt: 3, restartEvery: 4 });
  });
  it('restart after every couple of actions never changes or duplicates a score', () => {
    for (const n of [4, 6, 9]) play({ n, seed: 70 + n, restartEvery: 2, abstain: 0.3 });
  });
});
