import { describe, expect, it } from 'vitest';
import { buildScoreRows, tallyWins } from './scoreboard';

const p = (id: string) => ({ playerId: id, name: `Synthetic ${id}`, color: '#101010', photoUrl: null });

describe('lobby scoreboard rows', () => {
  it('ranks by wins, ties share a rank (dense: 1, 1, 2, 2), no-wins players listed separately', () => {
    const wins = tallyWins([
      { gameKey: 'cah', winners: ['a'] },
      { gameKey: 'quiplash', winners: ['a'] },
      { gameKey: 'herd', winners: ['b'] },
      { gameKey: 'eay', winners: ['c'] },
      { gameKey: 'meme', winners: [], cancelled: true },
      { gameKey: 'cah', winners: ['d'] },
      { gameKey: 'cah', winners: ['d'] },
    ]);
    const { rows, noWins } = buildScoreRows(['a', 'b', 'c', 'd', 'e', 'f'].map(p), wins);
    expect(rows.map((r) => [r.playerId, r.rank, r.wins])).toEqual([
      ['a', 1, 2],
      ['d', 1, 2],
      ['b', 2, 1],
      ['c', 2, 1],
    ]);
    expect(rows.find((r) => r.playerId === 'd')!.stickers).toEqual([{ gameKey: 'cah', count: 2 }]);
    expect(rows.find((r) => r.playerId === 'a')!.stickers.map((s) => s.gameKey)).toEqual(['cah', 'quiplash']);
    expect(noWins.map((n) => n.playerId)).toEqual(['e', 'f']);
  });
  it('a game won by a team counts once per winner; empty night → everyone in No wins yet', () => {
    expect(tallyWins([{ gameKey: 'wavelength', winners: ['a', 'b', 'a'] }]).get('a')).toEqual({ wavelength: 1 });
    expect(buildScoreRows([p('x')], new Map()).rows).toEqual([]);
  });
});
