import { describe, expect, it } from 'vitest';
import { seededRng } from '../engine/random';
import { acceptCombination, checkWavelengthSetup, countDrawable, drawCards, excludeCard, markAsked, markSeen, newDeckState, pickDraw, releaseDraw, WAVELENGTH_REGULAR_TYPES } from './deck';
import { cardEligible, toneFilterAllowed, validatePackSelection, type PackInfo } from './eligibility';
import { cardAllowedFor, displayValid, pairKey, validAssignments } from './names';
import { usableArabicTranslation } from './translation';
import { EMPTY_RESTRICTIONS, type CompiledRestrictions, type ContentSnapshot, type DeckState, type SnapshotCard } from './types';

// ---------------------------------------------------------------- synthetic fixtures only
const P = ['pa', 'pb', 'pc', 'pd'];
const players = P.map((id, i) => ({ id, names: { en: `Synth${i}`, ar: `سينث${i}`, hy: null }, pronoun: (i % 2 ? 'she' : 'he') as 'he' | 'she' }));

function card(id: string, over: Partial<SnapshotCard> = {}): SnapshotCard {
  return { id, cardId: `SY-${id.toUpperCase()}`, game: 'cah', cardType: 'black', language: 'en', tone: 'general', fields: { text: `Synthetic ${id} ___`, pick: 1 }, fillTiming: null, translationAr: null, slots: [], ...over };
}

function snap(cards: SnapshotCard[], over: Partial<ContentSnapshot> = {}): ContentSnapshot {
  return { game: 'cah', playthroughId: 'pt1', players, cards, restrictions: EMPTY_RESTRICTIONS, recentShown: [], shownTonight: [], nameHistory: {}, seenBy: {}, askedAbout: {}, ...over };
}
const rules = (r: Partial<CompiledRestrictions>): CompiledRestrictions => ({ ...EMPTY_RESTRICTIONS, ...r });
const rng = () => seededRng(7);

function drawOne(s: ContentSnapshot, st: DeckState, req: Parameters<typeof drawCards>[2]) {
  const r = drawCards(s, st, req, rng());
  if (!r.ok) throw new Error('exhausted');
  return r;
}

// ---------------------------------------------------------------- eligibility
describe('pack / language / tone eligibility', () => {
  const packs: PackInfo[] = [
    { id: 'en', game: 'cah', kind: 'cards', language: 'en', enabled: true },
    { id: 'ar', game: 'cah', kind: 'cards', language: 'ar', enabled: true },
    { id: 'off', game: 'cah', kind: 'cards', language: 'en', enabled: false },
    { id: 'qar', game: 'quiplash', kind: 'cards', language: 'ar', enabled: true },
  ];
  it('tone filters only where approved: CAH Arabic/Armenian, Quiplash Arabic', () => {
    expect([toneFilterAllowed('cah', 'ar'), toneFilterAllowed('cah', 'hy'), toneFilterAllowed('cah', 'en'), toneFilterAllowed('quiplash', 'ar'), toneFilterAllowed('quiplash', 'en'), toneFilterAllowed('herd', 'en'), toneFilterAllowed('eay', 'ar')]).toEqual([true, true, false, true, false, false, false]);
  });
  it('validates the selection', () => {
    expect(validatePackSelection('cah', packs, [])).toEqual(['noPacks']);
    expect(validatePackSelection('cah', packs, [{ pack: 'en', tones: ['dark'] }])).toEqual(['toneFilterNotAllowed']);
    expect(validatePackSelection('cah', packs, [{ pack: 'off' }, { pack: 'qar' }, { pack: 'nope' }]).sort()).toEqual(['packDisabled', 'unknownPack', 'wrongGame']);
    expect(validatePackSelection('cah', packs, [{ pack: 'ar', tones: [] }])).toEqual(['noTones']);
    expect(validatePackSelection('cah', packs, [{ pack: 'ar', tones: ['family', 'dark'] }, { pack: 'en' }])).toEqual([]);
  });
  it('filters by pack, enabled card and approved tone', () => {
    const pm = new Map(packs.map((p) => [p.id, p]));
    const sel = new Map([['ar', { pack: 'ar', tones: ['family' as const] }], ['en', { pack: 'en' }]]);
    const c = (pack: string, tone: 'family' | 'dark', enabled = true) => cardEligible({ pack, game: 'cah', enabled, tone }, 'cah', pm, sel);
    expect([c('ar', 'family'), c('ar', 'dark'), c('en', 'dark'), c('en', 'dark', false), c('off', 'family')]).toEqual([true, false, true, false, false]);
  });
});

