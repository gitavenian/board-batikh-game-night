'use client';

import type { Overview } from './AdminApp';
import s from './admin.module.css';

/**
 * Cloud (boards screens/admin/Cloud) — layout only. Cloud mode is a separate pending task: nothing
 * is uploaded, no account or database is connected, and no numbers are invented.
 */
export function CloudPage({ overview }: { overview: Overview | null }) {
  return (
    <>
      <header className={s.head}>
        <div>
          <h1 className={s.title}>Cloud</h1>
          <p className={s.sub}>The laptop database is the main one · the cloud copy would only be for cloud nights</p>
        </div>
      </header>
      <p className={s.warn}>Cloud is not set up. These actions stay off until cloud mode is separately approved and configured — nothing leaves this laptop.</p>
      <div className={s.cloudCards} style={{ marginTop: 16 }}>
        <div className={`${s.panel} ${s.panelPad}`}>
          <h2 className={s.title} style={{ fontSize: 28 }}>
            Upload to cloud
          </h2>
          <p className={s.sub}>Would copy players, games &amp; stickers, settings, packs &amp; cards, photos, Seen/Asked and past nights before a cloud night.</p>
          <button type="button" className={s.btnRed} style={{ marginTop: 16 }} disabled>
            Upload now
          </button>
          <p className={s.hint}>Last upload: never</p>
        </div>
        <div className={`${s.panel} ${s.panelPad}`}>
          <h2 className={s.title} style={{ fontSize: 28 }}>
            Bring results back
          </h2>
          <p className={s.sub}>After a cloud night: would copy the night record, winners and Seen/Asked back to the laptop.</p>
          <button type="button" className={s.btnNavy} style={{ marginTop: 16 }} disabled>
            Bring back now
          </button>
          <p className={s.hint}>Last time: never</p>
        </div>
      </div>
      <div className={`${s.panel} ${s.panelPad}`} style={{ marginTop: 16 }}>
        <span className={`${s.dot} ${s.dotOff}`} />
        <b>Cloud storage: not connected</b>
        <p className={s.hint}>
          Mode: {overview?.mode === 'cloud' ? 'cloud' : 'laptop'} · database {overview?.database.name ?? '…'} on this laptop. Before any cloud upload: Meme photo rights review, HTTPS, and protected transfer of private restrictions.
        </p>
      </div>
    </>
  );
}
