'use client';

import { GAME_EVENTS, LOBBY_EVENTS, type PublicPlayer } from '@board-batikh/shared';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Countdown } from '@/components/game/Countdown';
import { PauseBanner, useOnce, type Emit } from '@/components/game/PhoneGame';
import { ScoreCheckButton } from '@/components/game/ScoreCheck';
import { TimerChip, canAddTime } from '@/components/game/Timer';
import { TimerSetting } from '@/components/game/TimerSetting';
import { ChoiceSetting, SCOREBOARD_CHOICES } from '@/components/game/ChoiceSetting';
import type { GameScreenView, PlayerEngine } from '@/components/game/types';
import { Avatar } from '@/components/shell/Avatar';
import { photoSrc } from '@/lib/photo';
import type { HerdSetupView } from '../herd/types';
import { BlackCard, fillSegments, WhiteCard } from './CahArt';
import type { CahHandCard, CahPlayerView, CahSelection } from './types';
import s from './cah.module.css';
import { goKey } from '@/components/game/goKey';

type Send = (event: string, body?: Record<string, unknown>) => void;
const nameOf = (players: PublicPlayer[], id: string | null | undefined) => (id ? (players.find((p) => p.id === id)?.name ?? 'Someone') : '');

/** Fixed bottom action bar, portalled to <body> (an animated screen wrapper would trap position: fixed). */
function Dock({ children }: { children: ReactNode }) {
  if (typeof document === 'undefined') return null;
  return createPortal(<div className={s.dock} data-game="cah">{children}</div>, document.body);
}

function Waiting({ title, sub, children }: { title: string; sub?: string; children?: ReactNode }) {
  return (
    <div className={s.waitBox}>
      <h2>{title}</h2>
      {sub ? <p>{sub}</p> : null}
      {children}
    </div>
  );
}

/** Translate (عربي) — on THIS phone only, for English cards that have a stored Arabic version. */
function useTranslate() {
  const [on, setOn] = useState(false);
  return { on, toggle: () => setOn((v) => !v) };
}

/**
 * Cards Against Humanity · phone (boards screens/cah/CAH-Phone-*). This phone receives ONLY its own view:
 * its own hand, the judge's private black-card options (judge only), its own submission. Every action is
 * validated again on the server.
 */
export function CahPhone({ view, receivedAt, emit }: { view: GameScreenView<PlayerEngine>; receivedAt: number; emit: Emit }) {
  const g = view.game?.game as CahPlayerView | undefined;
  const engine = view.game?.engine;
  const finished = engine?.finished ?? null;
  if (!g || !engine) return null;
  const players = view.players;
  const me = view.you?.playerId ?? '';
  const phaseId = engine.phaseId;
  const paused = view.overlay.kind === 'paused';
  const send: Send = (event, body = {}) => emit(event, { ...body, phaseId });
  const stickerUrl = (view.game as { stickerUrl?: string | null } | undefined)?.stickerUrl ?? null;
  const canAdd = canAddTime(view.timer);
  const judgeName = nameOf(players, g.judge);

  let body: ReactNode;
  if (finished) body = <PhoneEnd g={g} players={players} me={me} score={view.you?.score ?? 0} finished={finished} stickerUrl={stickerUrl} emit={emit} seq={view.seq} />;
  else if (g.stage === 'intro') body = <Intro g={g} players={players} canNext={engine.canNext} seq={view.seq} onBegin={() => send(GAME_EVENTS.next)} />;
  else if (g.stage === 'choosing') body = g.isJudge ? <JudgePick g={g} seq={view.seq} send={send} /> : <HandBrowse g={g} title={`${judgeName} is choosing a black card…`} seq={view.seq} send={send} />;
  else if (g.stage === 'writing') body = g.isJudge ? <JudgeWrite engine={engine} seq={view.seq} send={send} paused={paused} players={players} canAdd={canAdd} /> : <HandBrowse g={g} title={`${judgeName} is writing a black card…`} seq={view.seq} send={send} />;
  else if (g.stage === 'playing') body = g.isJudge ? <JudgeWait g={g} engine={engine} players={players} /> : <Hand g={g} engine={engine} seq={view.seq} send={send} paused={paused} canAdd={canAdd} players={players} />;
  else if (g.stage === 'reading') body = g.isJudge ? <JudgeRead g={g} seq={view.seq} send={send} /> : <ReadingWait g={g} judgeName={judgeName} />;
  else if (g.stage === 'scoreboard') body = <Standings g={g} players={players} canNext={engine.canNext} seq={view.seq} onNext={() => send(GAME_EVENTS.next)} score={view.you?.score ?? 0} />;
  else body = <RoundResult g={g} me={me} players={players} canNext={engine.canNext} seq={view.seq} onNext={() => send(GAME_EVENTS.next)} onScoreCheck={(open) => send(GAME_EVENTS.gameAction, { action: { type: 'scoreCheck', open } })} score={view.you?.score ?? 0} />;

  const showTimer = !finished && (g.stage === 'playing' || g.stage === 'writing');
  return (
    <div className={s.phone}>
      <PauseBanner view={view} receivedAt={receivedAt} onResume={() => emit(GAME_EVENTS.resume, {})} />
      {showTimer ? (
        <div className={s.phoneHead}>
          <span className={s.label} style={{ fontSize: 14 }}>
            {g.isJudge ? (g.stage === 'writing' ? 'Write a black card' : 'You’re the judge') : 'Your hand'}
          </span>
          <TimerChip timer={view.timer} receivedAt={receivedAt} />
        </div>
      ) : null}
      <div key={`${g.stage}:${g.round}`} className="bb-phone-enter" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {body}
      </div>
      {view.overlay.kind === 'countdown' ? <Countdown endsAt={view.overlay.endsAt} serverNow={view.overlay.serverNow} receivedAt={receivedAt} size="phone" /> : null}
    </div>
  );
}

