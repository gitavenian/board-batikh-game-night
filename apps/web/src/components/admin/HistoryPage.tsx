'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/admin-api';
import type { Overview } from './AdminApp';
import { Avatar, Counts, errText, ResetPreview, ResetResult, SafeOperation } from './ui';
import { RESET_LABEL, type ResetKind } from './reset-kinds';
import s from './admin.module.css';

interface HistoryOverview {
  totals: { fishyQuestions: number; eayQuestions: number; quiplashPrompts?: number; wavelengthWarmups?: number };
  nightOpen: boolean;
  protectedPlayer: string | null;
  protectedProblem: string | null;
  players: { id: string; name: string; color: string; photoUrl: string | null; isAdmin: boolean; active: boolean; seen: number; seenQuiplash?: number; seenWavelength?: number; asked: number }[];
}
type Op = { kind: 'player'; id: string; name: string; what: ResetKind } | { kind: 'others' } | { kind: 'markKnown' } | { kind: 'full' } | null;

/**
 * History categories (owner 2026-12-09). The two future owner-only Test-night Seen protections are
 * APPROVED requirements whose tracking and eligibility arrive with their games' milestones — shown here as
 * "not tracked yet" with no counts (nothing is faked). Personalized cards need no permanent personal Seen
 * list. The existing repetition + name-combination history stays as it is.
 */
const HISTORY_CATEGORIES: { key: string; name: string; protects: string; active: boolean; pending?: string }[] = [
  { key: 'fishySeen', name: 'Sounds Fishy · Seen', protects: 'Questions each player has seen (strict; the admin player’s Seen is kept in test nights)', active: true },
  { key: 'eayAsked', name: 'Enough About You · Asked', protects: 'Questions already asked about each player (strict)', active: true },
  { key: 'quiplashOwner', name: 'Quiplash · owner prompts', protects: 'Prompts assigned to the admin player in a test night (owner-only Seen; never assigned to the admin again)', active: true },
  { key: 'wavelengthOwner', name: 'Wavelength · warm-ups', protects: 'Warm-up cards whose fixed target was revealed while the admin player played a test night (owner-only Seen; never the admin’s opener again)', active: true },
];

function Bar({ value, max, color }: { value: number; max: number; color: string }) {
  return (
    <div className={s.bar} role="progressbar" aria-valuemin={0} aria-valuemax={max} aria-valuenow={value}>
      <div className={s.barFill} style={{ width: `${max ? Math.min(100, (value / max) * 100) : 0}%`, background: color }} />
    </div>
  );
}

/**
 * Seen & asked (boards screens/admin/Seen; safeguards 2026-12-08, owner 2026-12-09): per-player
 * resets (never the admin player's Seen), reset others' Seen, mark-known for the admin player, and
 * the approved full gameplay reset. Each: preview → verified backup → typed confirmation → verify.
 */