describe('Arabic translations (auto + edited usable; missing/pending/invalid unavailable)', () => {
  const orig = { text: '{player} likes ___' };
  it('status and completeness', () => {
    expect(usableArabicTranslation('cah', 'black', orig, { text: '{player} يحب ___', status: 'auto' })).toEqual({ text: '{player} يحب ___' });
    expect(usableArabicTranslation('cah', 'black', orig, { text: '{player} يحب ___', status: 'edited' })).not.toBeNull();
    expect(usableArabicTranslation('cah', 'black', orig, { text: '{player} يحب ___', status: 'pending' })).toBeNull();
    expect(usableArabicTranslation('cah', 'black', orig, null)).toBeNull();
    expect(usableArabicTranslation('cah', 'black', orig, { text: 'بدون اسم', status: 'auto' })).toBeNull(); // slots differ
    expect(usableArabicTranslation('cah', 'black', orig, { text: '{player', status: 'auto' })).toBeNull(); // invalid template
    expect(usableArabicTranslation('fishy', 'question', { text: 'Q?', answer: 'A' }, { text: 'س؟', status: 'edited' })).toBeNull(); // incomplete
    expect(usableArabicTranslation('quiplash', 'prompt', { text: 'P', safetyQuips: ['a', 'b'] }, { text: 'ب', safetyQuips: ['أ'], status: 'auto' })).toBeNull();
  });
});

