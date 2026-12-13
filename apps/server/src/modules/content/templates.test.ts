import { describe, expect, it } from 'vitest';
import { countBlanks, fillTemplate, isolateName, nameForLanguage, parseTemplate, type TemplatePlayer } from './templates';

const he: TemplatePlayer = { names: { en: 'Tester Alpha', ar: 'مختبر ألف', hy: 'Փորձարկող Ա' }, pronoun: 'he' };
const she: TemplatePlayer = { names: { en: 'Tester Bravo', ar: null, hy: '' }, pronoun: 'she' };

describe('parseTemplate', () => {
  it('finds name and gender slots', () => {
    const parsed = parseTemplate('{player} met {player2} and lost {player2:his|her} keys');
    expect(parsed.issues).toEqual([]);
    expect(parsed.slots).toEqual([1, 2]);
    expect(parsed.tokens.filter((t) => t.kind !== 'text')).toHaveLength(3);
  });

  it('plain text has no slots', () => {
    expect(parseTemplate('No players here').slots).toEqual([]);
  });

  it('flags malformed placeholders', () => {
    expect(parseTemplate('{player').issues[0]?.code).toBe('unbalancedBrace');
    expect(parseTemplate('oops }').issues[0]?.code).toBe('unbalancedBrace');
    expect(parseTemplate('{name}').issues[0]?.code).toBe('unknownPlaceholder');
    expect(parseTemplate('{player1}').issues[0]?.code).toBe('badSlot');
    expect(parseTemplate('{player:his|}').issues[0]?.code).toBe('emptyGenderForm');
  });
});

describe('fillTemplate', () => {
  it('fills names in the card language with English fallback', () => {
    expect(fillTemplate('{player} & {player2}', { 1: he, 2: she }, 'ar')).toBe('مختبر ألف & \u2068Tester Bravo\u2069');
    expect(fillTemplate('{player}', { 1: he }, 'hy')).toBe('Փորձարկող Ա');
    expect(fillTemplate('{player}', { 1: she }, 'hy')).toBe('Tester Bravo');
  });

  it('picks the he/she form of the slot player', () => {
    expect(fillTemplate('{player} {player:يحكي|تحكي}', { 1: she }, 'ar')).toBe('\u2068Tester Bravo\u2069 تحكي');
    expect(fillTemplate('{player2:his|her} mom', { 2: he }, 'en')).toBe('his mom');
  });

  it('throws when a slot has no player or the template is invalid', () => {
    expect(() => fillTemplate('{player2}', { 1: he }, 'en')).toThrow(/slot 2/);
    expect(() => fillTemplate('{bad}', {}, 'en')).toThrow(/Invalid template/);
  });

  it('nameForLanguage falls back to English', () => {
    expect(nameForLanguage(she, 'ar')).toBe('Tester Bravo');
    expect(nameForLanguage(he, 'en')).toBe('Tester Alpha');
  });
});

describe('countBlanks', () => {
  it('counts runs of three or more underscores', () => {
    expect(countBlanks('No blank')).toBe(0);
    expect(countBlanks('One ___ here')).toBe(1);
    expect(countBlanks('___ and _____')).toBe(2);
    expect(countBlanks('snake_case __ not blanks')).toBe(0);
  });
});

describe('bidi isolation of names in Arabic cards (2026-12-13)', () => {
  const p = (en: string, ar: string | null): TemplatePlayer => ({ names: { en, ar, hy: null }, pronoun: 'he' });
  it('wraps a Latin fallback name in FSI/PDI only inside Arabic text', () => {
    expect(fillTemplate('سؤال {player}؟', { 1: p('Tester Alpha', null) }, 'ar')).toBe('سؤال \u2068Tester Alpha\u2069؟');
    expect(fillTemplate('سؤال {player}؟', { 1: p('Tester Alpha', 'اختبار') }, 'ar')).toBe('سؤال اختبار؟');
    expect(fillTemplate('Hello {player}!', { 1: p('Tester Alpha', null) }, 'en')).toBe('Hello Tester Alpha!');
    expect(fillTemplate('Բարեւ {player}։', { 1: p('Tester 2', null) }, 'hy')).toBe('Բարեւ Tester 2։');
  });
  it('isolates Latin names with digits in Arabic only', () => {
    expect(isolateName('Player 7', 'ar')).toBe('\u2068Player 7\u2069');
    expect(isolateName('Player 7', 'en')).toBe('Player 7');
  });
});
