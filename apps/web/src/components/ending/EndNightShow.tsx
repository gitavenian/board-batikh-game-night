'use client';

import { useEffect, useState } from 'react';
import { Crown } from '@/components/game/Crown';
import { Avatar } from '@/components/shell/Avatar';
import { BlobBadge, WobblyPanel } from '@/components/shell/Shapes';
import { photoSrc } from '@/lib/photo';
import type { NightSummary } from './types';
import styles from './ending.module.css';

const PER_PAGE = 6;
const PAGE_MS = 7000;

function Sticker({ url, size, alt }: { url: string | null; size: number; alt: string }) {
  const src = photoSrc(url);
  // eslint-disable-next-line @next/next/no-img-element -- signed, short-lived API image
  return src ? <img src={src} alt={alt} width={size} height={size} className={styles.sticker} /> : null;
}

/**
 * Projector · End of night (ux-ui.md; boards screens/endnight/EndNight-Summary.html + Champion.html):
 * step 1 "Tonight's winners" — the games in order as night-panel cards appearing one by one (pages of
 * six); step 2 the night champion(s) with the cartoon crown (ties crowned together), then "Thanks
 * for playing" stays. The laptop can skip ahead and, at the end, go back to Start night.
 */
export function EndNightShow({ summary, onDone }: { summary: NightSummary; onDone: () => void }) {
  const pages = Math.max(1, Math.ceil(summary.games.length / PER_PAGE));
  const [step, setStep] = useState<{ kind: 'timeline'; page: number } | { kind: 'champion' }>(summary.games.length ? { kind: 'timeline', page: 0 } : { kind: 'champion' });
  useEffect(() => {
    if (step.kind !== 'timeline') return;
    const t = setTimeout(() => setStep(step.page + 1 < pages ? { kind: 'timeline', page: step.page + 1 } : { kind: 'champion' }), PAGE_MS);
    return () => clearTimeout(t);
  }, [step, pages]);
  const date = new Date(summary.date).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
  const next = () => setStep(step.kind === 'timeline' && step.page + 1 < pages ? { kind: 'timeline', page: step.page + 1 } : { kind: 'champion' });

  return (
    <div className={styles.show}>
      {step.kind === 'timeline' ? (
        <div key={`p${step.page}`} className={styles.timeline}>
          <h1 className={styles.title}>Tonight&apos;s winners</h1>
          <p className={styles.subtitle}>
            {date} · {summary.games.length} game{summary.games.length === 1 ? '' : 's'}
            {summary.isTest ? ' · test night (not saved)' : ''}
          </p>
          <div className={styles.grid}>
            {summary.games.slice(step.page * PER_PAGE, step.page * PER_PAGE + PER_PAGE).map((g, i) => (
              <WobblyPanel key={g.n} path="card" fill="#16155E" className={styles.card} style={{ ['--delay' as string]: `${i * 0.45}s`, ['--r' as string]: `${i % 2 ? 0.8 : -0.8}deg` }}>
                <div className={styles.cardInner}>
                  <span className={styles.gameN}>Game {g.n}</span>
                  <Sticker url={g.stickerUrl} size={84} alt="" />
                  <span className={styles.gameName}>{g.gameName}</span>
                  {g.cancelled ? (
                    <span className={styles.noWinner}>Cancelled · no winner</span>
                  ) : (
                    <span className={styles.winners}>
                      <span className={styles.avatars}>
                        {g.winners.map((w) => (
                          <Avatar key={w.id} name={w.name} color={w.color} photoUrl={w.photoUrl} size={g.winners.length > 1 ? 56 : 80} outline={3} />
                        ))}
                      </span>
                      <span className={styles.winnerName}>{g.teamName ?? g.winners.map((w) => w.name).join(' & ')}</span>
                    </span>
                  )}
                </div>
              </WobblyPanel>
            ))}
          </div>
        </div>
      ) : (
        <div className={styles.champion}>
          <h1 className={styles.title}>{summary.champions.length > 1 ? 'Night champions' : summary.champions.length ? 'Night champion' : 'Thanks for coming!'}</h1>
          {summary.champions.length ? (
            <>
              <div className={styles.champRow}>
                {summary.champions.map((c) => (
                  <div key={c.id} className={styles.champOne}>
                    <span className={styles.champAvatar}>
                      <Avatar name={c.name} color={c.color} photoUrl={c.photoUrl} size={summary.champions.length > 2 ? 180 : 230} outline={6} />
                      <Crown width={summary.champions.length > 2 ? 90 : 110} style={{ position: 'absolute', right: -22, top: -50, transform: 'rotate(35deg)' }} />
                      {summary.championStickerUrl ? (
                        <span className={styles.champSticker}>
                          <Sticker url={summary.championStickerUrl} size={110} alt="Night champion sticker" />
                        </span>
                      ) : null}
                    </span>
                    <span className={styles.champName}>{c.name}</span>
                  </div>
                ))}
              </div>
              <BlobBadge fill="#FFC94A" ink="#0E0F24" className={styles.winsChip}>
                {summary.championWins} win{summary.championWins === 1 ? '' : 's'} tonight
              </BlobBadge>
              <div className={styles.champStickers}>
                {summary.games
                  .filter((g) => !g.cancelled && g.winners.some((w) => summary.champions.some((c) => c.id === w.id)))
                  .map((g) => (
                    <Sticker key={g.n} url={g.stickerUrl} size={110} alt={g.gameName} />
                  ))}
              </div>
            </>
          ) : (
            <p className={styles.subtitle}>{summary.games.length ? 'No winners tonight — every game was cancelled.' : 'No games played tonight.'}</p>
          )}
          <p className={styles.thanks}>Thanks for playing</p>
        </div>
      )}
      <div className={styles.laptopBar}>
        {step.kind === 'timeline' ? (
          <button type="button" className={styles.laptopButton} onClick={next}>
            Next ▶
          </button>
        ) : (
          <button type="button" className={styles.laptopButton} onClick={onDone}>
            Back to Start night
          </button>
        )}
      </div>
    </div>
  );
}