// ---------------------------------------------------------------- names + restrictions
describe('name assignment under private restrictions (never relaxed)', () => {
  const two = { card: 'c1', slots: [1, 2], names: null };
  it('different slots on one card are different people; fixed subject kept', () => {
    const all = validAssignments(EMPTY_RESTRICTIONS, P, [two]).map((s) => s[0]!);
    expect(all).toHaveLength(12);
    expect(all.every((a) => a[1] !== a[2])).toBe(true);
    expect(validAssignments(EMPTY_RESTRICTIONS, P, [two], { 1: 'pc' }).every((s) => s[0]![1] === 'pc')).toBe(true);
  });
  it('named-card and topic rules exclude names on that card only', () => {
    const r = rules({ notNamed: { c1: ['pa'] }, cardTopics: { c1: ['t1'] }, topicPlayers: { t1: ['pb'] } });
    const all = validAssignments(r, P, [two]).map((s) => s[0]!);
    expect(all.length).toBe(2); // only pc/pd remain
    expect(all.flatMap((a) => [a[1], a[2]]).every((p) => p === 'pc' || p === 'pd')).toBe(true);
    expect(validAssignments(r, P, [{ card: 'c2', slots: [1], names: null }])).toHaveLength(4); // other cards unaffected
  });
  it('duo rule: exactly two distinct people across the WHOLE display (either order); 3+ allowed', () => {
    const r = rules({ pairs: [pairKey('pb', 'pa')] });
    expect(displayValid(r, [{ card: 'c1', slots: [1, 2], names: { 1: 'pa', 2: 'pb' } }])).toBe(false);
    expect(displayValid(r, [{ card: 'c1', slots: [1, 2], names: { 1: 'pb', 2: 'pa' } }])).toBe(false);
    // combined CAH display: black names pa, white names pb → two people
    expect(displayValid(r, [{ card: 'b', slots: [1], names: { 1: 'pa' } }, { card: 'w', slots: [1], names: { 1: 'pb' } }])).toBe(false);
    expect(displayValid(r, [{ card: 'b', slots: [1, 2], names: { 1: 'pa', 2: 'pc' } }, { card: 'w', slots: [1], names: { 1: 'pb' } }])).toBe(true);
    // same person on black and white → one person
    expect(displayValid(r, [{ card: 'b', slots: [1], names: { 1: 'pa' } }, { card: 'w', slots: [1], names: { 1: 'pa' } }])).toBe(true);
  });
  it('subject, turn and recipient restrictions are independent (corrected scope)', () => {
    const r = rules({ notOnTurnOf: { c1: ['pa'] }, notNamed: { c4: ['pd'] }, cardTopics: { c2: ['t'] }, topicPlayers: { t: ['pb'] }, onlyRecipients: { c3: ['pc'] } });
    // explicit turn restriction only affects the turn holder
    expect([cardAllowedFor(r, 'c1', { turnPlayer: 'pa' }), cardAllowedFor(r, 'c1', { turnPlayer: 'pb' }), cardAllowedFor(r, 'c1', { subject: 'pa' })]).toEqual([false, true, true]);
    // a topic rule does NOT remove the card just because it's the restricted player's turn
    expect(cardAllowedFor(r, 'c2', { turnPlayer: 'pb' })).toBe(true);
    // …but it applies to the subject and to a personal suggestion's recipient
    expect([cardAllowedFor(r, 'c2', { subject: 'pb' }), cardAllowedFor(r, 'c2', { recipient: 'pb' }), cardAllowedFor(r, 'c2', { subject: 'pa' })]).toEqual([false, false, true]);
    // named-card rule applies to a subject without a {player} in the text
    expect([cardAllowedFor(r, 'c4', { subject: 'pd' }), cardAllowedFor(r, 'c4', { turnPlayer: 'pd' })]).toEqual([false, true]);
    // recipient allowlist (fails closed without a recipient)
    expect([cardAllowedFor(r, 'c3', { recipient: 'pc' }), cardAllowedFor(r, 'c3', { recipient: 'pa' }), cardAllowedFor(r, 'c3', { turnPlayer: 'pc' }), cardAllowedFor(r, 'c3')]).toEqual([true, false, false, false]);
  });
  it('personal father reference vs generic family joke: only the bound card is restricted (no text guessing)', () => {
    const r = rules({ cardTopics: { father: ['synthetic-father'] }, topicPlayers: { 'synthetic-father': ['pa'] } });
    const named = (card: string) => validAssignments(r, P, [{ card, slots: [1], names: null }]).map((s) => s[0]![1]);
    expect(named('father')).not.toContain('pa');
    expect(named('genericDadJoke')).toContain('pa');
    expect([cardAllowedFor(r, 'father', { subject: 'pa' }), cardAllowedFor(r, 'genericDadJoke', { subject: 'pa' }), cardAllowedFor(r, 'father', { turnPlayer: 'pa' })]).toEqual([false, true, true]);
  });
});

