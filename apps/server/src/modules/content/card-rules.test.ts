import type { GameKey } from '@board-batikh/shared';
import { describe, expect, it } from 'vitest';
import { CARD_ID_PATTERN, cahPickFor, validateCardFields } from './card-rules';

const fields = (issues: { field: string }[]) => issues.map((i) => i.field);

describe('validateCardFields', () => {
  it('accepts valid cards of every type', () => {
    expect(validateCardFields('cah', 'black', { text: 'Why ___?', tone: 'general' })).toEqual([]);
    expect(validateCardFields('cah', 'white', { text: 'X', tone: 'dark', fillTiming: 'reveal' })).toEqual([]);
    expect(validateCardFields('meme', 'caption', { text: 'When {player} tests', tone: 'personal' })).toEqual([]);
    expect(validateCardFields('meme', 'photo', { photo: 'id' })).toEqual([]);
    expect(validateCardFields('quiplash', 'prompt', { text: 'P', safetyQuips: ['a'], tone: 'general' })).toEqual([]);
    expect(validateCardFields('herd', 'question', { text: 'Q?', tone: 'family' })).toEqual([]);
    expect(validateCardFields('fishy', 'question', { text: 'Q?', answer: 'A' })).toEqual([]);
    expect(validateCardFields('wavelength', 'spectrum', { leftEnd: 'Not {player}-like', rightEnd: 'Very {player}-like' })).toEqual([]);
    expect(validateCardFields('wavelength', 'warmup', { leftEnd: 'a', rightEnd: 'b', clue: 'c', targetPercent: 35 })).toEqual([]);
    expect(validateCardFields('eay', 'question', { text: "{player}'s fear?", tone: 'dark' })).toEqual([]);
    expect(validateCardFields('eay', 'helpTopic', { text: 'Topic' })).toEqual([]);
  });

  it('rejects unknown card types and Hues content', () => {
    expect(fields(validateCardFields('cah', 'photo', { text: 'x' }))).toEqual(['cardType']);
    expect(fields(validateCardFields('hues', 'question', { text: 'x' }))).toEqual(['cardType']);
  });

  it('requires fields and rejects fields of other card types', () => {
    expect(fields(validateCardFields('fishy', 'question', { text: 'Q?' }))).toContain('answer');
    expect(fields(validateCardFields('herd', 'question', { text: 'Q', answer: 'nope' }))).toContain('answer');
  });

  it('CAH: tone required, max 2 blanks, pick matches blanks (none/one blank → 1, two → 2)', () => {
    expect(fields(validateCardFields('cah', 'white', { text: 'x' }))).toContain('tone');
    expect(fields(validateCardFields('cah', 'white', { text: 'x', tone: 'spicy' }))).toContain('tone');
    expect(fields(validateCardFields('cah', 'black', { text: '___ ___ ___', tone: 'general' }))).toContain('text');
    expect(fields(validateCardFields('cah', 'black', { text: '___', tone: 'general', pick: 2 }))).toContain('pick');
    expect(validateCardFields('cah', 'black', { text: 'No blank?', tone: 'general', pick: 1 })).toEqual([]);
    expect(validateCardFields('cah', 'black', { text: '___ and ___.', tone: 'general', pick: 2 })).toEqual([]);
  });

  it('tone marks per card type (approved 2026-12-07)', () => {
    const cases: [GameKey, string, { safetyQuips?: string[] }][] = [
      ['cah', 'white', {}],
      ['herd', 'question', {}],
      ['meme', 'caption', {}],
      ['quiplash', 'prompt', { safetyQuips: ['a'] }],
    ];
    for (const [game, type, extra] of cases) {
      expect(fields(validateCardFields(game, type, { text: 'x', ...extra }))).toContain('tone'); // required
      expect(validateCardFields(game, type, { text: 'x', tone: 'personal', ...extra })).toEqual([]); // all 4 tones
    }
    expect(fields(validateCardFields('eay', 'question', { text: 'x' }))).toContain('tone');
    expect(fields(validateCardFields('eay', 'question', { text: 'x', tone: 'personal' }))).toContain('tone'); // 3 tones only
    expect(fields(validateCardFields('eay', 'helpTopic', { text: 'x', tone: 'general' }))).toContain('tone'); // no tone
    expect(fields(validateCardFields('meme', 'photo', { photo: 'id', tone: 'general' }))).toContain('tone');
    // Sounds Fishy and Wavelength: no tone rule invented — unchanged (none).
    expect(fields(validateCardFields('fishy', 'question', { text: 'Q?', answer: 'A', tone: 'dark' }))).toContain('tone');
    expect(validateCardFields('fishy', 'question', { text: 'Q?', answer: 'A' })).toEqual([]);
  });

  it('Quiplash needs 1–3 Safety Quips', () => {
    expect(fields(validateCardFields('quiplash', 'prompt', { text: 'P', safetyQuips: ['a', 'b', 'c', 'd'] }))).toContain('safetyQuips');
    expect(fields(validateCardFields('quiplash', 'prompt', { text: 'P', safetyQuips: [] }))).toContain('safetyQuips');
  });

  it('warm-up target must be 0–100', () => {
    expect(fields(validateCardFields('wavelength', 'warmup', { leftEnd: 'a', rightEnd: 'b', clue: 'c', targetPercent: 120 }))).toContain('targetPercent');
    expect(fields(validateCardFields('wavelength', 'warmup', { leftEnd: 'a', rightEnd: 'b', clue: 'c', targetPercent: -1 }))).toContain('targetPercent');
  });

  it('warm-up target must be a whole number (0 and 100 allowed)', () => {
    const warm = (targetPercent: number) => fields(validateCardFields('wavelength', 'warmup', { leftEnd: 'a', rightEnd: 'b', clue: 'c', targetPercent }));
    expect(warm(35.5)).toContain('targetPercent');
    expect(warm(Number.NaN)).toContain('targetPercent');
    expect(warm(0)).toEqual([]);
    expect(warm(100)).toEqual([]);
    expect(warm(42)).toEqual([]);
  });

  it('fill timing only on hand cards', () => {
    expect(fields(validateCardFields('herd', 'question', { text: 'x', fillTiming: 'reveal' }))).toContain('fillTiming');
  });

  it('templates: syntax checked; not allowed where the writer must not be random', () => {
    expect(fields(validateCardFields('herd', 'question', { text: '{player1} x' }))).toContain('text');
    expect(fields(validateCardFields('fishy', 'question', { text: 'About {player}?', answer: 'a' }))).toContain('text');
  });

  it('pick and card ID helpers', () => {
    expect(cahPickFor('none')).toBe(1);
    expect(cahPickFor('___ and ___')).toBe(2);
    for (const id of ['EG-B001', 'AR-W012', 'HY-B100', 'WM-PG-001']) expect(CARD_ID_PATTERN.test(id)).toBe(true);
    for (const id of ['eg-b001', 'EGB001', 'EG B001', 'EG-']) expect(CARD_ID_PATTERN.test(id)).toBe(false);
  });
});
