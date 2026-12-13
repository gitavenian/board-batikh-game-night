'use client';

import type { GameKey } from '@board-batikh/shared';
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { confirmDiscardCard, setUnsavedCard } from './unsaved';
import { api } from '@/lib/admin-api';
import type { PackRow } from './PacksPage';
import { errText, Field, Marked, Switch, useToast } from './ui';
import s from './admin.module.css';

type TrField = 'text' | 'answer' | 'leftEnd' | 'rightEnd' | 'clue' | 'safetyQuip1' | 'safetyQuip2' | 'safetyQuip3';
interface FieldCheck {
  field: TrField;
  english: string;
  arabic: string | null;
  state: 'complete' | 'missing' | 'invalid';
  problem?: string;
}
export interface CardRow {
  id: string;
  cardId: string;
  game: GameKey;
  cardType: string;
  pack: { id: string; name: string };
  language: string | null;
  text: string | null;
  pick: number | null;
  safetyQuips: string[];
  answer: string | null;
  leftEnd: string | null;
  rightEnd: string | null;
  clue: string | null;
  targetPercent: number | null;
  tone: string | null;
  fillTiming: string | null;
  enabled: boolean;
  hasPlayer: boolean;
  restricted: boolean;
  translation: { status: string | null; state: 'complete' | 'none' | 'partial' | 'invalid'; fields: FieldCheck[] } | null;
  updatedAt: string;
}
interface CardList {
  total: number;
  page: number;
  pageSize: number;
  rows: CardRow[];
  counts: { total: number; byType: Record<string, number>; off: number; hasPlayer: number; translation: { english: number; pending: number; none: number; partial: number; invalid: number; complete: number } };
}

/** Per game + card type: which fields the editor shows (design.md "Card fields per game"). */
const TYPES: Record<string, { label: string; fields: ('text' | 'answer' | 'leftEnd' | 'rightEnd' | 'clue' | 'targetPercent' | 'safetyQuips')[]; tones: string[]; fill?: boolean; templated: ('text' | 'leftEnd' | 'rightEnd')[]; textLabel?: string }> = {
  'cah:black': { label: 'Black card', fields: ['text'], tones: ['family', 'general', 'dark', 'personal'], templated: ['text'] },
  'cah:white': { label: 'White card', fields: ['text'], tones: ['family', 'general', 'dark', 'personal'], fill: true, templated: ['text'] },
  'meme:caption': { label: 'Caption', fields: ['text'], tones: ['family', 'general', 'dark', 'personal'], fill: true, templated: ['text'] },
  'quiplash:prompt': { label: 'Prompt', fields: ['text', 'safetyQuips'], tones: ['family', 'general', 'dark', 'personal'], templated: ['text'] },
  'herd:question': { label: 'Question', fields: ['text'], tones: ['family', 'general', 'dark', 'personal'], templated: ['text'] },
  'fishy:question': { label: 'Question', fields: ['text', 'answer'], tones: [], templated: [], textLabel: 'Question' },
  'wavelength:spectrum': { label: 'Spectrum', fields: ['leftEnd', 'rightEnd'], tones: [], templated: ['leftEnd', 'rightEnd'] },
  'wavelength:warmup': { label: 'Warm-up', fields: ['leftEnd', 'rightEnd', 'clue', 'targetPercent'], tones: [], templated: [] },
  'eay:question': { label: 'Question', fields: ['text'], tones: ['family', 'general', 'dark'], templated: ['text'] },
  'eay:helpTopic': { label: 'Help topic', fields: ['text'], tones: [], templated: [], textLabel: 'Help topic' },
};
const GAME_TYPES: Record<GameKey, string[]> = { cah: ['black', 'white'], meme: ['caption'], quiplash: ['prompt'], herd: ['question'], fishy: ['question'], wavelength: ['spectrum', 'warmup'], eay: ['question', 'helpTopic'], hues: [] };
const TONE = { family: 'Family', general: 'General', dark: 'Dark', personal: 'Personal' } as Record<string, string>;
const TR_LABEL: Record<TrField, string> = { text: 'Text', answer: 'Answer', leftEnd: 'Left end', rightEnd: 'Right end', clue: 'Warm-up clue', safetyQuip1: 'Safety Quip 1', safetyQuip2: 'Safety Quip 2', safetyQuip3: 'Safety Quip 3' };
const FILTERS = [
  ['all', 'All'],
  ['hasPlayer', 'Has {player}'],
  ['translationPending', 'Translation pending'],
  ['translationMissing', 'No Arabic'],
  ['translationPartial', 'Partly translated'],
  ['translationInvalid', 'Invalid Arabic'],
  ['off', 'Off'],
] as const;

