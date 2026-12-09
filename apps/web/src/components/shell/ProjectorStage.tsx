'use client';

import { useEffect, useState, type ReactNode } from 'react';
import styles from './shell.module.css';
import { StageScaleContext } from './StageOverlay';

export const STAGE_WIDTH = 1920;
export const STAGE_HEIGHT = 1080;

/**
 * The projector content is designed at 1920×1080 (ux-ui.md tokens) and scaled to fit the window,
 * centred. The `background` (night scene + snow) is NOT scaled with it: it fills the whole window
 * edge to edge at any size or aspect ratio (owner review 2026-12-08), so there are never bars.
 */
export function ProjectorStage({ background, children }: { background?: ReactNode; children: ReactNode }) {
  const [scale, setScale] = useState(1);

  useEffect(() => {
    const fit = () => setScale(Math.min(window.innerWidth / STAGE_WIDTH, window.innerHeight / STAGE_HEIGHT));
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);

  return (
    <div className={styles.viewport}>
      {background}
      <div className={styles.stage} style={{ transform: `translate(-50%, -50%) scale(${scale})` }}>
        <StageScaleContext.Provider value={scale}>{children}</StageScaleContext.Provider>
      </div>
    </div>
  );
}
