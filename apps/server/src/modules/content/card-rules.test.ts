import { describe, expect, it } from 'vitest';
import { CARD_ID_PATTERN, cahPickFor, validateCardFields } from './card-rules';

const fields = (issues: { field: string }[]) => issues.map((i) => i.field);

describe('validateCardFields', () => {
  it('accepts valid cards of every type', () => {
    expect(validateCardFields('cah', 'black', { text: 'Why ___?', tone: 'general' })).toEqual([]);
    expect(validateCardFields('cah', 'white', { text: 'X', tone: 'dark', fillTiming: 'reveal' })).toEqual([]);
    expect(validateCardFields('meme', 'caption', { text: 'When {player} tests' })).toEqual([]);
    expect(validateCardFields('meme', 'photo', { photo: 'id' })).toEqual([]);
    expect(validateCardFields('quiplash', 'prompt', { text: 'P', safetyQuips: ['a'] })).toEqual([]);
    expect(validateCardFields('herd', 'question', { text: 'Q?' })).toEqual([]);
    expect(validateCardFields('fishy', 'question', { text: 'Q?', answer: 'A' })).toEqual([]);
    expect(validateCardFields('wavelength', 'spectrum', { leftEnd: 'Not {player}-like', rightEnd: 'Very {player}-like' })).toEqual([]);
    expect(validateCardFields('wavelength', 'warmup', { leftEnd: 'a', rightEnd: 'b', clue: 'c', targetPercent: 35 })).toEqual([]);
    expect(validateCardFields('eay', 'question', { text: "{player}'s fear?" })).toEqual([]);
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

  it('CAH: tone required, max 2 blanks, pick matches blanks', () => {
    expect(fields(validateCardFields('cah', 'white', { text: 'x' }))).toContain('tone');
    expect(fields(validateCardFields('cah', 'white', { text: 'x', tone: 'spicy' }))).toContain('tone');
    expect(fields(validateCardFields('cah', 'black', { text: '___ ___ ___', tone: 'general' }))).toContain('text');
    expect(fields(validateCardFields('cah', 'black', { text: '___', tone: 'general', pick: 2 }))).toContain('pick');
    expect(fields(validateCardFields('herd', 'question', { text: 'x', tone: 'dark' }))).toContain('tone');
  });

  it('Quiplash needs 1–3 Safety Quips', () => {
    expect(fields(validateCardFields('quiplash', 'prompt', { text: 'P', safetyQuips: ['a', 'b', 'c', 'd'] }))).toContain('safetyQuips');
    expect(fields(validateCardFields('quiplash', 'prompt', { text: 'P', safetyQuips: [] }))).toContain('safetyQuips');
  });

  it('warm-up target must be 0–100', () => {
    expect(fields(validateCardFields('wavelength', 'warmup', { leftEnd: 'a', rightEnd: 'b', clue: 'c', targetPercent: 120 }))).toContain('targetPercent');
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
