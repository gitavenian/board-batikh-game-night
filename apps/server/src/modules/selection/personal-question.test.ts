import { describe, expect, it } from 'vitest';
import { seededRng } from '../engine/random';
import { acceptPersonalQuestion, personalQuestionPublic, pickPersonalWriter } from './personal-question';

describe('Sounds Fishy personal question (temporary, structured rules only)', () => {
  it('writer: random, never the Guesser, never an unavailable player', () => {
    const rng = seededRng(1);
    const picks = new Set(Array.from({ length: 50 }, () => pickPersonalWriter(['g', 'a', 'b', 'c'], 'g', ['c'], rng)));
    expect([...picks].sort()).toEqual(['a', 'b']);
    expect(pickPersonalWriter(['g'], 'g', [], rng)).toBeNull();
  });
  it('only the chosen writer; question + answer required; answer stays out of the public part', () => {
    expect(acceptPersonalQuestion('p1', 'a', 'b', { question: 'Q?', answer: 'A' })).toEqual({ ok: false, code: 'notYourTurn' });
    expect(acceptPersonalQuestion('p1', 'a', 'a', { question: '  ', answer: 'A' })).toEqual({ ok: false, code: 'invalidPayload' });
    const r = acceptPersonalQuestion('p1', 'a', 'a', { question: ' Synthetic personal? ', answer: ' SECRET ', extra: 'ignored' });
    expect(r).toEqual({ ok: true, value: { kind: 'personal', ref: 'p1', writer: 'a', question: 'Synthetic personal?', answer: 'SECRET' } });
    if (r.ok) expect(JSON.stringify(personalQuestionPublic(r.value))).not.toMatch(/SECRET|writer/);
  });
});