// ---------------------------------------------------------------- deck
describe('deck: repetition, strict history, exhaustion', () => {
  const cards = ['a', 'b', 'c', 'd', 'e'].map((id) => card(id));
  it('offers N, picking releases the others; a shown card never repeats in the playthrough', () => {
    const s = snap(cards);
    let st = newDeckState();
    const r = drawOne(s, st, { cardTypes: ['black'], count: 4 });
    expect(r.draws).toHaveLength(4);
    st = pickDraw(s, r.state, r.draws[0]!.drawId)!;
    expect(Object.keys(st.draws)).toEqual([r.draws[0]!.drawId]); // released options dropped from the saved state
    for (let i = 0; i < 4; i++) {
      const d = drawOne(s, st, { cardTypes: ['black'], count: 1 });
      st = pickDraw(s, d.state, d.draws[0]!.drawId)!;
    }
    expect(new Set(st.shown).size).toBe(5);
    expect(drawCards(s, st, { cardTypes: ['black'], count: 1 }, rng())).toMatchObject({ ok: false, reason: 'exhausted' });
  });
  it('fewer choices when fewer are eligible', () => {
    const r = drawOne(snap(cards.slice(0, 2)), newDeckState(), { cardTypes: ['black'], count: 4 });
    expect(r.draws).toHaveLength(2);
  });
  it('recent playthroughs avoided where possible, then lifted (reshuffle) — strict rules never', () => {
    const s = snap(cards, { recentShown: ['a', 'b', 'c', 'd'] });
    const r = drawOne(s, newDeckState(), { cardTypes: ['black'], count: 1 });
    expect(r.draws[0]!.card).toBe('e');
    const st = pickDraw(s, r.state, r.draws[0]!.drawId)!;
    const r2 = drawOne(s, st, { cardTypes: ['black'], count: 2 });
    expect(r2.state.recentLifted).toBe(true);
    expect(r2.state.poolResets).toBe(1);
    expect(r2.draws.every((d) => d.card !== 'e')).toBe(true);
  });
  it('Sounds Fishy Seen is strict (Guesser / tied players), only the picked question is marked', () => {
    const q = ['q1', 'q2', 'q3'].map((id) => card(id, { game: 'fishy', cardType: 'question', tone: null, fields: { text: `Synthetic ${id}?`, answer: 'Synthetic answer' } }));
    const s = snap(q, { game: 'fishy', seenBy: { pa: ['q1'] } });
    const r = drawOne(s, newDeckState(), { cardTypes: ['question'], count: 2, unseenBy: ['pa'] });
    expect(r.draws.map((d) => d.card).sort()).toEqual(['q2', 'q3']);
    let st = pickDraw(s, r.state, r.draws[0]!.drawId)!;
    st = markSeen(st, r.draws[0]!.drawId, P)!;
    expect(st.seenAdded).toEqual([{ card: r.draws[0]!.card, players: P }]);
    expect(markSeen(st, r.draws[1]!.drawId, P)).toBeNull(); // the unpicked option can't be marked
    const again = drawOne(s, { ...st, shown: [] }, { cardTypes: ['question'], count: 3, unseenBy: ['pb'] });
    expect(again.draws.map((d) => d.card)).not.toContain(r.draws[0]!.card); // seen this playthrough → strict
  });
  it('EAY Asked is strict per subject; same-night rule; {player} fixed to the subject', () => {
    const q = ['e1', 'e2', 'e3'].map((id) => card(id, { game: 'eay', cardType: 'question', fields: { text: `What does {player} synth ${id}?` }, slots: [1] }));
    const s = snap(q, { game: 'eay', askedAbout: { pa: ['e1'] }, shownTonight: ['e2'] });
    const r = drawOne(s, newDeckState(), { cardTypes: ['question'], count: 3, unaskedAbout: 'pa', notShownTonight: true, fixedNames: { 1: 'pa' }, subject: 'pa', turnPlayer: 'pa' });
    expect(r.draws.map((d) => d.card)).toEqual(['e3']);
    expect(r.draws[0]!.names).toEqual({ 1: 'pa' });
    expect(r.draws[0]!.display.text).toBe('What does Synth0 synth e3?');
    const st = markAsked(pickDraw(s, r.state, r.draws[0]!.drawId)!, r.draws[0]!.drawId, 'pa')!;
    expect(st.askedAdded).toEqual([{ card: 'e3', subject: 'pa' }]);
  });
  it('a card without a valid assignment is skipped silently; per-card name history avoided, then reset', () => {
    const c1 = card('n1', { fields: { text: '{player} and {player2} ___', pick: 1 }, slots: [1, 2] });
    const blocked = card('n2', { fields: { text: '{player} ___', pick: 1 }, slots: [1] });
    const s = snap([c1, blocked], { players: players.slice(0, 2), restrictions: rules({ notNamed: { n2: ['pa', 'pb'] } }) });
    const r = drawOne(s, newDeckState(), { cardTypes: ['black'], count: 2 });
    expect(r.draws.map((d) => d.card)).toEqual(['n1']); // n2 skipped, no marker anywhere
    expect(JSON.stringify(r.draws[0]!.display)).not.toMatch(/n2|restrict|SY-/i);
    // two players → 2 valid combos; both used → history resets
    const s2 = snap([c1], { players: players.slice(0, 2), nameHistory: { n1: ['pa,pb'] } });
    const d1 = drawOne(s2, newDeckState(), { cardTypes: ['black'], count: 1 });
    expect(d1.draws[0]!.names).toEqual({ 1: 'pb', 2: 'pa' });
    const s3 = snap([c1], { players: players.slice(0, 2), nameHistory: { n1: ['pa,pb', 'pb,pa'] } });
    const d2 = drawOne(s3, newDeckState(), { cardTypes: ['black'], count: 1 });
    expect(d2.draws[0]!.resetNames).toBe(true);
    const st = pickDraw(s3, d2.state, d2.draws[0]!.drawId)!;
    expect(st.namesReset).toEqual(['n1']);
    expect(st.namesUsed.n1).toHaveLength(1);
  });
});