export function CardsView({ pack, onBack }: { pack: PackRow; onBack: () => void }) {
  const toast = useToast();
  const [list, setList] = useState<CardList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [type, setType] = useState<string | null>(null);
  const [filter, setFilter] = useState<(typeof FILTERS)[number][0]>('all');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<CardRow | { new: string } | null>(null);
  const [packs, setPacks] = useState<{ id: string; name: string; language: string | null; kind: string }[]>([]);
  // ADM-03: the card list and the editor are two independent scroll areas on desktop
  const listRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  const selectedId = editing && 'id' in editing ? editing.id : null;
  const editorKey = editing ? ('id' in editing ? editing.id : `new:${editing.new}`) : null;
  // the two panels end at the bottom of the window: their height is measured from where they start
  const splitRef = useRef<HTMLDivElement>(null);
  const [splitTop, setSplitTop] = useState<number | null>(null);
  useEffect(() => {
    const measure = () => {
      const el = splitRef.current;
      if (el) setSplitTop(Math.round(el.getBoundingClientRect().top + window.scrollY));
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [error]);

  // a newly opened card starts at the top of the editor (a save of the same card keeps the position)
  useEffect(() => {
    if (editorRef.current) editorRef.current.scrollTop = 0;
  }, [editorKey]);
  // keep the selected row visible inside the list (only the list scrolls — never the page or the editor)
  useEffect(() => {
    const box = listRef.current;
    const row = selectedId ? box?.querySelector<HTMLElement>(`[data-card-row="${selectedId}"]`) : null;
    if (!box || !row) return;
    const head = box.querySelector('thead')?.getBoundingClientRect().height ?? 0;
    const b = box.getBoundingClientRect();
    const r = row.getBoundingClientRect();
    if (r.top < b.top + head) box.scrollTop -= b.top + head - r.top + 8;
    else if (r.bottom > b.bottom) box.scrollTop += r.bottom - b.bottom + 8;
  }, [selectedId, list]);

  useEffect(() => {
    const t = setTimeout(() => {
      setQuery(q);
      setPage(1);
    }, 250);
    return () => clearTimeout(t);
  }, [q]);
  const load = useCallback(() => {
    const p = new URLSearchParams({ game: pack.game, pack: pack.id, filter, page: String(page), pageSize: '50' });
    if (type) p.set('type', type);
    if (query.trim()) p.set('q', query.trim());
    api
      .get<CardList>(`/admin/content/cards?${p}`)
      .then((l) => {
        setList(l);
        setError(null);
      })
      .catch((e) => setError(errText(e)));
  }, [pack, filter, page, type, query]);
  useEffect(load, [load]);
  useEffect(() => {
    api.get<{ id: string; name: string; language: string | null; kind: string }[]>(`/admin/content/packs?game=${pack.game}`).then(setPacks).catch(() => undefined);
  }, [pack.game]);

  async function toggle(c: CardRow, on: boolean) {
    try {
      await api.patch(`/admin/content/cards/${c.id}`, { enabled: on, expectedUpdatedAt: c.updatedAt });
      load();
    } catch (e) {
      toast(errText(e), true);
    }
  }

  const english = pack.language === 'en';
  const types = GAME_TYPES[pack.game];
  const c = list?.counts;
  return (
    <>
      <header className={s.head}>
        <div>
          <button type="button" className={`${s.btnGhost} ${s.btnSmall}`} style={{ paddingLeft: 0 }} onClick={() => confirmDiscardCard() && onBack()}>
            ← All packs
          </button>
          <h1 className={s.title}>{pack.name}</h1>
          <p className={s.sub}>
            {c?.total ?? '…'} cards{c ? types.map((t) => ` · ${c.byType[t] ?? 0} ${TYPES[`${pack.game}:${t}`]!.label.toLowerCase()}`).join('') : ''}
            {english ? '' : ' · native cards (no translation)'}
          </p>
        </div>
        <div className={s.actions}>
          <input className={s.search} type="search" placeholder="Search cards" aria-label="Search cards" value={q} onChange={(e) => setQ(e.target.value)} />
          {types.map((t, i) => (
            <button key={t} type="button" className={i === 0 ? s.btnNavy : s.btn} onClick={() => confirmDiscardCard() && setEditing({ new: t })}>
              + {TYPES[`${pack.game}:${t}`]!.label}
            </button>
          ))}
        </div>
      </header>
      <div className={s.chips} role="group" aria-label="Filter cards">
        {types.length > 1
          ? types.map((t) => (
              <button key={t} type="button" className={`${s.chip} ${type === t ? s.chipOn : ''}`} aria-pressed={type === t} onClick={() => (setType(type === t ? null : t), setPage(1))}>
                {TYPES[`${pack.game}:${t}`]!.label} {c?.byType[t] ?? 0}
              </button>
            ))
          : null}
        {FILTERS.filter(([k]) => english || !k.startsWith('translation')).map(([k, label]) => {
          const n = k === 'all' ? c?.total : k === 'off' ? c?.off : k === 'hasPlayer' ? c?.hasPlayer : k === 'translationPending' ? c?.translation.pending : k === 'translationMissing' ? c?.translation.none : k === 'translationPartial' ? c?.translation.partial : c?.translation.invalid;
          return (
            <button key={k} type="button" className={`${s.chip} ${filter === k ? s.chipOn : k.startsWith('translation') ? s.chipGold : ''}`} aria-pressed={filter === k} onClick={() => (setFilter(k), setPage(1))}>
              {label} {n ?? ''}
            </button>
          );
        })}
      </div>
      {error ? <p className={s.error}>{error}</p> : null}
      <div ref={splitRef} className={`${s.split} ${editing ? s.splitEditing : ''}`} style={splitTop !== null ? ({ '--split-top': `${splitTop}px` } as CSSProperties) : undefined}>
        <div ref={listRef} className={`${s.panel} ${s.tableWrap} ${s.splitList}`} data-testid="cards-list">
          <table className={`${s.table} ${s.cardTable}`}>
            <thead>
              <tr>
                <th className={s.colFit}>ID</th>
                <th>Card</th>
                <th className={s.colFit}>{pack.game === 'cah' ? 'Pick' : 'Type'}</th>
                <th className={s.colFit}>Tone</th>
                {english ? <th className={s.colFit}>Arabic</th> : null}
                <th className={s.colFit}>On</th>
              </tr>
            </thead>
            <tbody>
              {!list ? (
                <tr>
                  <td colSpan={6} className={s.empty}>
                    Loading…
                  </td>
                </tr>
              ) : list.rows.length === 0 ? (
                <tr>
                  <td colSpan={6} className={s.empty}>
                    No cards match.
                  </td>
                </tr>
              ) : (
                list.rows.map((row) => (
                  <tr key={row.id} data-card-row={row.id} aria-selected={selectedId === row.id} className={`${row.enabled ? '' : s.rowOff} ${selectedId === row.id ? s.rowSel : ''}`} onClick={() => selectedId !== row.id && confirmDiscardCard() && setEditing(row)} style={{ cursor: 'pointer' }}>
                    <td className={`${s.mono} ${s.colFit}`}>{row.cardId}</td>
                    <td>
                      <CardMini row={row} />
                    </td>
                    <td className={s.colFit}>{row.game === 'cah' ? (row.cardType === 'black' ? `Pick ${row.pick ?? 1}` : 'White') : TYPES[`${row.game}:${row.cardType}`]?.label}</td>
                    <td className={s.colFit}>{row.tone ? <span className={s.pill}>{TONE[row.tone]}</span> : <span className={s.hint}>—</span>}</td>
                    {english ? (
                      <td className={s.colFit}>
                        <TrPill row={row} />
                      </td>
                    ) : null}
                    <td className={s.colFit} data-col="on" onClick={(e) => e.stopPropagation()}>
                      <Switch on={row.enabled} label={`${row.cardId} on`} onChange={(v) => void toggle(row, v)} />
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
          {list && list.total > list.pageSize ? (
            <div className={s.pager}>
              <button type="button" className={`${s.btn} ${s.btnSmall}`} disabled={page <= 1} onClick={() => setPage(page - 1)}>
                ← Previous
              </button>
              <span>
                {(page - 1) * list.pageSize + 1}–{Math.min(page * list.pageSize, list.total)} of {list.total}
              </span>
              <button type="button" className={`${s.btn} ${s.btnSmall}`} disabled={page * list.pageSize >= list.total} onClick={() => setPage(page + 1)}>
                Next →
              </button>
            </div>
          ) : null}
        </div>
        <div ref={editorRef} className={`${s.panel} ${s.panelPad} ${s.splitEditor}`} data-testid="card-editor">
          {editing ? (
            <CardEditor
              key={'id' in editing ? `${editing.id}:${editing.updatedAt}` : `new:${editing.new}`}
              pack={pack}
              packs={packs.filter((p) => p.kind === 'cards' && p.language === pack.language)}
              card={'id' in editing ? editing : null}
              newType={'new' in editing ? editing.new : null}
              onCancel={() => confirmDiscardCard() && setEditing(null)}
              onSaved={(row, msgs) => {
                toast(msgs.length ? msgs.join(' ') : 'Card saved', msgs.length > 0);
                setEditing(row);
                load();
              }}
              onDeleted={() => {
                toast('Card deleted');
                setEditing(null);
                load();
              }}
            />
          ) : (
            <p className={s.empty} style={{ padding: 24 }}>
              Pick a card to edit it, or add a new one.
            </p>
          )}
        </div>
      </div>
    </>
  );
}

function TrPill({ row }: { row: CardRow }) {
  const t = row.translation;
  if (!t) return <span className={s.hint}>—</span>;
  if (t.state === 'complete') return <span className={s.pillGreen}>{t.status === 'edited' ? '✓ edited' : '✓'}</span>;
  if (t.state === 'invalid') return <span className={s.pillRed}>check</span>;
  if (t.state === 'partial') return <span className={s.pillGold}>partial</span>;
  return <span className={s.pillGold}>pending</span>;
}

function CardMini({ row }: { row: CardRow }) {
  const white = !(row.game === 'cah' && row.cardType === 'black');
  const text = row.game === 'wavelength' ? `${row.leftEnd ?? ''}  ⟷  ${row.rightEnd ?? ''}` : (row.text ?? '');
  return (
    <span className={`${s.mini} ${white ? s.miniWhite : ''}`} dir="auto">
      <Marked text={text.length > 140 ? `${text.slice(0, 140)}…` : text} />
    </span>
  );
}

/** Live preview: {player} → "Player" chips, switches → "he | she" wording chips, blanks kept. */
function Preview({ text, white }: { text: string; white: boolean }) {
  const parts = text.split(/(\{player\d*(?::[^}]*)?\})/g);
  return (
    <div className={`${s.preview} ${white ? s.previewWhite : ''}`} dir="auto" aria-label="Card preview">
      {parts.map((p, i) => {
        const m = /^\{player(\d*)(?::([^|}]*)\|([^}]*))?\}$/.exec(p);
        if (!m) return <span key={i}>{p}</span>;
        if (m[2] !== undefined)
          return (
            <span key={i} className={s.previewSwitch} style={white ? { borderColor: '#999' } : undefined}>
              {m[2] || '—'} | {m[3] || '—'}
            </span>
          );
        return (
          <span key={i} className={s.previewChip}>
            Player{m[1] ? ` ${m[1]}` : ''}
          </span>
        );
      })}
    </div>
  );
}

const slots = (t: string) => [...new Set([...t.matchAll(/\{player(\d*)/g)].map((m) => m[1] || '1'))].sort().join(',');

function CardEditor({ pack, packs, card, newType, onCancel, onSaved, onDeleted }: { pack: PackRow; packs: { id: string; name: string }[]; card: CardRow | null; newType: string | null; onCancel: () => void; onSaved: (row: CardRow, warnings: string[]) => void; onDeleted: () => void }) {
  const cardType = card?.cardType ?? newType!;
  const spec = TYPES[`${pack.game}:${cardType}`]!;
  const english = pack.language === 'en';
  const [cardId, setCardId] = useState(card?.cardId ?? '');
  const [packId, setPackId] = useState(card?.pack.id ?? pack.id);
  const [v, setV] = useState({ text: card?.text ?? '', answer: card?.answer ?? '', leftEnd: card?.leftEnd ?? '', rightEnd: card?.rightEnd ?? '', clue: card?.clue ?? '', targetPercent: card?.targetPercent ?? 50 });
  const [quips, setQuips] = useState<string[]>(card?.safetyQuips.length ? card.safetyQuips : spec.fields.includes('safetyQuips') ? ['', ''] : []);
  const [tone, setTone] = useState<string>(card?.tone ?? spec.tones[1] ?? spec.tones[0] ?? '');
  const [fill, setFill] = useState<string>(card?.fillTiming ?? 'dealt');
  const [enabled, setEnabled] = useState(card?.enabled ?? true);
  const [ar, setAr] = useState<Partial<Record<TrField, string>>>(() => Object.fromEntries((card?.translation?.fields ?? []).map((f) => [f.field, f.arabic ?? ''])));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [refs, setRefs] = useState<{ deletable: boolean; refs: Record<string, number> } | null>(null);
  const [focusedField, setFocusedField] = useState<'text' | 'leftEnd' | 'rightEnd'>(spec.templated[0] ?? 'text');
  const inputs = useRef<Record<string, HTMLTextAreaElement | HTMLInputElement | null>>({});
  // D6: unsaved = anything differs from what the editor opened with (a new card's server-suggested ID doesn't count)
  const snapshot = JSON.stringify({ cardId: card ? cardId : '', packId, v, quips, tone, fill, enabled, ar });
  const [opened] = useState(snapshot);
  const dirty = snapshot !== opened;
  useEffect(() => {
    setUnsavedCard(dirty);
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  useEffect(() => () => setUnsavedCard(false), []);

  useEffect(() => {
    if (!card && newType) api.get<{ cardId: string | null }>(`/admin/content/cards/next-id?game=${pack.game}&pack=${pack.id}&type=${newType}`).then((r) => r.cardId && setCardId(r.cardId)).catch(() => undefined);
    if (card) api.get<{ deletable: boolean; refs: Record<string, number> }>(`/admin/content/cards/${card.id}/references`).then(setRefs).catch(() => undefined);
  }, [card, newType, pack]);

  // English sources needing Arabic, in the same order as the server checker
  const sources: { field: TrField; english: string }[] = [];
  if (english) {
    for (const f of ['text', 'answer', 'leftEnd', 'rightEnd', 'clue'] as const) if (spec.fields.includes(f) && String(v[f]).trim()) sources.push({ field: f, english: String(v[f]) });
    quips.forEach((q, i) => q.trim() && sources.push({ field: `safetyQuip${i + 1}` as TrField, english: q }));
  }
  const trProblem = (f: TrField, en: string, a: string): string | null => {
    if (!a.trim()) return null;
    if ((a.match(/\{/g) ?? []).length !== (a.match(/\}/g) ?? []).length) return 'unbalanced { }';
    const templated = (spec.templated as string[]).includes(f);
    if (templated && slots(a) !== slots(en)) return 'players must match the English ({player}, {player2}…)';
    if (!templated && /\{player/.test(a)) return 'no {player} in this field';
    if (pack.game === 'cah' && cardType === 'black' && f === 'text' && (a.match(/_{3,}/g) ?? []).length !== (en.match(/_{3,}/g) ?? []).length) return 'same number of ___ blanks as English';
    return null;
  };

  function insert(token: string) {
    const field = focusedField;
    const el = inputs.current[field];
    const cur = String(v[field]);
    const at = el && typeof el.selectionStart === 'number' ? el.selectionStart : cur.length;
    const next = cur.slice(0, at) + token + cur.slice(el?.selectionEnd ?? at);
    setV({ ...v, [field]: next });
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(at + token.length, at + token.length);
    });
  }
  const nextPlayer = () => {
    const all = spec.templated.map((f) => String(v[f])).join(' ');
    const used = new Set([...all.matchAll(/\{player(\d*)/g)].map((m) => Number(m[1] || 1)));
    let n = 1;
    while (used.has(n)) n++;
    return n === 1 ? '{player}' : `{player${n}}`;
  };

  async function save() {
    setBusy(true);
    setError(null);
    const body: Record<string, unknown> = { enabled };
    for (const f of spec.fields) {
      if (f === 'safetyQuips') body.safetyQuips = quips.map((q) => q.trim()).filter(Boolean);
      else if (f === 'targetPercent') body.targetPercent = Number(v.targetPercent);
      else body[f] = String(v[f]).trim() || null;
    }
    if (spec.tones.length) body.tone = tone;
    if (spec.fill) body.fillTiming = fill === 'dealt' ? null : fill;
    if (english) body.arabic = Object.fromEntries(sources.map(({ field }) => [field, (ar[field] ?? '').trim() || null]));
    try {
      if (card) {
        const r = await api.patch<{ card: CardRow; warnings: string[] }>(`/admin/content/cards/${card.id}`, { ...body, ...(packId !== card.pack.id ? { pack: packId } : {}), expectedUpdatedAt: card.updatedAt });
        onSaved(r.card, r.warnings);
      } else {
        const r = await api.post<CardRow>('/admin/content/cards', { ...body, game: pack.game, cardType, pack: pack.id, cardId: cardId.trim() });
        onSaved(r, []);
      }
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    if (!card || !window.confirm(`Delete ${card.cardId} permanently? (Turning it Off keeps it.)`)) return;
    setBusy(true);
    try {
      await api.post(`/admin/content/cards/${card.id}/delete`, { expectedUpdatedAt: card.updatedAt });
      onDeleted();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  }

  const white = !(pack.game === 'cah' && cardType === 'black');
  const previewText = pack.game === 'wavelength' ? `${v.leftEnd || 'Left'}  ⟷  ${v.rightEnd || 'Right'}${cardType === 'warmup' ? `\nClue: ${v.clue || '…'} · target ${v.targetPercent}` : ''}` : v.text || '…';
  const textArea = (f: 'text' | 'answer' | 'leftEnd' | 'rightEnd' | 'clue', label: string, rows = 3) => (
    <Field label={label}>
      <textarea
        ref={(el) => {
          inputs.current[f] = el;
        }}
        className={s.textarea}
        rows={rows}
        dir="auto"
        value={String(v[f])}
        maxLength={f === 'leftEnd' || f === 'rightEnd' ? 120 : 600}
        onFocus={() => {
          if ((spec.templated as string[]).includes(f)) setFocusedField(f as 'text');
        }}
        onChange={(e) => setV({ ...v, [f]: e.target.value })}
        style={rows === 1 ? { minHeight: 44 } : undefined}
      />
    </Field>
  );

  return (
    <div className={s.stack}>
      <div className={s.row} style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <h2 style={{ margin: 0, fontSize: 18, fontWeight: 900 }}>
          {spec.label} · {card ? <span className={s.mono}>{card.cardId}</span> : 'new'}
        </h2>
        <Switch on={enabled} label="Card on" onChange={setEnabled} />
      </div>
      <Preview text={previewText} white={white} />
      {spec.templated.length ? (
        <div className={s.helpers} aria-label="Writing helpers">
          <button type="button" className={`${s.helper} ${s.helperGold}`} onClick={() => insert(nextPlayer())}>
            Add player
          </button>
          <button type="button" className={s.helper} onClick={() => insert(`${nextPlayer().replace('}', '')}:he-form|she-form}`)}>
            he/she
          </button>
          {pack.game === 'cah' && cardType === 'black' ? (
            <button type="button" className={s.helper} onClick={() => insert('___')}>
              Add blank ___
            </button>
          ) : null}
          {pack.game === 'cah' && cardType === 'black' ? <span className={s.pill} style={{ marginLeft: 'auto' }}>Pick {Math.max(1, (v.text.match(/_{3,}/g) ?? []).length)} · auto</span> : null}
        </div>
      ) : null}
      {!card ? (
        <Field label="Card ID" hint="Stable identity within the game — can't change later">
          <input className={`${s.input} ${s.mono}`} value={cardId} onChange={(e) => setCardId(e.target.value.toUpperCase())} />
        </Field>
      ) : null}
      {spec.fields.includes('text') ? textArea('text', spec.textLabel ?? 'Text') : null}
      {spec.fields.includes('answer') ? textArea('answer', 'Real answer (verified)', 2) : null}
      {spec.fields.includes('leftEnd') ? (
        <div className={s.grid2}>
          {textArea('leftEnd', 'Left end', 1)}
          {textArea('rightEnd', 'Right end', 1)}
        </div>
      ) : null}
      {spec.fields.includes('clue') ? (
        <div className={s.grid2}>
          {textArea('clue', 'Warm-up clue', 1)}
          <Field label="Target (0–100, whole number)">
            <input className={s.input} type="number" min={0} max={100} step={1} value={v.targetPercent} onChange={(e) => setV({ ...v, targetPercent: Math.round(Number(e.target.value)) })} />
          </Field>
        </div>
      ) : null}
      {spec.fields.includes('safetyQuips') ? (
        <div>
          <span className={s.label}>Safety Quips (no placeholders)</span>
          {quips.map((qv, i) => (
            <input key={i} className={s.input} style={{ width: '100%', marginBottom: 6 }} dir="auto" aria-label={`Safety Quip ${i + 1}`} value={qv} maxLength={300} onChange={(e) => setQuips(quips.map((x, j) => (j === i ? e.target.value : x)))} />
          ))}
          {quips.length < 3 ? (
            <button type="button" className={`${s.btn} ${s.btnSmall}`} onClick={() => setQuips([...quips, ''])}>
              + Safety Quip
            </button>
          ) : null}
        </div>
      ) : null}
      <div className={s.grid2}>
        <Field label="Pack">
          <select className={s.select} value={packId} disabled={!card} onChange={(e) => setPackId(e.target.value)}>
            {(packs.length ? packs : [{ id: pack.id, name: pack.name }]).map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
        {spec.tones.length ? (
          <Field label="Tone">
            <select className={s.select} value={tone} onChange={(e) => setTone(e.target.value)}>
              {spec.tones.map((t) => (
                <option key={t} value={t}>
                  {TONE[t]}
                </option>
              ))}
            </select>
          </Field>
        ) : null}
        {spec.fill ? (
          <Field label="Fill {player}">
            <select className={s.select} value={fill} onChange={(e) => setFill(e.target.value)}>
              <option value="dealt">When dealt</option>
              <option value="reveal">At reveal</option>
            </select>
          </Field>
        ) : null}
      </div>
      {english && sources.length ? (
        <div>
          <span className={s.label}>
            Arabic translation · {card?.translation?.status === 'edited' ? 'edited' : card?.translation?.status === 'auto' ? 'auto' : 'pending'}
          </span>
          <div className={s.stack} style={{ marginTop: 6 }}>
            {sources.map(({ field, english: en }) => {
              const p = trProblem(field, en, ar[field] ?? '');
              return (
                <div key={field} className={s.trField}>
                  <p className={s.trEnglish}>
                    {TR_LABEL[field]} · English: <span dir="auto">{en}</span>
                  </p>
                  <textarea className={`${s.textarea} ${s.rtl} ${p ? s.inputBad : ''}`} dir="rtl" rows={2} style={{ minHeight: 56 }} aria-label={`Arabic ${TR_LABEL[field]}`} value={ar[field] ?? ''} onChange={(e) => setAr({ ...ar, [field]: e.target.value })} />
                  {p ? <p className={s.hint} style={{ color: '#8B1A24' }}>{p}</p> : null}
                </div>
              );
            })}
          </div>
          <p className={s.hint}>Check names and he/she switches. Automatic translation isn&apos;t set up yet (provider not chosen) — type or paste the Arabic here; it&apos;s saved with the card and works offline.</p>
        </div>
      ) : null}
      {card?.restricted ? <p className={s.warn}>This card has a private restriction. Editing the text keeps the restriction applying and marks it for review.</p> : null}
      {error ? (
        <p className={s.error} role="alert">
          {error}
        </p>
      ) : null}
      {card && refs && !refs.deletable ? <p className={s.hint}>Can&apos;t delete: {Object.entries(refs.refs).filter(([, n]) => n).map(([k, n]) => `${n} ${k}`).join(' · ')}. Turn it Off instead.</p> : null}
      {/* stays at the bottom of the editor's own scroll area, so Save / Cancel / Delete are always reachable (ADM-03) */}
      <div className={`${s.drawerFoot} ${s.editorFoot}`}>
        {card ? (
          <button type="button" className={s.btnDanger} disabled={busy || (refs ? !refs.deletable : true)} title={refs && !refs.deletable ? 'Used in history or a restriction — turn it Off instead' : undefined} onClick={remove}>
            Delete
          </button>
        ) : (
          <span />
        )}
        <span className={s.actions}>
          <button type="button" className={s.btn} onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className={s.btnRed} disabled={busy} onClick={save}>
            {busy ? 'Saving…' : card ? 'Save card' : 'Add card'}
          </button>
        </span>
      </div>
    </div>
  );
}
