import { countBlanks, parseTemplate } from '../../content/templates';

/**
 * Cards Against Humanity — pure helpers (decisions.md §7, content-cah.md, design.md "Card fields":
 * Pick 1 / Pick 2 = number of `___` blanks; no blank = Pick 1).
 */

export const BLANK = /_{3,}/g;
export const MAX_CUSTOM_BLACK = 200;
export const MAX_WRITTEN_WHITE = 120;

/** Pick count of a black card text: 2 blanks → Pick 2, otherwise Pick 1 (at most 2 blanks are allowed). */
export function pickOf(text: string): 1 | 2 {
  return countBlanks(text) === 2 ? 2 : 1;
}

/** A segment of a black card filled with answers (answers are highlighted on the card). */
export interface FilledSegment {
  kind: 'black' | 'answer';
  text: string;
}

/** Strips the final full stop of an answer that goes into the middle of a sentence ("Grandma's group chat." → "Grandma's group chat"). */
function inline(answer: string, atEnd: boolean): string {
  const a = answer.trim();
  return atEnd ? a : a.replace(/[.!]+$/u, '');
}

/**
 * Fills the blanks in order (answer 1 → blank 1, answer 2 → blank 2). A card without a blank gets the
 * answer after the question. Missing answers leave the blank as it is.
 */
export function fillBlack(black: string, answers: readonly (string | null)[]): FilledSegment[] {
  const pieces = black.split(BLANK);
  if (pieces.length === 1) {
    const out: FilledSegment[] = [{ kind: 'black', text: black }];
    if (answers[0]) out.push({ kind: 'black', text: ' ' }, { kind: 'answer', text: answers[0].trim() });
    return out;
  }
  const out: FilledSegment[] = [];
  pieces.forEach((piece, i) => {
    if (piece) out.push({ kind: 'black', text: piece });
    if (i < pieces.length - 1) {
      const answer = answers[i];
      const rest = pieces.slice(i + 1).join('').trim();
      out.push(answer ? { kind: 'answer', text: inline(answer, rest === '' || /^[.!?]$/.test(rest)) } : { kind: 'black', text: '____' });
    }
  });
  return out;
}

/** Validates a live-written black card (judge's ✍️ Write your own): 3–200 chars, at most 2 blanks, valid helpers. */
export function customBlackIssue(text: unknown, playerCount: number): string | null {
  if (typeof text !== 'string') return 'text';
  const t = text.trim();
  if (t.length < 3 || t.length > MAX_CUSTOM_BLACK) return 'length';
  if (countBlanks(t) > 2) return 'blanks';
  const parsed = parseTemplate(t);
  if (parsed.issues.length) return 'template';
  if (parsed.slots.some((n) => n > playerCount)) return 'slots';
  return null;
}

/** Validates a live-written white answer: 1–120 chars, valid helpers, no blanks. */
export function writtenWhiteIssue(text: unknown, playerCount: number): string | null {
  if (typeof text !== 'string') return 'text';
  const t = text.trim();
  if (t.length < 1 || t.length > MAX_WRITTEN_WHITE) return 'length';
  const parsed = parseTemplate(t);
  if (parsed.issues.length) return 'template';
  if (parsed.slots.some((n) => n > playerCount)) return 'slots';
  return null;
}

/** Text direction / language of live-written text (Arabic → RTL). */
export function detect(text: string): { language: 'en' | 'ar' | 'hy'; dir: 'ltr' | 'rtl' } {
  if (/[؀-ۿ]/.test(text)) return { language: 'ar', dir: 'rtl' };
  if (/[԰-֏]/.test(text)) return { language: 'hy', dir: 'ltr' };
  return { language: 'en', dir: 'ltr' };
}

/**
 * Winner check (owner-review default, mirrors the owner's approved Herd rule): the single highest player
 * at or above the target wins; a tie at the top (possible only through ⚙️ score edits) plays on.
 */
export function cahWinner(scores: Readonly<Record<string, number>>, target: number, players: readonly string[]): string | null {
  const eligible = players.filter((p) => (scores[p] ?? 0) >= target);
  if (!eligible.length) return null;
  const best = Math.max(...eligible.map((p) => scores[p] ?? 0));
  const top = eligible.filter((p) => (scores[p] ?? 0) === best);
  return top.length === 1 ? top[0]! : null;
}