describe('CAH combinations (decision 5)', () => {
  const black = card('bk', { fields: { text: '{player} needs ___', pick: 1 }, slots: [1] });
  const whiteReveal = card('wr', { cardType: 'white', fillTiming: 'reveal', fields: { text: '{player} again' }, slots: [1] });
  const whiteDealt = card('wd', { cardType: 'white', fields: { text: '{player} dealt' }, slots: [1] });
  const r = rules({ pairs: [pairKey('pa', 'pb')] });
  const s = snap([black, whiteReveal, whiteDealt], { players: players.slice(0, 2), restrictions: r });

  it('fill-at-reveal white: names chosen on acceptance so the whole display is valid; visible names unchanged', () => {
    let st = newDeckState();
    const b = drawOne(s, st, { cardTypes: ['black'], count: 1 });
    st = pickDraw(s, b.state, b.draws[0]!.drawId)!;
    const w = drawOne(s, st, { cardTypes: ['white'], count: 2, deferNames: true });
    const reveal = w.draws.find((d) => d.card === 'wr')!;
    expect(reveal.names).toBeNull();
    expect(reveal.display.namesPending).toBe(true);
    const accepted = acceptCombination(s, w.state, [b.draws[0]!.drawId], reveal.drawId, rng());
    expect(accepted.ok).toBe(true);
    if (!accepted.ok) return;
    expect(accepted.record!.names![1]).toBe(b.draws[0]!.names![1]); // pa+pb forbidden → same person
    expect(accepted.state.draws[b.draws[0]!.drawId]!.names).toEqual(b.draws[0]!.names);
  });
  it('a dealt white that would complete a forbidden pair is rejected before acceptance', () => {
    let st = newDeckState();
    const b = drawOne(s, st, { cardTypes: ['black'], count: 1 });
    st = pickDraw(s, b.state, b.draws[0]!.drawId)!;
    const other = b.draws[0]!.names![1] === 'pa' ? 'pb' : 'pa';
    const w = drawOne(s, st, { cardTypes: ['white'], count: 1, fixedNames: { 1: other } });
    expect(w.draws[0]!.names).toEqual({ 1: other }); // visible in the hand
    expect(acceptCombination(s, w.state, [b.draws[0]!.drawId], w.draws[0]!.drawId, rng())).toEqual({ ok: false }); // pa + pb only → rejected
  });
});