function Intro({ g, players, canNext, seq, onBegin }: { g: CahPlayerView; players: PublicPlayer[]; canNext: boolean; seq: number; onBegin: () => void }) {
  const { busy, mark } = useOnce(seq);
  const hand = g.hand.filter((h) => h.kind === 'card').length;
  return (
    <>
      <BlackCard size="phone" text={g.isJudge ? 'You’re the first judge.' : `${nameOf(players, g.judge)} judges first.`} />
      <p className={s.phoneSub}>
        {hand} white card{hand === 1 ? '' : 's'} in your hand · first to {g.settings.target} wins · look at the big screen for the rules
      </p>
      {canNext ? (
        <Dock>
          <button type="button" className={s.btnWhite} disabled={busy} onClick={() => (mark(), onBegin())}>
            Begin ▶
          </button>
        </Dock>
      ) : null}
    </>
  );
}

/** Judge · choosing: the private black-card options (no timer) or ✍️ Write your own. */
function JudgePick({ g, seq, send }: { g: CahPlayerView; seq: number; send: Send }) {
  const [sel, setSel] = useState<string | null>(null);
  const { busy, mark } = useOnce(seq);
  const tr = useTranslate();
  const hasAr = g.options.some((o) => o.translationAr);
  return (
    <>
      <div>
        <h1 className={s.phoneTitle}>You’re the judge</h1>
        <p className={s.phoneSub}>Pick the black card for this round</p>
      </div>
      {hasAr ? (
        <button type="button" className={s.translate} onClick={tr.toggle} aria-pressed={tr.on}>
          {tr.on ? 'English' : 'عربي'}
        </button>
      ) : null}
      {g.options.map((o) => (
        <BlackCard key={o.drawId} size="phone" text={tr.on && o.translationAr ? o.translationAr : o.text} dir={tr.on && o.translationAr ? 'rtl' : o.dir} pick={o.pick} selected={sel === o.drawId} onClick={() => setSel(o.drawId)} />
      ))}
      {!g.options.length ? <p className={s.notice}>No black cards left to offer — the laptop can skip the round or end the game.</p> : null}
      <button type="button" className={s.writeCard} style={{ minHeight: 84 }} disabled={busy} onClick={() => (mark(), send(GAME_EVENTS.gameAction, { action: { type: 'write' } }))}>
        <span style={{ fontSize: 18 }}>✍ Write your own</span>
        <span className={s.phoneSub}>Add blank ___ · Add player · he/she</span>
      </button>
      <Dock>
        <button type="button" className={s.btnWhite} disabled={!sel || busy} onClick={() => (mark(), send(GAME_EVENTS.gameAction, { action: { type: 'pick', drawId: sel } }))}>
          Use this card ▶
        </button>
      </Dock>
    </>
  );
}

/** Shared write box with the writing helpers (Add player · he/she · CAH black: Add blank). */
function WriteBox({ value, onChange, players, blanks, max, placeholder }: { value: string; onChange: (v: string) => void; players: PublicPlayer[]; blanks?: boolean; max: number; placeholder: string }) {
  const [he, setHe] = useState('');
  const [she, setShe] = useState('');
  const heSheBtn = useRef<HTMLButtonElement>(null); // SYS-UI-03: Go in a he/she word field = the he/she button
  const area = useRef<HTMLTextAreaElement | null>(null);
  const slots = [...value.matchAll(/\{player(\d*)/g)].map((m) => Number(m[1] || 1));
  const nextSlot = () => {
    let n = 1;
    while (slots.includes(n)) n++;
    return n;
  };
  const tag = (n: number) => (n === 1 ? 'player' : `player${n}`);
  const lastSlot = slots.length ? Math.max(...slots) : 1;
  const blankCount = (value.match(/_{3,}/g) ?? []).length;
  const insert = (token: string) => {
    const el = area.current;
    const at = el?.selectionStart ?? value.length;
    onChange(value.slice(0, at) + token + value.slice(el?.selectionEnd ?? at));
  };
  // owner review 2026-12-12: counter under the field; the helpers grouped in one labelled panel
  return (
    <>
      <textarea ref={area} className={`${s.input} ${s.textarea}`} dir="auto" maxLength={max} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} aria-label={placeholder} />
      <div className={s.writeMeta}>
        <span>{blanks ? `${blankCount} / 2 blanks` : slots.length ? `${new Set(slots).size} player${new Set(slots).size === 1 ? '' : 's'} named` : ' '}</span>
        <span>
          {value.length} / {max}
        </span>
      </div>
      <div className={s.helperPanel}>
        <p className={s.helperTitle}>Add to your text</p>
        <div className={s.helpers}>
          {blanks ? (
            <button type="button" className={s.chip} disabled={blankCount >= 2} onClick={() => insert(' ___ ')}>
              Add blank ___
            </button>
          ) : null}
          <button type="button" className={s.chip} disabled={new Set(slots).size >= players.length} onClick={() => insert(`{${tag(nextSlot())}}`)}>
            Add player
          </button>
        </div>
        <div className={s.genderRow}>
          <label>
            he-word
            <input className={s.input} placeholder="his" value={he} onChange={(e) => setHe(e.target.value.replace(/[{}|]/g, ''))} aria-label="he form" onKeyDown={(e) => goKey(e, heSheBtn)} />
          </label>
          <label>
            she-word
            <input className={s.input} placeholder="her" value={she} onChange={(e) => setShe(e.target.value.replace(/[{}|]/g, ''))} aria-label="she form" onKeyDown={(e) => goKey(e, heSheBtn)} />
          </label>
          <button ref={heSheBtn} type="button" className={s.chip} disabled={!he.trim() || !she.trim() || !slots.length} onClick={() => insert(`{${tag(lastSlot)}:${he.trim()}|${she.trim()}}`)}>
            he/she
          </button>
        </div>
      </div>
    </>
  );
}

