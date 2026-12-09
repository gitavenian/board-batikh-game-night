'use client';

import { useEffect, useState } from 'react';
import { api, download } from '@/lib/admin-api';
import { Avatar, errText, Icons, useToast } from './ui';
import s from './admin.module.css';

type Label = { id: string; name: string; color: string | null; photoUrl: string | null; deleted: boolean };
interface NightRow {
  id: string;
  date: string;
  players: Label[];
  games: { n: number; gameKey: string; gameName: string; cancelled: boolean; teamName: string | null; winners: Label[] }[];
  champions: Label[];
  championWins: number;
}

/**
 * Nights (boards screens/admin/Nights): saved REAL nights only (test nights are deleted at End
 * night) — players, games in order with winners / team / cancelled, champions (ties shared),
 * "Deleted player" for removed profiles. Export = CSV (owner 2026-12-09). Only winners are saved.
 */
export function NightsPage() {
  const toast = useToast();
  const [nights, setNights] = useState<NightRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api
      .get<NightRow[]>('/admin/nights')
      .then(setNights)
      .catch((e) => setError(errText(e)));
  }, []);
  return (
    <>
      <header className={s.head}>
        <div>
          <h1 className={s.title}>Nights</h1>
          <p className={s.sub}>Real nights are kept forever · test nights are deleted at End night</p>
        </div>
        <button type="button" className={s.btn} disabled={!nights?.length} onClick={() => void download('/admin/nights/export.csv', `Board-Batikh-nights-${new Date().toISOString().slice(0, 10)}.csv`).catch((e) => toast(errText(e), true))}>
          <Icons.download /> Export CSV
        </button>
      </header>
      {error ? <p className={s.error}>{error}</p> : null}
      {nights && !nights.length ? <div className={`${s.panel} ${s.empty}`}>No real nights saved yet.</div> : null}
      <div className={s.stack}>
        {(nights ?? []).map((n) => (
          <section key={n.id} className={`${s.panel} ${s.night}`} aria-label={new Date(n.date).toDateString()}>
            <div className={s.nightHead}>
              <h2 className={s.nightDate}>{new Date(n.date).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}</h2>
              <span className={s.pill}>{n.players.length} players</span>
              <span className={s.pill}>{n.games.length} games</span>
              <span style={{ marginLeft: 'auto' }} className={s.pillGold}>
                {n.champions.length ? `Champion${n.champions.length > 1 ? 's' : ''} · ${n.champions.map((c) => c.name).join(' & ')} · ${n.championWins} win${n.championWins === 1 ? '' : 's'}` : 'No champion'}
              </span>
            </div>
            <div className={s.nightGames}>
              {n.games.map((g) => (
                <span key={g.n} className={s.gameChip}>
                  <em>{g.n}</em> {g.gameName}
                  {g.cancelled ? (
                    <span className={s.pillGrey}>Cancelled · no winner</span>
                  ) : (
                    <>
                      {g.teamName ? <span className={s.pillBlue}>{g.teamName}</span> : null}
                      {g.winners.map((w) => (
                        <span key={w.id} title={w.name} style={{ display: 'inline-flex' }}>
                          <Avatar name={w.name} color={w.color} photoUrl={w.photoUrl} size={26} />
                        </span>
                      ))}
                      {g.winners.length === 1 ? <span>{g.winners[0]!.name}</span> : null}
                    </>
                  )}
                </span>
              ))}
            </div>
            <p className={s.hint}>Played: {n.players.map((p) => p.name).join(' · ')}</p>
          </section>
        ))}
      </div>
      <p className={s.hint} style={{ marginTop: 16 }}>
        Only winners and stickers are saved — no full scoreboards.
      </p>
    </>
  );
}