describe('projections (whitelist) and crash recovery', () => {
  it('never projects card ID, pack, tone, answers or Safety Quips', () => {
    const q = card('f1', { game: 'fishy', cardType: 'question', tone: null, fields: { text: 'Synthetic?', answer: 'SECRET-ANSWER' }, translationAr: { text: 'اصطناعي؟', answer: 'سر' } });
    const r = drawOne(snap([q], { game: 'fishy' }), newDeckState(), { cardTypes: ['question'], count: 1 });
    const json = JSON.stringify(r.draws[0]!.display);
    expect(json).not.toMatch(/SECRET|SY-F1|general|pack|tone/);
    expect(r.draws[0]!.secrets).toEqual({ answer: 'SECRET-ANSWER', answerAr: 'سر' });
    expect(r.draws[0]!.display.translationAr).toEqual({ dir: 'rtl', text: 'اصطناعي؟' });
  });
  it('Arabic translation is filled with Arabic names; Arabic cards are RTL', () => {
    const c = card('t1', { fields: { text: '{player} ___', pick: 1 }, slots: [1], translationAr: { text: '{player} ___' } });
    const r = drawOne(snap([c], { players: players.slice(0, 1) }), newDeckState(), { cardTypes: ['black'], count: 1 });
    expect(r.draws[0]!.display).toMatchObject({ text: 'Synth0 ___', dir: 'ltr', translationAr: { text: 'سينث0 ___', dir: 'rtl' } });
    const arCard = card('t2', { language: 'ar', fields: { text: 'نص ___', pick: 1 } });
    expect(drawOne(snap([arCard]), newDeckState(), { cardTypes: ['black'], count: 1 }).draws[0]!.display.dir).toBe('rtl');
  });
  it('crash recovery: the saved deck keeps selected cards and names even if the card changes later', () => {
    const c = card('k1', { fields: { text: '{player} ___', pick: 1 }, slots: [1] });
    const s = snap([c, card('k2')]);
    const r = drawOne(s, newDeckState(), { cardTypes: ['black'], count: 2 });
    const saved = JSON.parse(JSON.stringify(pickDraw(s, r.state, r.draws.find((d) => d.card === 'k1')!.drawId))) as DeckState;
    const rebuilt = snap([card('k2')], { pinned: [{ ...c, fields: { text: 'EDITED {player} ___', pick: 1 } }] });
    const before = Object.values(saved.draws).find((d) => d.card === 'k1')!;
    expect(before.display.text).toMatch(/^Synth[0-9] ___$/); // names assigned before the crash
    const next = drawOne(rebuilt, saved, { cardTypes: ['black'], count: 4 });
    expect(next.draws.map((d) => d.card)).not.toContain(before.card); // never repeated, pinned never drawn
    expect(next.state.draws[before.drawId]).toEqual(before); // untouched
  });
  it('release returns an offered card to the pool', () => {
    const s = snap([card('r1')]);
    const r = drawOne(s, newDeckState(), { cardTypes: ['black'], count: 1 });
    const st = releaseDraw(r.state, r.draws[0]!.drawId)!;
    expect(drawOne(s, st, { cardTypes: ['black'], count: 1 }).draws[0]!.card).toBe('r1');
  });
});