export function HistoryPage({ overview }: { overview: Overview | null }) {
  const [data, setData] = useState<HistoryOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [op, setOp] = useState<Op>(null);
  const adminRow = data?.players.find((p) => p.isAdmin) ?? null;
  const load = useCallback(() => {
    api
      .get<HistoryOverview>('/admin/history')
      .then(setData)
      .catch((e) => setError(errText(e)));
  }, []);
  useEffect(load, [load]);
  const admin = data?.players.find((p) => p.id === data.protectedPlayer);
  const blocked = data?.nightOpen ? 'A night is open — end it before changing history.' : null;

  return (
    <>
      <header className={s.head}>
        <div>
          <h1 className={s.title}>Seen &amp; asked</h1>
          <p className={s.sub}>Sounds Fishy questions a player has seen · Enough About You questions asked about them · the admin player&apos;s Quiplash + Wavelength test-night Seen · kept across nights</p>
        </div>
        <div className={s.actions}>
          <button type="button" className={s.btn} disabled={!!blocked || !admin} onClick={() => setOp({ kind: 'markKnown' })}>
            Mark all known for {admin?.name ?? 'admin player'}
          </button>
          <button type="button" className={s.btnDanger} disabled={!!blocked || !admin} onClick={() => setOp({ kind: 'others' })}>
            Reset others&apos; Seen
          </button>
          <button type="button" className={s.btnDanger} disabled={!!blocked || !admin} onClick={() => setOp({ kind: 'full' })}>
            Full gameplay reset…
          </button>
        </div>
      </header>
      {blocked ? <p className={s.warn}>{blocked}</p> : null}
      {data && !admin ? <p className={s.warn}>{data.protectedProblem === 'multipleAdminPlayers' ? 'More than one admin player is set — fix that on the Players page.' : 'No admin player is set — protected operations stay unavailable until one is chosen on the Players page.'}</p> : null}
      {error ? <p className={s.error}>{error}</p> : null}
      <div className={`${s.panel} ${s.tableWrap}`}>
        <table className={s.table}>
          <thead>
            <tr>
              <th>Player</th>
              <th colSpan={2}>Sounds Fishy seen</th>
              <th colSpan={2}>Enough About You asked</th>
              <th title="Owner-only: prompts assigned to the admin player in test nights">Quiplash seen</th>
              <th title="Owner-only: warm-ups revealed while the admin player played a test night">Wavelength seen</th>
              <th>
                <span className={s.sr}>Reset</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {(data?.players ?? []).map((p) => (
              <tr key={p.id} className={p.active ? '' : s.rowOff}>
                <td>
                  <div className={s.who}>
                    <Avatar name={p.name} color={p.color} photoUrl={p.photoUrl} size={36} />
                    <b>{p.name}</b>
                    {p.isAdmin ? <span className={s.pillGold}>admin · Seen protected</span> : null}
                  </div>
                </td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {p.seen} of {data?.totals.fishyQuestions}
                </td>
                <td style={{ width: '13%' }}>
                  <Bar value={p.seen} max={data?.totals.fishyQuestions ?? 0} color="#3BA1C8" />
                </td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {p.asked} of {data?.totals.eayQuestions}
                </td>
                <td style={{ width: '13%' }}>
                  <Bar value={p.asked} max={data?.totals.eayQuestions ?? 0} color="#D24444" />
                </td>
                {/* owner-only categories: tracked for the admin player only (Test Nights) — "—" for everyone else unless records exist */}
                <td style={{ whiteSpace: 'nowrap' }} data-col="quiplash">
                  {p.isAdmin || p.seenQuiplash ? `${p.seenQuiplash ?? 0} of ${data?.totals.quiplashPrompts ?? 0}` : <span className={s.muted}>—</span>}
                </td>
                <td style={{ whiteSpace: 'nowrap' }} data-col="wavelength">
                  {p.isAdmin || p.seenWavelength ? `${p.seenWavelength ?? 0} of ${data?.totals.wavelengthWarmups ?? 0}` : <span className={s.muted}>—</span>}
                </td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  <button type="button" className={`${s.btn} ${s.btnSmall}`} disabled={!!blocked || p.isAdmin || !p.seen} title={p.isAdmin ? "The admin player's Seen is protected" : undefined} onClick={() => setOp({ kind: 'player', id: p.id, name: p.name, what: 'seen' })}>
                    Reset Fishy seen
                  </button>{' '}
                  {/* owner D5 2026-12-14: each game's Seen separately; shown only when this player has some (the admin's stays protected) */}
                  {!p.isAdmin && p.seenQuiplash ? (
                    <>
                      <button type="button" className={`${s.btn} ${s.btnSmall}`} disabled={!!blocked} onClick={() => setOp({ kind: 'player', id: p.id, name: p.name, what: 'seen-quiplash' })}>
                        Reset Quiplash seen
                      </button>{' '}
                    </>
                  ) : null}
                  {!p.isAdmin && p.seenWavelength ? (
                    <>
                      <button type="button" className={`${s.btn} ${s.btnSmall}`} disabled={!!blocked} onClick={() => setOp({ kind: 'player', id: p.id, name: p.name, what: 'seen-wavelength' })}>
                        Reset Wavelength seen
                      </button>{' '}
                    </>
                  ) : null}
                  <button type="button" className={`${s.btn} ${s.btnSmall}`} disabled={!!blocked || !p.asked} onClick={() => setOp({ kind: 'player', id: p.id, name: p.name, what: 'asked' })}>
                    Reset asked
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className={s.panel} style={{ marginTop: 18, padding: '14px 18px' }}>
        <h2 className={s.sectionTitle} style={{ margin: '0 0 8px' }}>
          History categories
        </h2>
        <table className={s.table}>
          <thead>
            <tr>
              <th>Category</th>
              <th>Protects</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {HISTORY_CATEGORIES.map((c) => (
              <tr key={c.key}>
                <td>
                  <b>{c.name}</b>
                </td>
                <td>{c.protects}</td>
                <td>
                  {c.active ? <span className={s.pillGold}>Active</span> : <span className={s.muted}>{c.pending}</span>}
                  {c.key === 'quiplashOwner' && adminRow ? (
                    <span className={s.muted}>
                      {' '}
                      · {adminRow.name}: {adminRow.seenQuiplash ?? 0} of {data?.totals.quiplashPrompts ?? 0} prompts
                    </span>
                  ) : null}
                  {c.key === 'wavelengthOwner' && adminRow ? (
                    <span className={s.muted}>
                      {' '}
                      · {adminRow.name}: {adminRow.seenWavelength ?? 0} of {data?.totals.wavelengthWarmups ?? 0} warm-ups
                    </span>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className={s.hint} style={{ marginTop: 14 }}>
        Test nights: Asked is kept; Seen is kept only for the admin player. Only the question the Guesser picked is marked seen (options not picked, practice questions and personal questions are never recorded).
        {overview?.database.kind === 'real' ? ' You are on the real database — every operation here asks for a backup first.' : ''}
      </p>

      <SafeOperation
        open={op?.kind === 'player'}
        title={op?.kind === 'player' ? `Reset ${op.name}'s ${RESET_LABEL[op.what]}?` : ''}
        purpose="reset-player-history"
        loadPreview={() => (op?.kind === 'player' ? api.get(`/admin/history/player/${op.id}/${op.what}/preview`) : Promise.reject(new Error('no op')))}
        renderPreview={(p: { remove: number; kind: ResetKind }) => <ResetPreview remove={p.remove} what={RESET_LABEL[p.kind]} />}
        canApply={(p: { remove: number }) => p.remove > 0}
        actionLabel="Reset"
        apply={(p, ctx) => (op?.kind === 'player' ? api.post(`/admin/history/player/${op.id}/${op.what}/reset`, { fingerprint: p.fingerprint, backupId: ctx.backupId, confirmDatabase: ctx.confirmDatabase }) : Promise.reject(new Error('no op')))}
        renderResult={(r: { removed: number }) => <ResetResult removed={r.removed} />}
        onClose={() => setOp(null)}
        onDone={load}
      />
      <SafeOperation
        open={op?.kind === 'others'}
        title="Reset every other player's Sounds Fishy Seen?"
        purpose="reset-seen-others"
        loadPreview={() => api.get('/admin/history/seen-others/preview')}
        renderPreview={(p: { keep: number; remove: number; affectedPlayers: number }) => (
          <>
            <p>{admin?.name ?? 'The admin player'}&apos;s Seen is kept. Asked and everything else stay.</p>
            <Counts items={[['will be removed', p.remove], ['players affected', p.affectedPlayers], ['admin Seen kept', p.keep]]} />
          </>
        )}
        actionLabel="Reset others' Seen"
        apply={(p: { fingerprint: string; protectedPlayer?: string }, ctx) => api.post('/admin/history/seen-others/reset', { fingerprint: p.fingerprint, expectedProtectedPlayer: p.protectedPlayer, backupId: ctx.backupId, confirmDatabase: ctx.confirmDatabase })}
        renderResult={(r: { removed: number; kept: number }) => <Counts items={[['removed', r.removed], ['kept', r.kept]]} />}
        onClose={() => setOp(null)}
        onDone={load}
      />
      <SafeOperation
        open={op?.kind === 'markKnown'}
        title={`Mark Sounds Fishy questions as known by ${admin?.name ?? 'the admin player'}?`}
        purpose="mark-known"
        needsBackup={false}
        loadPreview={() => api.get('/admin/history/mark-known/preview')}
        renderPreview={(p: { questions: number; toAdd: number }) => (
          <>
            <p>Additive only — nothing is removed.</p>
            <Counts items={[['questions', p.questions], ['will be marked', p.toAdd]]} />
          </>
        )}
        actionLabel="Mark known"
        apply={(p: { fingerprint: string; protectedPlayer?: string }, ctx) => api.post('/admin/history/mark-known/apply', { fingerprint: p.fingerprint, expectedProtectedPlayer: p.protectedPlayer, confirmDatabase: ctx.confirmDatabase })}
        renderResult={(r: { added: number }) => <p>{r.added} question(s) marked.</p>}
        onClose={() => setOp(null)}
        onDone={load}
      />
      <SafeOperation
        open={op?.kind === 'full'}
        title="Full gameplay reset"
        purpose="full-gameplay-reset"
        confirmPhrase="RESET GAMEPLAY"
        loadPreview={() => api.get('/admin/history/full-reset/preview')}
        renderPreview={(p: { clears: Record<string, number>; keeps: Record<string, number> }) => (
          <>
            <p>
              <b>Clears</b> all night history (results, wins, earned stickers), live state, phone sessions, Asked, repetition history and every Seen record except the admin player&apos;s:
            </p>
            <Counts items={[['nights', p.clears.nights ?? 0], ['Seen (others)', p.clears.seensRemoved ?? 0], ['Asked', p.clears.askeds ?? 0], ['playthroughs', p.clears.playthroughs ?? 0], ['cards shown', p.clears.cardshowns ?? 0], ['name history', p.clears.cardnamehistories ?? 0], ['phone sessions', p.clears.devicesessions ?? 0], ['live state', p.clears.livestates ?? 0]]} />
            <p>
              <b>Keeps</b> players, photos, games + stickers, settings, packs, cards and private restrictions:
            </p>
            <Counts items={[['admin Seen kept', p.keeps.adminSeen ?? 0], ['players', p.keeps.players ?? 0], ['cards', p.keeps.cards ?? 0], ['photos', p.keeps.photos ?? 0]]} />
          </>
        )}
        actionLabel="Reset gameplay"
        apply={(p, ctx) => api.post('/admin/history/full-reset/apply', { fingerprint: p.fingerprint, backupId: ctx.backupId, confirmDatabase: ctx.confirmDatabase, confirmPhrase: ctx.phrase })}
        renderResult={(r: { removed: Record<string, number>; keptAdminSeen: number }) => <Counts items={[...Object.entries(r.removed), ['admin Seen kept', r.keptAdminSeen] as [string, number]]} />}
        onClose={() => setOp(null)}
        onDone={load}
      />
    </>
  );
}