function JudgeWrite({ engine, seq, send, paused, players, canAdd }: { engine: PlayerEngine; seq: number; send: Send; paused: boolean; players: PublicPlayer[]; canAdd: boolean }) {
  const draft = (engine.yourDraft as { text?: string } | undefined)?.text ?? '';
  const [text, setText] = useState(draft);
  const { busy, mark } = useOnce(seq);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  const update = (v: string) => {
    setText(v);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => send(GAME_EVENTS.draft, { payload: { text: v } }), 500);
  };
  const blanks = (text.match(/_{3,}/g) ?? []).length;
  if (engine.submitted) return <Waiting title="Black card sent ✓" sub="It shows on the big screen in a moment" />;
  return (
    <>
      <BlackCard size="phone" text={text || 'Your black card ___.'} pick={blanks === 2 ? 2 : 1} />
      <WriteBox value={text} onChange={update} players={players} blanks max={200} placeholder="Write your black card…" />
      <p className={s.phoneSub}>No blank = Pick 1 (the answer goes after it) · 1 blank = Pick 1 · 2 blanks = Pick 2. Players are picked at random when the card is shown.</p>
      <Dock>
        <button type="button" className={s.btn} disabled={busy} onClick={() => (mark(), send(GAME_EVENTS.gameAction, { action: { type: 'backToOptions' } }))}>
          Back
        </button>
        {canAdd ? (
          <button type="button" className={s.btn} disabled={busy} onClick={() => (mark(), send(GAME_EVENTS.addTime))}>
            +30s
          </button>
        ) : null}
        <button type="button" className={s.btnWhite} disabled={busy || paused || text.trim().length < 3} onClick={() => (mark(), send(GAME_EVENTS.submit, { payload: { text: text.trim() } }))}>
          {paused ? 'After resume' : 'Use it ▶'}
        </button>
      </Dock>
    </>
  );
}

function HandCardView({ h, tr, selected, order, onClick }: { h: CahHandCard; tr: boolean; selected: boolean; order: number | null; onClick: () => void }) {
  if (h.kind === 'blank') {
    return (
      <button type="button" className={`${s.writeCard} ${s.blankCard}`} aria-pressed={selected} onClick={onClick}>
        <span>Blank card</span>
        <span className={s.phoneSub}>Tap to write your own answer</span>
        {selected ? <span className={s.check}>{order ?? '✓'}</span> : null}
      </button>
    );
  }
  const ar = tr && h.translationAr;
  return <WhiteCard size="phone" text={ar ? h.translationAr! : (h.text ?? '')} dir={ar ? 'rtl' : h.dir} selected={selected} order={order} onClick={onClick} />;
}

/** Waiting phones during choosing / writing: browse your hand, swap it if allowed. */
function HandBrowse({ g, title, seq, send }: { g: CahPlayerView; title: string; seq: number; send: Send }) {
  const tr = useTranslate();
  const { busy, mark } = useOnce(seq);
  const hasAr = g.hand.some((h) => h.translationAr);
  return (
    <>
      <Waiting title={title} sub="Your hand is ready" />
      {hasAr ? (
        <button type="button" className={s.translate} onClick={tr.toggle} aria-pressed={tr.on}>
          {tr.on ? 'English' : 'عربي'}
        </button>
      ) : null}
      <div className={s.handGrid}>
        {g.hand.map((h) => (
          <HandCardView key={h.id} h={h} tr={tr.on} selected={false} order={null} onClick={() => undefined} />
        ))}
      </div>
      {g.settings.swapHand && g.swapsLeft > 0 ? (
        <button type="button" className={s.btnGhost} disabled={busy} onClick={() => (mark(), send(GAME_EVENTS.gameAction, { action: { type: 'swap' } }))}>
          ↻ Swap hand ({g.swapsLeft} left)
        </button>
      ) : null}
    </>
  );
}