describe('Wavelength warm-up reuse + dynamic setup check (approved 2026-12-08)', () => {
  const spec = (id: string) => card(id, { game: 'wavelength', cardType: 'spectrum', tone: null, fields: { leftEnd: `L-${id}`, rightEnd: `R-${id}` }, translationAr: { leftEnd: `يسار-${id}`, rightEnd: `يمين-${id}` } });
  const warm = (id: string) => card(id, { game: 'wavelength', cardType: 'warmup', tone: null, fields: { leftEnd: `L-${id}`, rightEnd: `R-${id}`, clue: `CLUE-${id}`, targetPercent: 35 }, translationAr: { leftEnd: `يسار-${id}`, rightEnd: `يمين-${id}`, clue: `دليل-${id}` } });

  it('setup: needs one warm-up and enough regular spectrums after excluding the opener', () => {
    expect(checkWavelengthSetup(snap([spec('s1'), spec('s2')], { game: 'wavelength' }), 4)).toEqual({ ok: false, code: 'notEnoughContent' }); // no warm-up
    expect(checkWavelengthSetup(snap([warm('w1'), spec('s1'), spec('s2'), spec('s3')], { game: 'wavelength' }), 4)).toEqual({ ok: false, code: 'notEnoughContent' });
    expect(checkWavelengthSetup(snap([warm('w1'), warm('w2'), spec('s1'), spec('s2'), spec('s3')], { game: 'wavelength' }), 4)).toEqual({ ok: true }); // w2 counts as regular
    expect(checkWavelengthSetup(snap([warm('w1'), spec('s1'), spec('s2')], { game: 'wavelength' }), 2)).toEqual({ ok: true });
  });
  it('opener: clue public, target secret; regular reuse: endpoints only, same ID, opener excluded', () => {
    const s = snap([warm('w1'), warm('w2'), spec('s1')], { game: 'wavelength' });
    const opener = drawOne(s, newDeckState(), { cardTypes: ['warmup'], count: 1, role: 'warmup' });
    const o = opener.draws[0]!;
    expect(o.display).toMatchObject({ kind: 'warmup', clue: `CLUE-${o.card}` });
    expect(JSON.stringify(o.display)).not.toMatch(/35/);
    expect(o.secrets).toEqual({ targetPercent: 35 });
    let st = excludeCard(pickDraw(s, opener.state, o.drawId)!, o.card);
    const reg = drawOne(s, st, { cardTypes: [...WAVELENGTH_REGULAR_TYPES], count: 4, role: 'regular' });
    expect(reg.draws.map((d) => d.card).sort()).toEqual([o.card === 'w1' ? 'w2' : 'w1', 's1'].sort());
    const reused = reg.draws.find((d) => d.cardType === 'warmup')!;
    expect(reused.display.kind).toBe('spectrum');
    expect(reused.display.clue).toBeUndefined();
    expect(reused.display.translationAr?.clue).toBeUndefined();
    expect(reused.secrets).toEqual({}); // stored target never used in regular play
    expect(JSON.stringify(reused.display)).not.toMatch(/CLUE|دليل|35/);
    // physical orientation: left stays left in the Arabic version
    expect(reused.display.leftEnd).toBe(`L-${reused.card}`);
    expect(reused.display.translationAr).toMatchObject({ leftEnd: `يسار-${reused.card}`, rightEnd: `يمين-${reused.card}` });
    st = pickDraw(s, reg.state, reused.drawId)!;
    expect(st.shown).toContain(reused.card); // same card ID in the repetition history
    expect(countDrawable(s, { cardTypes: [...WAVELENGTH_REGULAR_TYPES] }, st)).toBe(1);
  });
});

