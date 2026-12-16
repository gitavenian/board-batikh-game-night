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
import { deviceToken } from '@/lib/device-token';
import { photoSrc } from '@/lib/photo';
import { serverUrl } from '@/lib/server-url';
import type { HerdSetupView } from '../herd/types';
import { CaptionCard, MemePhoto, MemeWindow } from './MemeArt';
import type { MemeHandCard, MemePlayerView, MemeSelection } from './types';
import s from './meme.module.css';
import { goKey } from '@/components/game/goKey';

type Send = (event: string, body?: Record<string, unknown>) => void;
const nameOf = (players: PublicPlayer[], id: string | null | undefined) => (id ? (players.find((p) => p.id === id)?.name ?? 'Someone') : '');

/** Fixed bottom action bar, portalled to <body> (an animated screen wrapper would trap position: fixed). */
function Dock({ children }: { children: ReactNode }) {
  if (typeof document === 'undefined') return null;
  return createPortal(<div className={s.dock} data-game="meme">{children}</div>, document.body);
}

function Waiting({ title, sub, children }: { title: string; sub?: string; children?: ReactNode }) {
  return (
    <MemeWindow title="status.exe" className={s.waitWin}>
      <h2 className={s.pinkHead}>{title}</h2>
      {sub ? <p className={s.windowText}>{sub}</p> : null}
      {children}
    </MemeWindow>
  );
}

/** Translate (عربي) — on THIS phone only, for English captions that have a stored Arabic version. */
function useTranslate() {
  const [on, setOn] = useState(false);
  return { on, toggle: () => setOn((v) => !v) };
}

/**
 * What Do You Meme · phone (boards screens/meme/Meme-Phone-*). This phone receives ONLY its own view:
 * its own caption hand, its own caption, and — judge only, while choosing / previewing — the photo
 * options or its upload preview. Players' phones never get the round photo. Every action is validated
 * again on the server.
 */