/** The player's hand while picking: Pick 1 / ordered Pick 2, write your own, swap, +30 s, Submit. */
function Hand({ g, engine, seq, send, paused, canAdd, players }: { g: CahPlayerView; engine: PlayerEngine; seq: number; send: Send; paused: boolean; canAdd: boolean; players: PublicPlayer[] }) {
  const pick = g.black?.pick ?? 1;
  const initial = ((engine.yourDraft ?? engine.yourSubmission) as { cards?: CahSelection[] } | undefined)?.cards ?? [];
  const [sel, setSel] = useState<CahSelection[]>(initial);
  const [writing, setWriting] = useState<{ blank?: string; text: string } | null>(null);
  const [draft, setDraft] = useState<{ n: number; cards: CahSelection[] }>({ n: 0, cards: initial });
  const { busy, mark } = useOnce(seq);
  const tr = useTranslate();
  // the highlighted cards are saved as a draft (debounced): on timeout they are played (design.md Topic 6)
  useEffect(() => {
    if (!draft.n) return;
    const t = setTimeout(() => send(GAME_EVENTS.draft, { payload: { cards: draft.cards } }), 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- send changes every render; the draft number drives it
  }, [draft.n]);
  const handIds = new Set(g.hand.map((h) => h.id));
  const valid = sel.filter((x) => ('card' in x ? handIds.has(x.card) : !x.blank || handIds.has(x.blank)));
  const update = (next: CahSelection[]) => {
    setSel(next);
    setDraft((d) => ({ n: d.n + 1, cards: next }));
  };
  const keyOf = (x: CahSelection) => ('card' in x ? x.card : `w:${x.blank ?? 'slot'}:${x.write}`);
  const toggle = (x: CahSelection) => {
    const k = keyOf(x);
    if (valid.some((y) => keyOf(y) === k)) return update(valid.filter((y) => keyOf(y) !== k));
    update(pick === 1 ? [x] : [...valid, x].slice(-pick));
  };
  const orderOf = (id: string) => {
    const i = valid.findIndex((y) => ('card' in y ? y.card === id : y.blank === id));
    return i === -1 ? null : pick === 2 ? i + 1 : null;
  };

  if (engine.submitted) {
    const mine = (engine.yourSubmission as { cards?: CahSelection[] } | undefined)?.cards ?? [];
    // owner review 2026-12-12: calmer spacing; Pick 1 = one centred card, Pick 2 = two numbered cards in order
    return (
      <div className={s.submitted}>
        <h1 className={s.phoneBig}>Submitted ✓</h1>
        {g.black ? <BlackCard size="mini" text={g.black.text} pick={g.black.pick} dir={g.black.dir} /> : null}
        <div className={`${s.submittedGrid} ${mine.length > 1 ? s.submittedTwo : s.submittedOne}`}>
          {mine.map((x, i) => {
            const h = 'card' in x ? g.hand.find((c) => c.id === x.card) : null;
            return (
              <WhiteCard key={i} size="phone" text={h ? (h.text ?? '') : 'write' in x ? x.write : ''} dir={h?.dir}>
                {mine.length > 1 ? <span className={s.orderTag}>{i + 1}</span> : null}
              </WhiteCard>
            );
          })}
        </div>
        <p className={`${s.phoneSub} ${s.center}`}>The judge reads them after everyone plays</p>
        {engine.canEdit ? (
          <Dock>
            <button type="button" className={s.btn} disabled={busy} onClick={() => (mark(), send(GAME_EVENTS.edit))}>
              Edit my answer
            </button>
          </Dock>
        ) : null}
      </div>
    );
  }

  if (writing) {
    return (
      <>
        {g.black ? <BlackCard size="mini" text={g.black.text} pick={g.black.pick} dir={g.black.dir} /> : null}
        <h1 className={s.phoneTitle}>{writing.blank ? 'Your blank card' : 'Write your own answer'}</h1>
        {pick === 2 ? <p className={s.slotNote}>This answer goes in blank {Math.min(valid.filter((y) => !('write' in y) || (writing.blank ? y.blank !== writing.blank : true)).length + 1, 2)} — tap your cards in order: 1 fills the first blank, 2 the second.</p> : null}
        <WriteBox value={writing.text} onChange={(t) => setWriting({ ...writing, text: t })} players={players} max={120} placeholder="Your answer…" />
        <p className={s.phoneSub}>Players are picked at random when the card is shown.</p>
        <Dock>
          <button type="button" className={s.btn} onClick={() => setWriting(null)}>
            Cancel
          </button>
          <button
            type="button"
            className={s.btnWhite}
            disabled={!writing.text.trim()}
            onClick={() => {
              const entry: CahSelection = writing.blank ? { write: writing.text.trim(), blank: writing.blank } : { write: writing.text.trim() };
              const others = valid.filter((y) => !('write' in y) || (writing.blank ? y.blank !== writing.blank : true));
              update(pick === 1 ? [entry] : [...others, entry].slice(-pick));
              setWriting(null);
            }}
          >
            Use this answer
          </button>
        </Dock>
      </>
    );
  }

  const hasAr = !!g.black?.translationAr || g.hand.some((h) => h.translationAr);
  const writtenSel = valid.filter((y): y is { write: string; blank?: string } => 'write' in y && !y.blank);
  const ready = valid.length === pick;
  return (
    <>
      {g.black ? <BlackCard size="phone" text={tr.on && g.black.translationAr ? g.black.translationAr : g.black.text} dir={tr.on && g.black.translationAr ? 'rtl' : g.black.dir} pick={g.black.pick} /> : null}
      {hasAr ? (
        <button type="button" className={s.translate} onClick={tr.toggle} aria-pressed={tr.on}>
          {tr.on ? 'English' : 'عربي'}
        </button>
      ) : null}
      {pick === 2 ? <p className={s.phoneSub}>Pick 2 — tap them in order: 1 goes in the first blank, 2 in the second.</p> : null}
      <div className={s.handGrid}>
        {g.hand.map((h) => (
          <HandCardView
            key={h.id}
            h={h}
            tr={tr.on}
            selected={orderOf(h.id) !== null || valid.some((y) => ('card' in y ? y.card === h.id : y.blank === h.id))}
            order={orderOf(h.id)}
            onClick={() => (h.kind === 'blank' ? (valid.some((y) => 'blank' in y && y.blank === h.id) ? toggle(valid.find((y) => 'blank' in y && y.blank === h.id)!) : setWriting({ blank: h.id, text: '' })) : toggle({ card: h.id }))}
          />
        ))}
        {g.settings.writeMode === 'slot'
          ? [...writtenSel, null].slice(0, Math.max(1, Math.min(pick, writtenSel.length + 1))).map((w, i) =>
              w ? (
                <WhiteCard key={`w${i}`} size="phone" text={w.write} selected order={pick === 2 ? valid.indexOf(w) + 1 : null} onClick={() => toggle(w)} />
              ) : (
                <button key="write" type="button" className={s.writeCard} onClick={() => setWriting({ text: '' })}>
                  <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
                    <path d="M4 20h4L19 9l-4-4L4 16v4zM14 6l4 4" />
                  </svg>
                  Tap to write your own answer
                </button>
              ),
            )
          : null}
      </div>
      {!g.hand.length && g.settings.writeMode !== 'slot' ? <p className={s.notice}>No cards left in your hand this round.</p> : null}
      <div className={s.row}>
        {g.settings.swapHand && g.swapsLeft > 0 ? (
          <button type="button" className={s.btnGhost} disabled={busy} onClick={() => (mark(), update([]), send(GAME_EVENTS.gameAction, { action: { type: 'swap' } }))}>
            ↻ Swap hand ({g.swapsLeft})
          </button>
        ) : null}
        {canAdd ? (
          <button type="button" className={s.btnGhost} disabled={busy} onClick={() => (mark(), send(GAME_EVENTS.addTime))}>
            +30s
          </button>
        ) : null}
      </div>
      <Dock>
        <button type="button" className={s.btnWhite} disabled={busy || paused || !ready} onClick={() => (mark(), send(GAME_EVENTS.submit, { payload: { cards: valid } }))}>
          {paused ? 'Submit after resume' : ready ? 'Submit ▶' : pick === 2 ? `Pick ${2 - valid.length} more` : 'Pick a card'}
        </button>
      </Dock>
    </>
  );
}

function JudgeWait({ g, engine, players }: { g: CahPlayerView; engine: PlayerEngine; players: PublicPlayer[] }) {
  const answering = g.players.filter((p) => p !== g.judge);
  const done = (engine.submittedIds ?? []).filter((p) => answering.includes(p));
  return (
    <>
      {g.black ? <BlackCard size="phone" text={g.black.text} pick={g.black.pick} dir={g.black.dir} /> : null}
      <Waiting title={`${done.length} / ${answering.length} played`} sub="You read them when everyone’s in">
        <div className={s.whoGrid} style={{ marginTop: 14 }}>
          {answering.map((id) => {
            const p = players.find((x) => x.id === id);
            return p ? (
              <span key={id} className={s.avatarWrap}>
                <Avatar name={p.name} color={p.color} photoUrl={p.photoUrl} size={44} outline={3} muted={!done.includes(id)} />
                {done.includes(id) ? <span className={s.tick}>✓</span> : null}
              </span>
            ) : null;
          })}
        </div>
      </Waiting>
    </>
  );
}

/** Judge · reading: tap each face-down card to flip it (it flips on the projector too), then pick + confirm the winner. */
function JudgeRead({ g, seq, send }: { g: CahPlayerView; seq: number; send: Send }) {
  // owner review 2026-12-12: the selection is the play's stable id, never its position — if that answer
  // leaves the reading the selection clears instead of silently moving to the card that slid into its place
  const [pickId, setPickId] = useState<string | null>(null);
  const picked = pickId !== null && g.plays.some((p) => p.id === pickId) ? pickId : null;
  const { busy, mark } = useOnce(seq);
  const tr = useTranslate();
  const allFlipped = g.plays.length > 0 && g.plays.every((p) => p.flipped);
  const hasAr = g.plays.some((p) => p.parts?.some((x) => x.translationAr)) || !!g.black?.translationAr;
  return (
    <>
      <div>
        <h1 className={s.phoneTitle}>{allFlipped ? 'Pick the winner' : 'Flip and read'}</h1>
        <p className={s.phoneSub}>{allFlipped ? 'Tap the funniest one, then confirm · names stay hidden until then' : `Tap each card · ${g.plays.filter((p) => p.flipped).length} of ${g.plays.length} flipped`}</p>
      </div>
      {g.black ? <BlackCard size="mini" text={tr.on && g.black.translationAr ? g.black.translationAr : g.black.text} dir={tr.on && g.black.translationAr ? 'rtl' : g.black.dir} pick={g.black.pick} /> : null}
      {hasAr ? (
        <button type="button" className={s.translate} onClick={tr.toggle} aria-pressed={tr.on}>
          {tr.on ? 'English' : 'عربي'}
        </button>
      ) : null}
      <div className={s.list}>
        {g.plays.map((p, i) => (
          <button
            key={p.id ?? i}
            type="button"
            className={`${s.flipRow} ${(allFlipped ? picked !== null && p.id === picked : g.focus === i) ? s.flipRowOn : ''}`}
            disabled={busy && !p.flipped}
            onClick={() => {
              if (allFlipped) setPickId(p.id ?? null);
              else {
                mark();
                send(GAME_EVENTS.gameAction, { action: { type: 'flip', playId: p.id } });
              }
            }}
          >
            {p.flipped ? (
              <span dir="auto">
                {(p.parts ?? []).map((x, k) => (
                  <span key={k} style={{ display: 'block' }} dir={tr.on && x.translationAr ? 'rtl' : x.dir}>
                    {(p.parts ?? []).length > 1 ? `${k + 1}. ` : ''}
                    {tr.on && x.translationAr ? x.translationAr : x.text}
                  </span>
                ))}
                {!allFlipped && g.focus === i ? <small>On the big screen now · read it out loud</small> : null}
              </span>
            ) : (
              <>
                <span>Board Batikh</span>
                <span className={s.flipTag}>Tap to flip</span>
              </>
            )}
          </button>
        ))}
      </div>
      {allFlipped ? (
        <Dock>
          <button type="button" className={s.btnWhite} disabled={picked === null || busy} onClick={() => (mark(), send(GAME_EVENTS.gameAction, { action: { type: 'winner', playId: picked } }))}>
            Confirm winner ✓
          </button>
        </Dock>
      ) : null}
    </>
  );
}

function ReadingWait({ g, judgeName }: { g: CahPlayerView; judgeName: string }) {
  return (
    <>
      <Waiting title={`${judgeName} is reading`} sub={`${g.flippedCount} of ${g.playCount} flipped · watch the big screen`} />
      {g.myPlay ? (
        <>
          <p className={s.label} style={{ fontSize: 13 }}>
            Your card
          </p>
          <div className={s.handGrid}>
            {g.myPlay.map((x, i) => (
              <WhiteCard key={i} size="phone" text={x.text} dir={x.dir} />
            ))}
          </div>
        </>
      ) : (
        <p className={`${s.phoneSub} ${s.center}`}>You sat this round out.</p>
      )}
    </>
  );
}

/** Periodic standings (owner 2026-12-13): on the projector; they advance by themselves — the judge may Continue. */
function Standings({ g, players, canNext, seq, onNext, score }: { g: CahPlayerView; players: PublicPlayer[]; canNext: boolean; seq: number; onNext: () => void; score: number }) {
  const { busy, mark } = useOnce(seq);
  return (
    <>
      <Waiting title={`You have ${score} point${score === 1 ? '' : 's'}`} sub={`Standings on the big screen · next judge: ${nameOf(players, g.nextJudge)}`} />
      {canNext ? (
        <Dock>
          <button type="button" className={s.btnWhite} disabled={busy} onClick={() => (mark(), onNext())}>
            Continue ▶
          </button>
        </Dock>
      ) : (
        <p className={s.phoneSub} style={{ textAlign: 'center' }}>
          The next round starts by itself
        </p>
      )}
    </>
  );
}

function RoundResult({ g, me, players, canNext, seq, onNext, onScoreCheck, score }: { g: CahPlayerView; me: string; players: PublicPlayer[]; canNext: boolean; seq: number; onNext: () => void; onScoreCheck: (open: boolean) => void; score: number }) {
  const { busy, mark } = useOnce(seq);
  const winner = nameOf(players, g.roundWinner);
  const next = nameOf(players, g.nextJudge);
  const play = g.plays.find((p) => p.winner);
  let title: string;
  let sub: string;
  if (g.isJudge) {
    title = 'You picked the winner';
    sub = `${winner} +1 · ${next} judges next`;
  } else if (g.roundWinner === me) {
    title = '+1 · You’re the next judge';
    sub = `Waiting for ${nameOf(players, g.judge)} to tap Next…`;
  } else {
    title = `${winner} wins the round`;
    sub = `${next} judges next · you have ${score} point${score === 1 ? '' : 's'}`;
  }
  if (g.final) {
    // owner 2026-12-15: the deciding round — nobody judges next; the judge's Next reveals the winner
    if (g.roundWinner === me) title = '+1 · Final round!';
    sub = g.isJudge ? `${winner} +1 · final round` : `Final round! ${nameOf(players, g.judge)} reveals the winner next…`;
  }
  return (
    <>
      <h1 className={s.phoneBig}>{title}</h1>
      <p className={`${s.phoneSub} ${s.center}`}>{sub}</p>
      {g.black && play ? <BlackCard size="mini" text={g.black.text} dir={g.black.dir} segments={fillSegments(g.black.text, (play.parts ?? []).map((x) => x.text))} /> : null}
      {canNext ? (
        <Dock>
          <ScoreCheckButton can={!!g.canScoreCheck} open={!!g.scoreCheckOpen} onToggle={onScoreCheck} className={s.btnGhost} disabled={busy} />
          <button type="button" className={s.btnWhite} disabled={busy} onClick={() => (mark(), onNext())}>
            {g.final ? 'Show the winner ▶' : 'Next round ▶'}
          </button>
        </Dock>
      ) : null}
    </>
  );
}

function PhoneEnd({ g, players, me, score, finished, stickerUrl, emit, seq }: { g: CahPlayerView; players: PublicPlayer[]; me: string; score: number; finished: { winners: string[]; cancelled: boolean }; stickerUrl: string | null; emit: Emit; seq: number }) {
  const { busy, mark } = useOnce(seq);
  const won = finished.winners.includes(me) && !finished.cancelled;
  const mine = players.find((p) => p.id === me);
  const sticker = photoSrc(stickerUrl);
  const winners = finished.winners.map((id) => nameOf(players, id)).join(' & ');
  return (
    <>
      {mine ? (
        <span className={s.myAvatar} style={{ marginTop: 8 }}>
          <Avatar name={mine.name} color={mine.color} photoUrl={mine.photoUrl} size={118} outline={4} />
          {/* eslint-disable-next-line @next/next/no-img-element -- signed, short-lived API image */}
          {won && sticker ? <img className={s.mySticker} src={sticker} alt="Cards Against Humanity sticker" /> : null}
        </span>
      ) : null}
      {won ? <p className={s.gold}>You won</p> : null}
      <h1 className={s.phoneBig} style={{ fontSize: won ? 32 : 26 }}>
        {finished.cancelled ? 'Game cancelled' : won ? 'Cards Against Humanity' : `${winners || 'Nobody'} won`}
      </h1>
      <p className={`${s.phoneSub} ${s.center}`}>{won ? `${score} points · the CAH sticker is yours` : `You finished with ${score} point${score === 1 ? '' : 's'}`}</p>
      <p className={s.label} style={{ fontSize: 13 }}>
        Your winning rounds
      </p>
      {g.myWins.length ? (
        <div className={s.list}>
          {g.myWins.map((w) => (
            <BlackCard key={w.id} size="mini" text={w.black.text} dir={w.black.dir} segments={w.segments} />
          ))}
        </div>
      ) : (
        <p className={s.empty}>No winning rounds this time</p>
      )}
      <Dock>
        <button type="button" className={s.btnWhite} disabled={busy} onClick={() => (mark(), emit(GAME_EVENTS.backToMenu, {}))}>
          Back to menu
        </button>
      </Dock>
    </>
  );
}

/** Phone · CAH setup (Setup-Phone board): packs (Arabic / Armenian tone chips), rules, options, Start. Others wait. */
export function CahSetupPhone({ setup, isOwner, ownerName, canStartNow, players, emit }: { setup: HerdSetupView; isOwner: boolean; ownerName: string; canStartNow: boolean; players: PublicPlayer[]; emit: Emit }) {
  const st = setup.settings as Record<string, unknown>;
  const [starting, setStarting] = useState(false);
  const sent = useRef<Record<string, { v: unknown } | undefined>>({});
  if (!isOwner) {
    return (
      <div className={s.phone}>
        <BlackCard size="phone" text={`${ownerName} is setting up a game of ___.`} pick={1}>
          <span className={s.phoneSub} style={{ marginTop: 10, color: '#cfcfcf' }}>
            Cards Against Humanity · look at the big screen
          </span>
        </BlackCard>
        <div className={s.whoGrid}>
          {players.map((p) => (
            <Avatar key={p.id} name={p.name} color={p.color} photoUrl={p.photoUrl} size={50} outline={3} muted={!p.connected} />
          ))}
        </div>
        <p className={`${s.phoneSub} ${s.center}`}>Your phone switches when the game starts.</p>
      </div>
    );
  }
  const set = (key: string, value: unknown) => {
    const mine = { v: value };
    sent.current[key] = mine;
    setTimeout(() => {
      if (sent.current[key] === mine) sent.current[key] = undefined;
    }, 2000);
    emit(LOBBY_EVENTS.changeSetting, { key, value });
  };
  const current = (key: string) => {
    const p = sent.current[key];
    return p && p.v !== st[key] ? p.v : st[key];
  };
  const step = (key: string, delta: number, min: number, max: number, noLimit = false) => {
    const v = current(key);
    if (v === 'noLimit') return set(key, delta < 0 ? max : 'noLimit');
    const n = Number(v) + delta;
    if (n > max) return noLimit ? set(key, 'noLimit') : undefined;
    if (n < min) return;
    set(key, n);
  };
  const stepper = (key: string, label: string, delta: number, min: number, max: number, unit = '', noLimit = false) => (
    <div className={s.settingRow}>
      <span>{label}</span>
      <span className={s.stepper}>
        <button type="button" className={s.stepBtn} aria-label={`Less ${label}`} onClick={() => step(key, -delta, min, max, noLimit)}>
          −
        </button>
        <b style={{ minWidth: 64, textAlign: 'center' }}>{st[key] === 'noLimit' ? 'No limit' : `${st[key]}${unit}`}</b>
        <button type="button" className={s.stepBtn} aria-label={`More ${label}`} onClick={() => step(key, delta, min, max, noLimit)}>
          +
        </button>
      </span>
    </div>
  );
  // shared timer setting (owner 2026-12-10): − value + and a separate "No limit" button
  const timerSetting = (key: string, label: string, delta: number, min: number, max: number, fallback: number) => (
    <TimerSetting label={label} value={st[key]} min={min} max={max} step={delta} fallback={fallback} latest={() => current(key)} onSet={(v) => set(key, v)} theme={{ row: s.settingRow, stepBtn: s.stepBtn, noLimit: s.noLimitBtn, noLimitOn: s.noLimitOn }} />
  );
  const sw = (key: string, label: string, on: boolean) => (
    <div className={s.settingRow}>
      <span>{label}</span>
      <button type="button" role="switch" aria-checked={on} aria-label={label} className={`${s.sw} ${on ? s.swOn : ''}`} onClick={() => set(key, !on)} />
    </div>
  );
  const TONES = ['family', 'general', 'dark', 'personal'] as const;
  const chosen = new Map((setup.packs ?? []).map((p) => [p.pack, p as { pack: string; tones?: string[] }]));
  const sendPacks = (next: Map<string, { pack: string; tones?: string[] }>) => set('packs', [...next.values()].map((p) => (p.tones && p.tones.length < 4 ? { pack: p.pack, tones: p.tones } : { pack: p.pack })));
  // build on the last pack change still on its way to the server (two quick taps must not undo each other)
  const latest = () => {
    const pending = sent.current.packs?.v as { pack: string; tones?: string[] }[] | undefined;
    return pending ? new Map(pending.map((p) => [p.pack, p])) : new Map(chosen);
  };
  const togglePack = (id: string) => {
    const next = latest();
    if (next.has(id)) next.delete(id);
    else next.set(id, { pack: id });
    sendPacks(next);
  };
  const toggleTone = (id: string, tone: string) => {
    const next = latest();
    const cur = next.get(id)?.tones ?? [...TONES];
    const tones = cur.includes(tone) ? cur.filter((t) => t !== tone) : [...cur, tone];
    if (!tones.length) return; // at least one tone
    next.set(id, { pack: id, tones });
    sendPacks(next);
  };
  const short = (name: string) => name.replace(/^CAH - /, '').replace(/^English - /, '').replace(/ - All tones$/, '');
  const startOnce = (event: string) => {
    setStarting(true);
    emit(event, {});
    setTimeout(() => setStarting(false), 1500);
  };
  const connected = players.filter((p) => p.connected).length;
  return (
    <div className={s.phone}>
      <div className={s.row} style={{ alignItems: 'center' }}>
        <button type="button" className={s.btnGhost} style={{ flex: 'none', width: 46, padding: 0 }} aria-label="Back to the menu" onClick={() => emit(LOBBY_EVENTS.backFromSetup, {})}>
          ‹
        </button>
        <h1 className={s.phoneTitle} style={{ fontSize: 20 }}>
          Cards Against Humanity
        </h1>
      </div>
      <BlackCard size="phone" text="You’re setting up a game of ___.">
        <span className={s.phoneSub} style={{ marginTop: 6, color: '#cfcfcf' }}>
          Every change shows on the big screen.
        </span>
      </BlackCard>
      <div className={s.panel}>
        <p className={s.panelTitle}>Packs</p>
        {setup.packOptions.map((p) => {
          const on = chosen.has(p.id);
          const toned = p.language === 'ar' || p.language === 'hy';
          const tones = chosen.get(p.id)?.tones ?? [...TONES];
          return (
            <div key={p.id}>
              <label className={s.settingRow} style={{ cursor: 'pointer', justifyContent: 'flex-start', gap: 12 }}>
                <span className={`${s.check1} ${on ? s.check1On : ''}`} aria-hidden="true">
                  ✓
                </span>
                <input type="checkbox" className="bb-sr-only" checked={on} onChange={() => togglePack(p.id)} />
                <span style={{ flex: 1 }}>{short(p.name)}</span>
                <span className={s.phoneSub} style={{ color: '#666' }}>
                  {p.cards}
                </span>
              </label>
              {on && toned ? (
                <div className={s.toneChips}>
                  {TONES.map((t) => (
                    <button key={t} type="button" className={`${s.toneChip} ${tones.includes(t) ? s.toneOn : ''}`} aria-pressed={tones.includes(t)} onClick={() => toggleTone(p.id, t)}>
                      {tones.includes(t) ? '✓ ' : ''}
                      {t[0]!.toUpperCase() + t.slice(1)}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
      <div className={s.panel}>
        <p className={s.panelTitle}>Rules</p>
        {stepper('target', 'Points to win', 1, 3, 10)}
        {stepper('handSize', 'Hand size', 1, 3, 7)}
        {timerSetting('pickSeconds', 'Pick timer', 10, 10, 120, 60)}
        {timerSetting('writeSeconds', 'Judge writing timer', 10, 20, 180, 60)}
        {stepper('options', 'Black card options', 1, 2, 6)}
        {st.swapHand ? stepper('swaps', 'Swaps per player', 1, 1, 5) : null}
      </div>
      <div className={s.panel}>
        <p className={s.panelTitle}>Options</p>
        {sw('swapHand', 'Swap hand', !!st.swapHand)}
        {sw('allowEdits', 'Allow edits after submit', !!setup.allowEdits)}
        {sw('showExample', 'Show example', !!st.showExample)}
        <div className={s.settingRow} style={{ flexWrap: 'wrap', paddingBlock: 8 }}>
          <span>Write your own card</span>
          <span className={s.seg}>
            {(['slot', 'blanks'] as const).map((m) => (
              <button key={m} type="button" className={st.writeMode === m ? s.segOn : ''} aria-pressed={st.writeMode === m} onClick={() => set('writeMode', m)}>
                {m === 'slot' ? 'Always-on slot' : 'Blank cards in deck'}
              </button>
            ))}
          </span>
        </div>
        {st.writeMode === 'blanks' ? stepper('blankCards', 'Blank cards in the deck', 1, 1, 20) : null}
        <ChoiceSetting label="Scoreboard" value={st.scoreboardEvery} options={SCOREBOARD_CHOICES} onSet={(v) => set('scoreboardEvery', v)} hint="Standings appear by themselves at these points · Score Check is always available on a result" />
      </div>
      <p className={`${s.phoneSub} ${s.center}`}>
        {connected} / {players.length} connected
      </p>
      <Dock>
        {canStartNow ? (
          <button type="button" className={s.btn} disabled={starting || !!(setup as { tooFew?: boolean }).tooFew} onClick={() => startOnce(LOBBY_EVENTS.startNow)}>
            Start now
          </button>
        ) : null}
        <button type="button" className={s.btnWhite} disabled={!chosen.size || starting || !!(setup as { tooFew?: boolean }).tooFew} onClick={() => startOnce(LOBBY_EVENTS.start)}>
          Start ▶
        </button>
      </Dock>
    </div>
  );
}

