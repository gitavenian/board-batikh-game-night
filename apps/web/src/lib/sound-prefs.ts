/**
 * ⚙️ Sound (laptop → projector speakers, ux-ui.md): music volume · sound effects on/off · timer beep
 * on/off. Stored on THIS laptop only (it's the laptop's speakers). Defaults: music 65 %, effects on,
 * timer beep on (design.md: timer beep default on). Audio files are not supplied yet, so nothing
 * plays until they are; the choices are kept for then.
 */
export interface SoundPrefs {
  music: number;
  effects: boolean;
  beep: boolean;
}
export const SOUND_DEFAULTS: SoundPrefs = { music: 65, effects: true, beep: true };
const KEY = 'bb-sound-prefs';

export function loadSoundPrefs(): SoundPrefs {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<SoundPrefs> | null;
    if (!raw) return SOUND_DEFAULTS;
    return {
      music: typeof raw.music === 'number' && raw.music >= 0 && raw.music <= 100 ? Math.round(raw.music) : SOUND_DEFAULTS.music,
      effects: typeof raw.effects === 'boolean' ? raw.effects : SOUND_DEFAULTS.effects,
      beep: typeof raw.beep === 'boolean' ? raw.beep : SOUND_DEFAULTS.beep,
    };
  } catch {
    return SOUND_DEFAULTS;
  }
}

export function saveSoundPrefs(prefs: SoundPrefs): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    /* private mode: kept for this visit only */
  }
}