export function MemePhone({ view, receivedAt, emit }: { view: GameScreenView<PlayerEngine>; receivedAt: number; emit: Emit }) {
  const g = view.game?.game as MemePlayerView | undefined;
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
  const score = view.you?.score ?? 0;

  let body: ReactNode;
  if (finished) body = <PhoneEnd g={g} players={players} me={me} score={score} finished={finished} stickerUrl={stickerUrl} emit={emit} seq={view.seq} />;
  else if (g.stage === 'intro') body = <Intro g={g} players={players} canNext={engine.canNext} seq={view.seq} onBegin={() => send(GAME_EVENTS.next)} />;
  else if (g.stage === 'choosing') body = g.isJudge ? <JudgePick g={g} seq={view.seq} send={send} paused={paused} /> : <HandBrowse g={g} title={`${judgeName} is choosing a photo…`} seq={view.seq} send={send} />;
  else if (g.stage === 'uploading') body = g.isJudge ? <JudgeUpload g={g} seq={view.seq} send={send} paused={paused} canAdd={canAdd} /> : <HandBrowse g={g} title={`${judgeName} is uploading a photo…`} seq={view.seq} send={send} />;
  else if (g.photoLost && g.isJudge && (g.stage === 'playing' || g.stage === 'reading')) body = <PhotoLost seq={view.seq} send={send} />;
  else if (g.stage === 'playing') body = g.isJudge ? <JudgeWait g={g} engine={engine} players={players} /> : <Hand g={g} engine={engine} seq={view.seq} send={send} paused={paused} canAdd={canAdd} players={players} />;
  else if (g.stage === 'reading') body = g.isJudge ? <JudgeRead g={g} seq={view.seq} send={send} /> : <ReadingWait g={g} judgeName={judgeName} />;
  else if (g.stage === 'result') body = <RoundResult g={g} me={me} players={players} canNext={engine.canNext} seq={view.seq} onNext={() => send(GAME_EVENTS.next)} onScoreCheck={(open) => send(GAME_EVENTS.gameAction, { action: { type: 'scoreCheck', open } })} score={score} />;
  else body = <PhoneScore g={g} players={players} score={score} canNext={engine.canNext} seq={view.seq} onNext={() => send(GAME_EVENTS.next)} />;

  const showTimer = !finished && (g.stage === 'playing' || g.stage === 'uploading') && !(g.stage === 'playing' && g.isJudge);
  return (
    <div className={s.phone}>
      <PauseBanner view={view} receivedAt={receivedAt} onResume={() => emit(GAME_EVENTS.resume, {})} />
      {showTimer ? (
        <div className={s.phoneHead}>
          <span className={s.pathLabel}>{g.isJudge ? 'upload_photo/' : 'your_captions/'}</span>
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

function Intro({ g, players, canNext, seq, onBegin }: { g: MemePlayerView; players: PublicPlayer[]; canNext: boolean; seq: number; onBegin: () => void }) {
  const { busy, mark } = useOnce(seq);
  const hand = g.hand.filter((h) => h.kind === 'card').length;
  return (
    <>
      <CaptionCard size="phone" text={g.isJudge ? 'You’re the first judge.' : `${nameOf(players, g.judge)} judges first.`} />
      <p className={s.phoneSub}>
        {hand} caption{hand === 1 ? '' : 's'} in your hand · first to {g.settings.target} wins · look at the big screen for the rules
      </p>
      {canNext ? (
        <Dock>
          <button type="button" className={s.btnPink} disabled={busy} onClick={() => (mark(), onBegin())}>
            Begin ▶
          </button>
        </Dock>
      ) : null}
    </>
  );
}

/** Judge · choosing: the private photo options in a 2×2 grid (no timer) or Upload your own. */
function JudgePick({ g, seq, send, paused }: { g: MemePlayerView; seq: number; send: Send; paused: boolean }) {
  const [sel, setSel] = useState<string | null>(null);
  const { busy, mark } = useOnce(seq);
  return (
    <>
      <div>
        <h1 className={s.phoneTitle}>You’re the judge</h1>
        <p className={s.phoneSub}>Pick the photo for this round</p>
      </div>
      <div className={s.photoGrid}>
        {g.options.map((o) => (
          <button key={o.drawId} type="button" className={`${s.photoOption} ${sel === o.drawId ? s.photoOptionOn : ''}`} aria-pressed={sel === o.drawId} onClick={() => setSel(o.drawId)}>
            <MemePhoto url={o.photo.photoUrl} alt="Photo option" />
          </button>
        ))}
      </div>
      {!g.options.length ? <p className={s.notice}>No photos to offer this round — upload one.</p> : null}
      <button type="button" className={s.uploadCard} disabled={busy || paused} onClick={() => (mark(), send(GAME_EVENTS.gameAction, { action: { type: 'upload' } }))}>
        <b>Upload your own</b>
        <span>camera or gallery · used this round only · never saved</span>
      </button>
      <Dock>
        <button type="button" className={s.btnPink} disabled={!sel || busy || paused} onClick={() => (mark(), send(GAME_EVENTS.gameAction, { action: { type: 'pick', drawId: sel } }))}>
          {paused ? 'After resume' : 'Use this photo ▶'}
        </button>
      </Dock>
    </>
  );
}

const UPLOAD_ERRORS: Record<string, string> = {
  photoTooLarge: 'That photo is too big — try another one.',
  photoMemoryFull: 'Too many uploaded photos this game — pick one of the photo options.',
  photoFormat: 'Use a photo (JPEG, PNG or WebP) — not a video or animation.',
  badPhoto: 'That file couldn’t be read as a photo — try another one.',
  rateLimited: 'One moment — still sending the last one.',
  wrongPhase: 'The round moved on — the photo wasn’t used.',
  notYourTurn: 'Only the judge can upload the photo.',
};

/** Sends the chosen file over HTTP (never the socket). The server validates + processes it and keeps it in memory only. */
function useUpload() {
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const upload = async (file: File | undefined) => {
    if (!file) return;
    setState({ busy: true, error: null });
    try {
      const res = await fetch(`${serverUrl()}/meme/upload`, { method: 'POST', headers: { 'x-device-token': deviceToken(), 'content-type': file.type || 'application/octet-stream' }, body: file });
      if (!res.ok) {
        const code = ((await res.json().catch(() => ({}))) as { code?: string }).code ?? '';
        setState({ busy: false, error: UPLOAD_ERRORS[code] ?? 'The upload didn’t work — try again.' });
        return;
      }
      setState({ busy: false, error: null });
    } catch {
      setState({ busy: false, error: 'No connection — try again.' });
    }
  };
  return { ...state, upload };
}

function UploadButtons({ onFile, disabled }: { onFile: (f: File | undefined) => void; disabled: boolean }) {
  const camera = useRef<HTMLInputElement | null>(null);
  const gallery = useRef<HTMLInputElement | null>(null);
  return (
    <div className={s.row2}>
      <button type="button" className={s.btnWhite} disabled={disabled} onClick={() => camera.current?.click()}>
        Camera
      </button>
      <button type="button" className={s.btnWhite} disabled={disabled} onClick={() => gallery.current?.click()}>
        Gallery
      </button>
      <input ref={camera} type="file" accept="image/jpeg,image/png,image/webp,image/*" capture="environment" className="bb-sr-only" aria-label="Take a photo" onChange={(e) => (onFile(e.target.files?.[0]), (e.target.value = ''))} />
      <input ref={gallery} type="file" accept="image/jpeg,image/png,image/webp,image/*" className="bb-sr-only" aria-label="Choose a photo" onChange={(e) => (onFile(e.target.files?.[0]), (e.target.value = ''))} />
    </div>
  );
}

/** Judge · upload (upload timer, +30 s): camera or gallery → the server's processed preview → Use this photo. */
function JudgeUpload({ g, seq, send, paused, canAdd }: { g: MemePlayerView; seq: number; send: Send; paused: boolean; canAdd: boolean }) {
  const { busy, mark } = useOnce(seq);
  const up = useUpload();
  const preview = photoSrc(g.preview?.photoUrl ?? null);
  return (
    <>
      <h1 className={s.phoneTitle}>Upload a photo</h1>
      <div className={s.previewBox}>
        {preview ? (
          // eslint-disable-next-line @next/next/no-img-element -- signed, short-lived in-memory upload (judge preview only)
          <img src={preview} alt="Your photo" />
        ) : (
          <span>{up.busy ? 'sending…' : 'preview shows here'}</span>
        )}
      </div>
      <UploadButtons onFile={(f) => void up.upload(f)} disabled={up.busy || paused} />
      {up.error ? <p className={s.notice}>{up.error}</p> : null}
      <p className={s.phoneSub}>Used this round only · never saved</p>
      <div className={s.row2}>
        <button type="button" className={s.btnGhost} disabled={busy} onClick={() => (mark(), send(GAME_EVENTS.gameAction, { action: { type: 'backToOptions' } }))}>
          Back to photos
        </button>
        {canAdd ? (
          <button type="button" className={s.btnGhost} disabled={busy} onClick={() => (mark(), send(GAME_EVENTS.addTime))}>
            +30s
          </button>
        ) : null}
      </div>
      <Dock>
        <button type="button" className={s.btnPink} disabled={!preview || busy || paused || up.busy} onClick={() => (mark(), send(GAME_EVENTS.gameAction, { action: { type: 'usePhoto' } }))}>
          {paused ? 'After resume' : 'Use this photo ▶'}
        </button>
      </Dock>
    </>
  );
}

/** After a server restart the confirmed upload is gone (approved crash exception): re-upload it or restart the round. */
function PhotoLost({ seq, send }: { seq: number; send: Send }) {
  const { busy, mark } = useOnce(seq);
  const up = useUpload();
  return (
    <>
      <Waiting title="Your photo was lost" sub="The game restarted and uploads are never saved. Upload the same photo again — or start this round again with another photo (scores are kept)." />
      <UploadButtons onFile={(f) => void up.upload(f)} disabled={up.busy} />
      {up.error ? <p className={s.notice}>{up.error}</p> : null}
      <Dock>
        <button type="button" className={s.btnWhite} disabled={busy} onClick={() => (mark(), send(GAME_EVENTS.gameAction, { action: { type: 'restartRound' } }))}>
          New photo · restart round
        </button>
      </Dock>
    </>
  );
}

/** Shared write box with the writing helpers (Add player · he/she). */
function WriteBox({ value, onChange, players, max, placeholder }: { value: string; onChange: (v: string) => void; players: PublicPlayer[]; max: number; placeholder: string }) {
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
  const insert = (token: string) => {
    const el = area.current;
    const at = el?.selectionStart ?? value.length;
    onChange(value.slice(0, at) + token + value.slice(el?.selectionEnd ?? at));
  };
  return (
    <>
      <textarea ref={area} className={`${s.input} ${s.textarea}`} dir="auto" maxLength={max} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} aria-label={placeholder} />
      <div className={s.helpers}>
        <button type="button" className={`${s.chip} ${s.chipWide}`} disabled={new Set(slots).size >= players.length} onClick={() => insert(`{${tag(nextSlot())}}`)}>
          ＋ Add player
        </button>
        <div className={s.genderRow}>
          <input className={`${s.input} ${s.genderInput}`} placeholder="he-word" value={he} onChange={(e) => setHe(e.target.value.replace(/[{}|]/g, ''))} aria-label="he form" onKeyDown={(e) => goKey(e, heSheBtn)} />
          <input className={`${s.input} ${s.genderInput}`} placeholder="she-word" value={she} onChange={(e) => setShe(e.target.value.replace(/[{}|]/g, ''))} aria-label="she form" onKeyDown={(e) => goKey(e, heSheBtn)} />
          <button ref={heSheBtn} type="button" className={s.chip} disabled={!he.trim() || !she.trim() || !slots.length} onClick={() => insert(`{${tag(lastSlot)}:${he.trim()}|${she.trim()}}`)}>
            he/she
          </button>
        </div>
      </div>
    </>
  );
}

function HandCardView({ h, tr, selected, onClick }: { h: MemeHandCard; tr: boolean; selected: boolean; onClick: () => void }) {
  if (h.kind === 'blank') {
    return (
      <button type="button" className={`${s.writeCard} ${s.blankCard}`} aria-pressed={selected} onClick={onClick}>
        <span>Blank card</span>
        <span className={s.phoneSub}>Tap to write your own caption</span>
        {selected ? <span className={s.check}>✓</span> : null}
      </button>
    );
  }
  const ar = tr && h.translationAr;
  return (
    <CaptionCard size="phone" text={ar ? h.translationAr! : (h.text ?? '')} dir={ar ? 'rtl' : h.dir} selected={selected} onClick={onClick}>
      {h.namesPending ? <span className={s.pendingChip}>Player</span> : null}
      {selected ? <span className={s.check}>✓</span> : null}
    </CaptionCard>
  );
}

/** Waiting phones while the judge chooses / uploads: browse your hand, swap it if allowed. */
function HandBrowse({ g, title, seq, send }: { g: MemePlayerView; title: string; seq: number; send: Send }) {
  const tr = useTranslate();
  const { busy, mark } = useOnce(seq);
  const hasAr = g.hand.some((h) => h.translationAr);
  return (
    <>
      <Waiting title={title} sub="Your captions are ready" />
      {hasAr ? (
        <button type="button" className={s.translate} onClick={tr.toggle} aria-pressed={tr.on}>
          {tr.on ? 'English' : 'عربي'}
        </button>
      ) : null}
      <div className={s.handGrid}>
        {g.hand.map((h) => (
          <HandCardView key={h.id} h={h} tr={tr.on} selected={false} onClick={() => undefined} />
        ))}
      </div>
      {g.settings.swapHand && g.swapsLeft > 0 ? (
        <button type="button" className={s.btnGhost} disabled={busy} onClick={() => (mark(), send(GAME_EVENTS.gameAction, { action: { type: 'swap' } }))}>
          Swap hand ({g.swapsLeft} left)
        </button>
      ) : null}
    </>
  );
}

/** The player's caption hand while playing: one caption, write your own, swap, +30 s, Submit / Edit. */
function Hand({ g, engine, seq, send, paused, canAdd, players }: { g: MemePlayerView; engine: PlayerEngine; seq: number; send: Send; paused: boolean; canAdd: boolean; players: PublicPlayer[] }) {
  const initial = ((engine.yourDraft ?? engine.yourSubmission) as { cards?: MemeSelection[] } | undefined)?.cards?.[0] ?? null;
  const [sel, setSel] = useState<MemeSelection | null>(initial);
  const [writing, setWriting] = useState<{ blank?: string; text: string } | null>(null);
  const [draft, setDraft] = useState<{ n: number; sel: MemeSelection | null }>({ n: 0, sel: initial });
  const { busy, mark } = useOnce(seq);
  const tr = useTranslate();
  // the highlighted caption is saved as a draft (debounced): on timeout it is played (design.md Topic 6)
  useEffect(() => {
    if (!draft.n) return;
    const t = setTimeout(() => send(GAME_EVENTS.draft, { payload: { cards: draft.sel ? [draft.sel] : [] } }), 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- send changes every render; the draft number drives it
  }, [draft.n]);
  const handIds = new Set(g.hand.map((h) => h.id));
  const valid = sel && ('card' in sel ? handIds.has(sel.card) : !sel.blank || handIds.has(sel.blank)) ? sel : null;
  const update = (next: MemeSelection | null) => {
    setSel(next);
    setDraft((d) => ({ n: d.n + 1, sel: next }));
  };

  if (engine.submitted) {
    const mine = ((engine.yourSubmission as { cards?: MemeSelection[] } | undefined)?.cards ?? [])[0];
    const h = mine && 'card' in mine ? g.hand.find((c) => c.id === mine.card) : null;
    return (
      <>
        <h1 className={s.phoneBig}>Submitted ✓</h1>
        <CaptionCard size="phone" text={h ? (h.text ?? '') : mine && 'write' in mine ? mine.write : ''} dir={h?.dir} />
        <p className={`${s.phoneSub} ${s.center}`}>The judge reads them after everyone plays</p>
        {engine.canEdit ? (
          <Dock>
            <button type="button" className={s.btnWhite} disabled={busy} onClick={() => (mark(), send(GAME_EVENTS.edit))}>
              Edit my caption
            </button>
          </Dock>
        ) : null}
      </>
    );
  }

  if (writing) {
    return (
      <>
        <h1 className={s.phoneTitle}>{writing.blank ? 'Your blank card' : 'Write your own caption'}</h1>
        <WriteBox value={writing.text} onChange={(t) => setWriting({ ...writing, text: t })} players={players} max={120} placeholder="Your caption…" />
        <p className={s.phoneSub}>Players are picked at random when the caption is shown.</p>
        <Dock>
          <button type="button" className={s.btnWhite} onClick={() => setWriting(null)}>
            Cancel
          </button>
          <button
            type="button"
            className={s.btnPink}
            disabled={!writing.text.trim()}
            onClick={() => {
              update(writing.blank ? { write: writing.text.trim(), blank: writing.blank } : { write: writing.text.trim() });
              setWriting(null);
            }}
          >
            Use this caption
          </button>
        </Dock>
      </>
    );
  }

  const hasAr = g.hand.some((h) => h.translationAr);
  const written = valid && 'write' in valid && !valid.blank ? valid : null;
  return (
    <>
      <p className={s.photoNote}>the photo is on the big screen</p>
      {hasAr ? (
        <button type="button" className={s.translate} onClick={tr.toggle} aria-pressed={tr.on}>
          {tr.on ? 'English' : 'عربي'}
        </button>
      ) : null}
      <div className={s.handGrid}>
        {g.hand.map((h) => {
          const on = !!valid && ('card' in valid ? valid.card === h.id : valid.blank === h.id);
          return <HandCardView key={h.id} h={h} tr={tr.on} selected={on} onClick={() => (h.kind === 'blank' ? (on ? update(null) : setWriting({ blank: h.id, text: '' })) : update(on ? null : { card: h.id }))} />;
        })}
        {g.settings.writeMode === 'slot' ? (
          written ? (
            <CaptionCard size="phone" text={written.write} selected onClick={() => update(null)} />
          ) : (
            <button type="button" className={s.writeCard} onClick={() => setWriting({ text: '' })}>
              <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
                <path d="M4 20h4L19 9l-4-4L4 16v4zM14 6l4 4" />
              </svg>
              Tap to write your own caption
            </button>
          )
        ) : null}
      </div>
      {!g.hand.length && g.settings.writeMode !== 'slot' ? <p className={s.notice}>No captions left in your hand this round.</p> : null}
      <div className={s.row2}>
        {g.settings.swapHand && g.swapsLeft > 0 ? (
          <button type="button" className={s.btnWhite} disabled={busy} onClick={() => (mark(), update(null), send(GAME_EVENTS.gameAction, { action: { type: 'swap' } }))}>
            Swap ({g.swapsLeft} left)
          </button>
        ) : null}
        {canAdd ? (
          <button type="button" className={s.btnWhite} disabled={busy} onClick={() => (mark(), send(GAME_EVENTS.addTime))}>
            +30s
          </button>
        ) : null}
      </div>
      <Dock>
        <button type="button" className={s.btnPink} disabled={busy || paused || !valid} onClick={() => (mark(), send(GAME_EVENTS.submit, { payload: { cards: [valid] } }))}>
          {paused ? 'Submit after resume' : valid ? 'Submit ▶' : 'Pick a caption'}
        </button>
      </Dock>
    </>
  );
}

function JudgeWait({ g, engine, players }: { g: MemePlayerView; engine: PlayerEngine; players: PublicPlayer[] }) {
  const answering = g.players.filter((p) => p !== g.judge);
  const done = (engine.submittedIds ?? []).filter((p) => answering.includes(p));
  return (
    <Waiting title="Look at the big screen" sub={`${done.length} / ${answering.length} captions in · you read them when everyone’s in`}>
      <div className={s.whoGrid}>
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
  );
}

/** Judge · reading (no photo on the phone): tap each caption to flip it (projector previews it on the photo), then pick + confirm. */
function JudgeRead({ g, seq, send }: { g: MemePlayerView; seq: number; send: Send }) {
  // owner review 2026-12-12: the selection is the play's stable id, never its position — if that answer
  // leaves the reading the selection clears instead of silently moving to the card that slid into its place
  const [pickId, setPickId] = useState<string | null>(null);
  const picked = pickId !== null && g.captions.some((p) => p.id === pickId) ? pickId : null;
  const { busy, mark } = useOnce(seq);
  const tr = useTranslate();
  const allFlipped = g.captions.length > 0 && g.captions.every((c) => c.flipped);
  const hasAr = g.captions.some((c) => c.translationAr);
  return (
    <>
      <div>
        <h1 className={s.phoneTitle}>{allFlipped ? 'Pick the best meme' : 'Flip and read'}</h1>
        <p className={s.phoneSub}>{allFlipped ? 'Tap the funniest one, then confirm · names stay hidden until then' : `Tap each caption · ${g.captions.filter((c) => c.flipped).length} of ${g.captions.length} flipped`}</p>
      </div>
      {hasAr ? (
        <button type="button" className={s.translate} onClick={tr.toggle} aria-pressed={tr.on}>
          {tr.on ? 'English' : 'عربي'}
        </button>
      ) : null}
      <div className={s.list}>
        {g.captions.map((c, i) => (
          <button
            key={c.id ?? i}
            type="button"
            className={`${s.flipRow} ${(allFlipped ? picked !== null && c.id === picked : g.focus === i) ? s.flipRowOn : ''}`}
            disabled={busy && !c.flipped}
            onClick={() => {
              if (allFlipped) setPickId(c.id ?? null);
              else {
                mark();
                send(GAME_EVENTS.gameAction, { action: { type: 'flip', playId: c.id } });
              }
            }}
          >
            {c.flipped ? (
              <span dir={tr.on && c.translationAr ? 'rtl' : (c.dir ?? 'auto')}>
                {tr.on && c.translationAr ? c.translationAr : c.text}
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
          <button type="button" className={s.btnPink} disabled={picked === null || busy} onClick={() => (mark(), send(GAME_EVENTS.gameAction, { action: { type: 'winner', playId: picked } }))}>
            Confirm winner ✓
          </button>
        </Dock>
      ) : null}
    </>
  );
}

function ReadingWait({ g, judgeName }: { g: MemePlayerView; judgeName: string }) {
  return (
    <>
      <Waiting title={`${judgeName} is reading`} sub={`${g.flippedCount} of ${g.playCount} flipped · watch the big screen`} />
      {g.myPlay ? (
        <>
          <p className={s.label}>Your caption</p>
          <CaptionCard size="phone" text={g.myPlay.text} dir={g.myPlay.dir} />
        </>
      ) : (
        <p className={`${s.phoneSub} ${s.center}`}>You sat this round out.</p>
      )}
    </>
  );
}

function RoundResult({ g, me, players, canNext, seq, onNext, onScoreCheck, score }: { g: MemePlayerView; me: string; players: PublicPlayer[]; canNext: boolean; seq: number; onNext: () => void; onScoreCheck: (open: boolean) => void; score: number }) {
  const { busy, mark } = useOnce(seq);
  const winner = nameOf(players, g.roundWinner);
  const next = nameOf(players, g.nextJudge);
  const win = g.captions.find((c) => c.winner);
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
      {win?.text ? <CaptionCard size="phone" text={win.text} dir={win.dir} selected /> : null}
      {canNext ? (
        <Dock>
          <ScoreCheckButton can={!!g.canScoreCheck} open={!!g.scoreCheckOpen} onToggle={onScoreCheck} className={s.btnWhite} disabled={busy} />
          <button type="button" className={s.btnPink} disabled={busy} onClick={() => (mark(), onNext())}>
            {g.final ? 'Show the winner ▶' : 'Next round ▶'}
          </button>
        </Dock>
      ) : null}
    </>
  );
}

function PhoneScore({ g, players, score, canNext, seq, onNext }: { g: MemePlayerView; players: PublicPlayer[]; score: number; canNext: boolean; seq: number; onNext: () => void }) {
  const { busy, mark } = useOnce(seq);
  return (
    <>
      <MemeWindow title="leaderboard.exe" className={s.waitWin}>
        <p className={s.label}>Your score</p>
        <b className={s.bigScore}>
          {score} / {g.settings.target}
        </b>
        <span className={s.bar}>
          <i style={{ width: `${Math.min(100, (score / Math.max(1, g.settings.target)) * 100)}%` }} />
        </span>
        <p className={s.windowText}>Next judge: {nameOf(players, g.nextJudge)}</p>
      </MemeWindow>
      {canNext ? (
        <Dock>
          <button type="button" className={s.btnPink} disabled={busy} onClick={() => (mark(), onNext())}>
            Continue ▶
          </button>
        </Dock>
      ) : (
        <p className={`${s.phoneSub} ${s.center}`}>Standings · the next round starts by itself</p>
      )}
    </>
  );
}

function PhoneEnd({ g, players, me, score, finished, stickerUrl, emit, seq }: { g: MemePlayerView; players: PublicPlayer[]; me: string; score: number; finished: { winners: string[]; cancelled: boolean }; stickerUrl: string | null; emit: Emit; seq: number }) {
  const { busy, mark } = useOnce(seq);
  const won = finished.winners.includes(me) && !finished.cancelled;
  const mine = players.find((p) => p.id === me);
  const sticker = photoSrc(stickerUrl);
  const winners = finished.winners.map((id) => nameOf(players, id)).join(' & ');
  return (
    <>
      {mine ? (
        <span className={s.myAvatar}>
          <Avatar name={mine.name} color={mine.color} photoUrl={mine.photoUrl} size={118} outline={4} />
          {/* eslint-disable-next-line @next/next/no-img-element -- signed, short-lived API image */}
          {won && sticker ? <img className={s.mySticker} src={sticker} alt="What Do You Meme sticker" /> : null}
        </span>
      ) : null}
      {won ? <p className={s.gold}>You won</p> : null}
      <h1 className={s.phoneBig} style={{ fontSize: won ? 34 : 28 }}>
        {finished.cancelled ? 'Game cancelled' : won ? 'Certified meme lord' : `${winners || 'Nobody'} won`}
      </h1>
      <p className={`${s.phoneSub} ${s.center}`}>{won ? `${score} points · the What Do You Meme sticker is yours` : `You finished with ${score} point${score === 1 ? '' : 's'}`}</p>
      <p className={s.label}>Your winning memes</p>
      {g.myWins.length ? (
        <div className={s.list}>
          {g.myWins.map((w) => (
            // captions only: meme photos never go to phones (decisions.md §11)
            <CaptionCard key={w.id} size="mini" text={w.caption.text} dir={w.caption.dir} />
          ))}
        </div>
      ) : (
        <p className={s.empty}>No winning memes this time</p>
      )}
      <Dock>
        <button type="button" className={s.btnPink} disabled={busy} onClick={() => (mark(), emit(GAME_EVENTS.backToMenu, {}))}>
          Back to menu
        </button>
      </Dock>
    </>
  );
}

/** Phone · Meme setup (packs.exe: caption packs + photo packs · rules.exe steppers · options). Others wait. */
export function MemeSetupPhone({ setup, isOwner, ownerName, canStartNow, players, emit }: { setup: HerdSetupView; isOwner: boolean; ownerName: string; canStartNow: boolean; players: PublicPlayer[]; emit: Emit }) {
  const st = setup.settings as Record<string, unknown>;
  const [starting, setStarting] = useState(false);
  const sent = useRef<Record<string, { v: unknown } | undefined>>({});
  if (!isOwner) {
    return (
      <div className={s.phone}>
        <MemeWindow title="chat.exe" className={s.waitWin}>
          <h2 className={s.pinkHead}>{ownerName} is setting up…</h2>
          <p className={s.windowText}>What Do You Meme · look at the big screen</p>
          <span className={s.typing}>typing_</span>
        </MemeWindow>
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
  const chosen = new Set((setup.packs ?? []).map((p) => p.pack));
  const opts = setup.packOptions as (HerdSetupView['packOptions'][number] & { kind?: string })[];
  const togglePack = (id: string) => {
    // build on the last tap still on its way to the server (two quick taps must not undo each other)
    const pending = sent.current.packs?.v as { pack: string }[] | undefined;
    const next = new Set(pending ? pending.map((p) => p.pack) : chosen);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    set('packs', [...next].map((pack) => ({ pack })));
  };
  const short = (n: string) => n.replace(/^What Do You Meme - /, '').replace(/^Photos - /, '');
  const captionPacks = opts.filter((p) => p.kind !== 'photos');
  const photoPacks = opts.filter((p) => p.kind === 'photos');
  const anyCaption = captionPacks.some((p) => chosen.has(p.id));
  const startOnce = (event: string) => {
    if (starting) return;
    setStarting(true);
    emit(event, {});
    setTimeout(() => setStarting(false), 1500);
  };
  return (
    <div className={s.phone}>
      <div className={s.setupHead}>
        <button type="button" className={s.btnWhite} style={{ flex: 'none', width: 46, padding: 0 }} aria-label="Back to the menu" onClick={() => emit(LOBBY_EVENTS.backFromSetup, {})}>
          ‹
        </button>
        <h1 className={s.phoneTitle}>What Do You Meme</h1>
      </div>
      <MemeWindow title="packs.exe" className={s.panelWin}>
        <p className={s.label}>Caption packs</p>
        {captionPacks.map((p) => (
          <label key={p.id} className={s.packRow}>
            <span className={`${s.check1} ${chosen.has(p.id) ? s.check1On : ''}`} aria-hidden="true">
              ✓
            </span>
            <input type="checkbox" className="bb-sr-only" checked={chosen.has(p.id)} onChange={() => togglePack(p.id)} />
            <span style={{ flex: 1 }} dir="auto">
              {short(p.name)}
            </span>
            <span className={s.phoneSub}>
              {p.cards} captions
            </span>
          </label>
        ))}
        <p className={s.label} style={{ marginTop: 10 }}>
          Photo packs
        </p>
        {photoPacks.length ? null : <p className={s.phoneSub}>No photo packs yet — the judge uploads photos.</p>}
        {photoPacks.map((p) => (
          <label key={p.id} className={s.packRow}>
            <span className={`${s.check1} ${chosen.has(p.id) ? s.check1On : ''}`} aria-hidden="true">
              ✓
            </span>
            <input type="checkbox" className="bb-sr-only" checked={chosen.has(p.id)} onChange={() => togglePack(p.id)} />
            <span style={{ flex: 1 }} dir="auto">
              {short(p.name)}
            </span>
            <span className={s.phoneSub}>
              {p.cards} photos
            </span>
          </label>
        ))}
      </MemeWindow>
      <MemeWindow title="rules.exe" className={s.panelWin}>
        {stepper('target', 'Points to win', 1, 3, 10)}
        {stepper('handSize', 'Hand size', 1, 3, 7)}
        {timerSetting('pickSeconds', 'Pick timer', 10, 10, 120, 60)}
        {timerSetting('uploadSeconds', 'Upload timer', 10, 20, 180, 60)}
        {stepper('options', 'Photo options', 1, 2, 6)}
        {st.swapHand ? stepper('swaps', 'Swaps per player', 1, 1, 5) : null}
        {sw('swapHand', 'Swap hand', !!st.swapHand)}
        {sw('allowEdits', 'Allow edits after submit', !!setup.allowEdits)}
        {sw('showExample', 'Show example', !!st.showExample)}
        <div className={s.settingRow} style={{ flexWrap: 'wrap', paddingBlock: 8 }}>
          <span>Write your own caption</span>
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
      </MemeWindow>
      {!anyCaption ? <p className={s.notice}>Pick at least one caption pack.</p> : null}
      <Dock>
        {canStartNow ? (
          <button type="button" className={s.btnWhite} disabled={starting || !!(setup as { tooFew?: boolean }).tooFew} onClick={() => startOnce(LOBBY_EVENTS.startNow)}>
            Start now
          </button>
        ) : null}
        <button type="button" className={s.btnPink} disabled={!anyCaption || starting || !!(setup as { tooFew?: boolean }).tooFew} onClick={() => startOnce(LOBBY_EVENTS.start)}>
          Start ▶
        </button>
      </Dock>
    </div>
  );
}
