import type { CSSProperties, ReactNode } from 'react';
import type { CahSegment } from './types';
import s from './cah.module.css';

/**
 * Cards Against Humanity artwork (approved boards screens/cah/*, Dec 7 handoff; ux-ui.md "Cards Against
 * Humanity"): charcoal spotlight background with a faint diagonal texture + vignette + faint snow, stark
 * black and white cards in a strong Helvetica-style face (Inter Tight), the Board Batikh logo +
 * wordmark on every card back, a clear PICK badge, answers filled into the black card in a white
 * highlight with room around them, gold outline for selected / winning cards. Christmas stays tiny.
 */

const FLAKES = Array.from({ length: 22 }, (_, i) => ({ left: ((i * 173) % 100) + (i % 3) * 0.3, size: 3 + (i % 3), fall: 14 + (i % 6) * 2, delay: -((i * 2.3) % 14) }));

/** Full-window CAH background (owner correction 2026-12-09: the game's own background edge to edge). */
export function CahBackdrop({ variant = 'projector' }: { variant?: 'projector' | 'phone' }) {
  const flakes = variant === 'phone' ? FLAKES.slice(0, 10) : FLAKES;
  return (
    <div className={s.backdrop} aria-hidden="true">
      <div className={s.texture} />
      <div className={s.vignette} />
      {flakes.map((f, i) => (
        <span key={i} className={s.flake} style={{ left: `${f.left}%`, width: f.size, height: f.size, '--fall': `${f.fall}s`, '--delay': `${f.delay}s` } as CSSProperties} />
      ))}
    </div>
  );
}

/** Live-written / fill-at-reveal placeholders shown as neutral chips (the name is a surprise until the card is shown). */
export function TemplateText({ text }: { text: string }): ReactNode {
  const parts = text.split(/(\{player\d*(?::[^|}]*\|[^}]*)?\})/g);
  return parts.map((p, i) => {
    const m = /^\{player(\d*)(?::([^|}]*)\|([^}]*))?\}$/.exec(p);
    if (!m) return <span key={i}>{p}</span>;
    if (m[2] !== undefined) {
      return (
        <span key={i} className={s.genderChip}>
          {m[2]}/{m[3]}
        </span>
      );
    }
    return (
      <span key={i} className={s.playerChip}>
        Player{m[1] ? ` ${m[1]}` : ''}
      </span>
    );
  });
}

export function PickBadge({ pick }: { pick: number }) {
  return <span className={s.pick}>PICK {pick}</span>;
}

/** Renders filled segments: black text with the answers in white highlights. */
export function Segments({ segments }: { segments: CahSegment[] }) {
  return (
    <>
      {segments.map((seg, i) =>
        seg.kind === 'answer' ? (
          <mark key={i} className={s.answer} dir="auto">
            {seg.text}
          </mark>
        ) : (
          <span key={i}>{seg.text}</span>
        ),
      )}
    </>
  );
}

/** Client mirror of the server's fillBlack (the projector fills the focused card live). */
export function fillSegments(black: string, answers: readonly (string | null)[]): CahSegment[] {
  const pieces = black.split(/_{3,}/g);
  if (pieces.length === 1) return answers[0] ? [{ kind: 'black', text: `${black} ` }, { kind: 'answer', text: answers[0] }] : [{ kind: 'black', text: black }];
  const out: CahSegment[] = [];
  pieces.forEach((piece, i) => {
    if (piece) out.push({ kind: 'black', text: piece });
    if (i < pieces.length - 1) {
      const a = answers[i];
      const rest = pieces.slice(i + 1).join('').trim();
      const end = rest === '' || /^[.!?]$/.test(rest);
      out.push(a ? { kind: 'answer', text: end ? a.trim() : a.trim().replace(/[.!]+$/u, '') } : { kind: 'black', text: '______' });
    }
  });
  return out;
}

/** Blanks drawn as a solid line (the card text keeps its ___). */
function BlackText({ text }: { text: string }) {
  const parts = text.split(/(_{3,})/g);
  return (
    <>
      {parts.map((p, i) =>
        /^_{3,}$/.test(p) ? (
          <span key={i} className={s.blank} aria-label="blank">
            {' '}
          </span>
        ) : (
          <TemplateText key={i} text={p} />
        ),
      )}
    </>
  );
}

export function BlackCard({ text, pick, dir = 'ltr', segments, size = 'big', className, style, children, selected, onClick }: { text: string; pick?: number; dir?: 'ltr' | 'rtl'; segments?: CahSegment[]; size?: 'big' | 'medium' | 'small' | 'phone' | 'mini'; className?: string; style?: CSSProperties; children?: ReactNode; selected?: boolean; onClick?: () => void }) {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag type={onClick ? 'button' : undefined} className={`${s.black} ${s[`black_${size}`]} ${selected ? s.selected : ''} ${className ?? ''}`} style={style} dir={dir} onClick={onClick} aria-pressed={onClick ? !!selected : undefined}>
      <span className={s.blackText}>{segments ? <Segments segments={segments} /> : <BlackText text={text} />}</span>
      {children}
      {pick ? <PickBadge pick={pick} /> : null}
    </Tag>
  );
}

export function WhiteCard({ text, dir = 'ltr', size = 'medium', className, style, selected, order, onClick, children }: { text?: ReactNode; dir?: 'ltr' | 'rtl'; size?: 'big' | 'medium' | 'small' | 'phone'; className?: string; style?: CSSProperties; selected?: boolean; order?: number | null; onClick?: () => void; children?: ReactNode }) {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag type={onClick ? 'button' : undefined} className={`${s.white} ${s[`white_${size}`]} ${selected ? s.selected : ''} ${className ?? ''}`} style={style} dir={dir} onClick={onClick} aria-pressed={onClick ? !!selected : undefined}>
      {typeof text === 'string' ? <TemplateText text={text} /> : text}
      {children}
      {selected ? <span className={s.check}>{order ?? '✓'}</span> : null}
    </Tag>
  );
}

/** Card back: Board Batikh logo + wordmark (white answer cards and black question cards both). */
export function CardBack({ tone = 'white', size = 'medium', style, className }: { tone?: 'white' | 'black'; size?: 'big' | 'medium' | 'small' | 'phone'; style?: CSSProperties; className?: string }) {
  return (
    <div className={`${tone === 'white' ? s.white : s.black} ${tone === 'white' ? s[`white_${size}`] : s[`black_${size}`]} ${s.back} ${className ?? ''}`} style={style} aria-label="Face-down card">
      {/* eslint-disable-next-line @next/next/no-img-element -- static local artwork */}
      <img className={s.backLogo} src="/images/brand/logo-sticker.png" alt="" />
      <span className={s.backWord}>Board Batikh</span>
    </div>
  );
}
