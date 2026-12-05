import { describe, expect, it } from 'vitest';
import { countBlanks, fillTemplate, nameForLanguage, parseTemplate, type TemplatePlayer } from './templates';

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
    expect(fillTemplate('{player} & {player2}', { 1: he, 2: she }, 'ar')).toBe('مختبر ألف & Tester Bravo');
    expect(fillTemplate('{player}', { 1: he }, 'hy')).toBe('Փորձարկող Ա');
    expect(fillTemplate('{player}', { 1: she }, 'hy')).toBe('Tester Bravo');
  });

  it('picks the he/she form of the slot player', () => {
    expect(fillTemplate('{player} {player:يحكي|تحكي}', { 1: she }, 'ar')).toBe('Tester Bravo تحكي');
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