describe('final review additions (2026-12-08)', () => {
  it('CAH Pick 2: both white cards validated with the black card; a group of three is allowed; visible names kept', () => {
    const black = card('p2', { fields: { text: '{player} picks ___ and ___', pick: 2 }, slots: [1] });
    const dealt = card('wd2', { cardType: 'white', fields: { text: '{player} dealt' }, slots: [1] });
    const reveal = card('wr2', { cardType: 'white', fillTiming: 'reveal', fields: { text: '{player} at reveal' }, slots: [1] });
    const s = snap([black, dealt, reveal], { players: players.slice(0, 3), restrictions: rules({ pairs: [pairKey('pa', 'pb')] }) });
    let st = newDeckState();
    const b = drawOne(s, st, { cardTypes: ['black'], count: 1, fixedNames: { 1: 'pa' } });
    st = pickDraw(s, b.state, b.draws[0]!.drawId)!;
    const w1 = drawOne(s, st, { cardTypes: ['white'], count: 2, fixedNames: { 1: 'pb' } });
    const dealtDraw = w1.draws.find((d) => d.card === 'wd2')!;
    const st2 = releaseDraw(w1.state, w1.draws.find((d) => d.card === 'wr2')!.drawId)!; // only the dealt card stays in the hand
    const w2 = drawOne(s, st2, { cardTypes: ['white'], count: 1, deferNames: true });
    expect(w2.draws[0]!).toMatchObject({ card: 'wr2', names: null });
    expect(dealtDraw.names).toEqual({ 1: 'pb' });
    const before = JSON.stringify(w2.state);
    // pa (black) + pb (dealt white) alone would be a forbidden duo → the reveal card must add a third person
    const res = acceptCombination(s, w2.state, [b.draws[0]!.drawId], [dealtDraw.drawId, w2.draws[0]!.drawId], rng());
    expect(JSON.stringify(w2.state)).toBe(before); // input state never mutated
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.records[1]!.names).toEqual({ 1: 'pc' });
    expect(res.records[1]!.display.text).toBe('Synth2 at reveal');
    expect(res.state.draws[b.draws[0]!.drawId]!.names).toEqual({ 1: 'pa' }); // visible names unchanged
    expect(res.records[0]!.names).toEqual({ 1: 'pb' });
    // two filled cards completing the forbidden duo are rejected (nothing changes)
    const only2 = snap([black, dealt], { players: players.slice(0, 2), restrictions: rules({ pairs: [pairKey('pa', 'pb')] }) });
    let s2 = newDeckState();
    const b2 = drawOne(only2, s2, { cardTypes: ['black'], count: 1, fixedNames: { 1: 'pa' } });
    s2 = pickDraw(only2, b2.state, b2.draws[0]!.drawId)!;
    const d2 = drawOne(only2, s2, { cardTypes: ['white'], count: 1, fixedNames: { 1: 'pb' } });
    expect(acceptCombination(only2, d2.state, [b2.draws[0]!.drawId], [d2.draws[0]!.drawId], rng())).toEqual({ ok: false });
  });

  it('strict Seen/Asked win over pool reshuffles: a seen/asked card is never offered, even when nothing else is left', () => {
    const q = card('sq', { game: 'fishy', cardType: 'question', tone: null, fields: { text: 'Synthetic?', answer: 'Synthetic' } });
    const s = snap([q], { game: 'fishy', seenBy: { pa: ['sq'] }, recentShown: ['sq'] });
    expect(drawCards(s, newDeckState(), { cardTypes: ['question'], count: 2, unseenBy: ['pa'] }, rng())).toMatchObject({ ok: false, reason: 'exhausted' });
    expect(drawOne(s, newDeckState(), { cardTypes: ['question'], count: 1, unseenBy: ['pb'] }).draws[0]!.card).toBe('sq'); // soft history lifted for others
    const e = card('ea', { game: 'eay', cardType: 'question', fields: { text: 'Synthetic {player}?' }, slots: [1] });
    const se = snap([e], { game: 'eay', askedAbout: { pa: ['ea'] }, recentShown: ['ea'] });
    expect(drawCards(se, newDeckState(), { cardTypes: ['question'], count: 1, unaskedAbout: 'pa', fixedNames: { 1: 'pa' }, subject: 'pa' }, rng()).ok).toBe(false);
  });

  it('bounded saved state: a long playthrough stays far below the MongoDB document limit and holds no binaries', () => {
    const many = Array.from({ length: 1500 }, (_, i) => card(`m${i}`, { fields: { text: `{player} synthetic card number ${i} with a fairly long text ___`, pick: 1 }, slots: [1] }));
    const photos = Array.from({ length: 50 }, (_, i) => card(`ph${i}`, { game: 'meme', cardType: 'photo', language: null, tone: null, fields: { photo: `64b000000000000000000${String(i).padStart(3, '0')}` } }));
    const s = snap(many);
    let st = newDeckState();
    const r = seededRng(3);
    for (let round = 0; round < 1200; round++) {
      const d = drawCards(s, st, { cardTypes: ['black'], count: 4 }, r);
      if (!d.ok) break;
      st = pickDraw(s, d.state, d.draws[0]!.drawId)!;
    }
    const ph = drawCards(snap(photos, { game: 'meme' }), st, { cardTypes: ['photo'], count: 4 }, r);
    expect(ph.ok && ph.draws[0]!.display.photo).toMatch(/^[0-9a-f]{24}$/); // photo reference only
    const bytes = Buffer.byteLength(JSON.stringify(st));
    expect(Object.keys(st.draws)).toHaveLength(1200); // released options pruned
    expect(bytes).toBeLessThan(2 * 1024 * 1024); // vs the 16 MB document limit
    expect(JSON.stringify(st)).not.toMatch(/"type":"Buffer"|base64|webp/i);
  }, 60_000);
});
